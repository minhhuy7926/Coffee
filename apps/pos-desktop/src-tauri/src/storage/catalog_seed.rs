use crate::storage::error::{map_rusqlite_error, StorageError};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use std::collections::HashSet;

pub const PHOTODATA_MANIFEST_JSON: &str = include_str!("../../../../../photodata/manifest.json");

pub const CATALOG_SEED_STATE_KEY: &str = "catalog_seed_state";
pub const CATALOG_SEED_VERSION_KEY: &str = "catalog_seed_version";
pub const CATALOG_SEED_SOURCE_KEY: &str = "catalog_seed_source";
pub const CATALOG_SEEDED_AT_KEY: &str = "catalog_seeded_at";

pub const CATALOG_SEED_STATE_SEEDED: &str = "seeded";
pub const CATALOG_SEED_STATE_EXISTING_PRESERVED: &str = "existing_data_preserved";
pub const CATALOG_SEED_SOURCE_PHOTODATA: &str = "photodata_initial_seed";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SeedOutcome {
    Seeded { categories: usize, products: usize },
    AlreadyInitialized,
    PreservedExistingData,
}

#[derive(Debug, Deserialize)]
struct ManifestCategorySeed {
    id: String,
    name: String,
    count: usize,
}

#[derive(Debug, Deserialize)]
struct ManifestItemSeed {
    id: String,
    name: String,
    category_id: String,
    category: String,
    price: i64,
    currency: String,
    image: String,
    image_width: i64,
    image_height: i64,
    image_source: String,
    ai_generated: bool,
}

#[derive(Debug, Deserialize)]
struct ManifestSeed {
    version: String,
    currency: String,
    item_count: usize,
    categories: Vec<ManifestCategorySeed>,
    items: Vec<ManifestItemSeed>,
}

pub fn is_safe_relative_image_path(raw_path: &str) -> bool {
    let trimmed = raw_path.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('\\')
        || trimmed.starts_with('/')
        || trimmed.contains("://")
    {
        return false;
    }

    let parts: Vec<&str> = trimmed.split('/').collect();
    if parts.len() != 3 || parts[0] != "images" {
        return false;
    }

    let folder_ok = !parts[1].is_empty()
        && parts[1]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_');
    let file_ok = parts[2].ends_with(".jpg")
        && parts[2].len() > 4
        && parts[2][..parts[2].len() - 4]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_');

    folder_ok && file_ok
}

pub const MAX_CUSTOM_IMAGE_DATA_URL_LEN: usize = 350_000;

/// Allows either bundled relative photodata paths (`images/<cat>/<file>.jpg`)
/// or bounded offline raster image data URLs (`jpeg`, `png`, `webp`) uploaded by staff.
pub fn is_safe_product_image_path(raw_path: &str) -> bool {
    is_safe_relative_image_path(raw_path) || is_safe_custom_image_data_url(raw_path)
}

fn is_safe_custom_image_data_url(raw_path: &str) -> bool {
    let trimmed = raw_path.trim();
    if trimmed.len() > MAX_CUSTOM_IMAGE_DATA_URL_LEN {
        return false;
    }
    let payload = trimmed
        .strip_prefix("data:image/jpeg;base64,")
        .or_else(|| trimmed.strip_prefix("data:image/jpg;base64,"))
        .or_else(|| trimmed.strip_prefix("data:image/png;base64,"))
        .or_else(|| trimmed.strip_prefix("data:image/webp;base64,"));
    let Some(base64_body) = payload else {
        return false;
    };
    !base64_body.is_empty()
        && base64_body.bytes().all(|b| {
            matches!(
                b,
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'+' | b'/' | b'='
            )
        })
}

pub fn ensure_initial_catalog_seeded(conn: &mut Connection) -> Result<SeedOutcome, StorageError> {
    seed_catalog_from_json(conn, PHOTODATA_MANIFEST_JSON)
}

/// Seeds the SQLite catalog inside a single atomic IMMEDIATE transaction ONLY when
/// `catalog_seed_state` has never been recorded and both catalog tables are completely empty.
/// Never overwrites existing records (`INSERT INTO`, never `INSERT OR REPLACE`) and never
/// re-seeds an already initialized database even if its catalog rows were later emptied.
pub fn seed_catalog_from_json(
    conn: &mut Connection,
    manifest_json: &str,
) -> Result<SeedOutcome, StorageError> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| {
            StorageError::SeedFailed(format!("Cannot begin catalog seed transaction: {err}"))
        })?;

    let existing_state: Option<String> = tx
        .query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
            params![CATALOG_SEED_STATE_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Check catalog_seed_state metadata"))?;

    if existing_state.is_some() {
        return Ok(SeedOutcome::AlreadyInitialized);
    }

    let category_count: i64 = tx
        .query_row("SELECT COUNT(*) FROM product_categories", [], |row| {
            row.get(0)
        })
        .map_err(|err| map_rusqlite_error(err, "Count existing product_categories"))?;
    let product_count: i64 = tx
        .query_row("SELECT COUNT(*) FROM products", [], |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Count existing products"))?;

    if category_count > 0 || product_count > 0 {
        tx.execute(
            "INSERT INTO app_metadata (meta_key, meta_value) VALUES (?1, ?2)",
            params![
                CATALOG_SEED_STATE_KEY,
                CATALOG_SEED_STATE_EXISTING_PRESERVED
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Mark existing catalog preserved"))?;
        tx.commit().map_err(|err| {
            StorageError::SeedFailed(format!(
                "Failed committing existing catalog preservation state: {err}"
            ))
        })?;
        return Ok(SeedOutcome::PreservedExistingData);
    }

    let manifest: ManifestSeed = serde_json::from_str(manifest_json)
        .map_err(|err| StorageError::SeedFailed(format!("Invalid Photodata JSON: {err}")))?;

    validate_manifest_seed(&manifest)?;

    for (cat_idx, cat) in manifest.categories.iter().enumerate() {
        let sort_order = i64::try_from(cat_idx).unwrap_or(0);
        tx.execute(
            "INSERT INTO product_categories (category_id, name, sort_order, is_active)
             VALUES (?1, ?2, ?3, 1)",
            params![cat.id.trim(), cat.name.trim(), sort_order],
        )
        .map_err(|err| {
            StorageError::SeedFailed(format!(
                "Failed inserting initial category '{}': {err}",
                cat.id
            ))
        })?;
    }

    for (item_idx, item) in manifest.items.iter().enumerate() {
        let sort_order = i64::try_from(item_idx).unwrap_or(0);
        let ai_flag = i64::from(item.ai_generated);
        tx.execute(
            "INSERT INTO products (
                product_id, category_id, name, base_price_vnd, currency,
                image_path, image_width, image_height, image_source, ai_generated,
                is_active, is_available, sort_order
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, 1, ?11)",
            params![
                item.id.trim(),
                item.category_id.trim(),
                item.name.trim(),
                item.price,
                item.currency.trim(),
                item.image.trim(),
                item.image_width,
                item.image_height,
                item.image_source.trim(),
                ai_flag,
                sort_order,
            ],
        )
        .map_err(|err| {
            StorageError::SeedFailed(format!(
                "Failed inserting initial product '{}': {err}",
                item.id
            ))
        })?;
    }

    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value) VALUES (?1, ?2)",
        params![CATALOG_SEED_STATE_KEY, CATALOG_SEED_STATE_SEEDED],
    )
    .map_err(|err| StorageError::SeedFailed(format!("Failed recording seed state: {err}")))?;

    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value) VALUES (?1, ?2)",
        params![CATALOG_SEED_VERSION_KEY, manifest.version.trim()],
    )
    .map_err(|err| StorageError::SeedFailed(format!("Failed recording seed version: {err}")))?;

    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value) VALUES (?1, ?2)",
        params![CATALOG_SEED_SOURCE_KEY, CATALOG_SEED_SOURCE_PHOTODATA],
    )
    .map_err(|err| StorageError::SeedFailed(format!("Failed recording seed source: {err}")))?;

    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value)
         VALUES (?1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        params![CATALOG_SEEDED_AT_KEY],
    )
    .map_err(|err| StorageError::SeedFailed(format!("Failed recording seeded_at: {err}")))?;

    tx.commit().map_err(|err| {
        StorageError::SeedFailed(format!("Failed committing catalog seed: {err}"))
    })?;

    Ok(SeedOutcome::Seeded {
        categories: manifest.categories.len(),
        products: manifest.items.len(),
    })
}

fn validate_manifest_seed(manifest: &ManifestSeed) -> Result<(), StorageError> {
    if manifest.currency.trim() != "VND" {
        return Err(StorageError::SeedFailed(format!(
            "Unsupported manifest currency '{}'; expected 'VND'",
            manifest.currency
        )));
    }
    if manifest.categories.is_empty() || manifest.items.is_empty() {
        return Err(StorageError::SeedFailed(
            "Photodata manifest categories and items must be non-empty".to_string(),
        ));
    }
    if manifest.item_count != manifest.items.len() {
        return Err(StorageError::SeedFailed(format!(
            "Manifest item_count {} does not match items length {}",
            manifest.item_count,
            manifest.items.len()
        )));
    }

    let mut category_ids = HashSet::new();
    for cat in &manifest.categories {
        let id = cat.id.trim();
        let name = cat.name.trim();
        if id.is_empty() || name.is_empty() {
            return Err(StorageError::SeedFailed(
                "Manifest category id and name must be non-empty".to_string(),
            ));
        }
        if !category_ids.insert(id.to_string()) {
            return Err(StorageError::SeedFailed(format!(
                "Duplicate category id '{id}' in seed manifest"
            )));
        }
        if cat.count == 0 {
            return Err(StorageError::SeedFailed(format!(
                "Category '{id}' must declare positive count"
            )));
        }
    }

    let mut product_ids = HashSet::new();
    for item in &manifest.items {
        let id = item.id.trim();
        let name = item.name.trim();
        let cat_id = item.category_id.trim();
        if id.is_empty() || name.is_empty() || cat_id.is_empty() {
            return Err(StorageError::SeedFailed(
                "Manifest item id, name, and category_id must be non-empty".to_string(),
            ));
        }
        if !product_ids.insert(id.to_string()) {
            return Err(StorageError::SeedFailed(format!(
                "Duplicate product id '{id}' in seed manifest"
            )));
        }
        if !category_ids.contains(cat_id) {
            return Err(StorageError::SeedFailed(format!(
                "Product '{id}' references unknown category '{cat_id}'"
            )));
        }
        if item.category.trim().is_empty() {
            return Err(StorageError::SeedFailed(format!(
                "Product '{id}' has empty category label"
            )));
        }
        if item.price <= 0 || item.price > 1_000_000_000 {
            return Err(StorageError::SeedFailed(format!(
                "Product '{id}' has invalid integer VND price {}",
                item.price
            )));
        }
        if item.currency.trim() != "VND" {
            return Err(StorageError::SeedFailed(format!(
                "Product '{id}' currency '{}' must be 'VND'",
                item.currency
            )));
        }
        if !is_safe_relative_image_path(&item.image) {
            return Err(StorageError::SeedFailed(format!(
                "Product '{id}' has unsafe image path '{}'",
                item.image
            )));
        }
        if item.image_width <= 0 || item.image_height <= 0 {
            return Err(StorageError::SeedFailed(format!(
                "Product '{id}' has invalid image dimensions {}x{}",
                item.image_width, item.image_height
            )));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn product_image_path_accepts_photodata_and_safe_raster_data_urls() {
        assert!(is_safe_product_image_path("images/coffee/den_da.jpg"));
        assert!(is_safe_product_image_path(
            "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=="
        ));
        assert!(is_safe_product_image_path(
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=="
        ));
        assert!(is_safe_product_image_path(
            "data:image/webp;base64,UklGRh4AAABXRUJQVlA4"
        ));
    }

    #[test]
    fn product_image_path_rejects_svg_remote_urls_and_oversized_data_urls() {
        assert!(!is_safe_product_image_path(
            "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="
        ));
        assert!(!is_safe_product_image_path("https://example.com/a.jpg"));
        assert!(!is_safe_product_image_path("../secret.jpg"));
        assert!(!is_safe_product_image_path("data:image/jpeg;base64,"));
        let oversized = format!(
            "data:image/jpeg;base64,{}",
            "A".repeat(MAX_CUSTOM_IMAGE_DATA_URL_LEN)
        );
        assert!(!is_safe_product_image_path(&oversized));
    }
}
