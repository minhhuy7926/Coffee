use crate::storage::catalog_seed::{
    is_safe_product_image_path, CATALOG_SEEDED_AT_KEY, CATALOG_SEED_SOURCE_KEY,
    CATALOG_SEED_STATE_KEY, CATALOG_SEED_VERSION_KEY,
};
use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

pub const MAX_CATALOG_PRICE_VND: i64 = 1_000_000_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CatalogCategory {
    pub id: String,
    pub name: String,
    pub sort_order: i64,
    pub is_active: bool,
    pub product_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CatalogProduct {
    pub id: String,
    pub category_id: String,
    pub category_name: String,
    pub name: String,
    pub base_price_vnd: i64,
    pub currency: String,
    pub image_path: String,
    pub image_width: i64,
    pub image_height: i64,
    pub image_source: String,
    pub ai_generated: bool,
    pub is_active: bool,
    pub is_available: bool,
    pub sort_order: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CatalogVariant {
    pub id: String,
    pub product_id: String,
    pub name: String,
    pub price_adjustment_vnd: i64,
    pub is_active: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CatalogState {
    pub seed_state: Option<String>,
    pub seed_version: Option<String>,
    pub seed_source: Option<String>,
    pub seeded_at: Option<String>,
    pub total_categories: i64,
    pub active_categories: i64,
    pub total_products: i64,
    pub active_products: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CatalogSnapshot {
    pub categories: Vec<CatalogCategory>,
    pub products: Vec<CatalogProduct>,
    #[serde(default)]
    pub variants: Vec<CatalogVariant>,
    pub state: CatalogState,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct CreateProductInput {
    pub id: String,
    pub category_id: String,
    pub name: String,
    pub base_price_vnd: i64,
    pub currency: String,
    pub image_path: String,
    pub image_width: i64,
    pub image_height: i64,
    pub image_source: String,
    pub ai_generated: bool,
    pub is_active: bool,
    pub is_available: bool,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct UpdateProductInput {
    pub id: String,
    pub category_id: String,
    pub name: String,
    pub base_price_vnd: i64,
    pub currency: String,
    pub image_path: String,
    pub is_active: bool,
    pub is_available: bool,
}

fn validate_product_fields(
    id: &str,
    category_id: &str,
    name: &str,
    base_price_vnd: i64,
    currency: &str,
    image_path: &str,
) -> Result<(), StorageError> {
    if id.trim().is_empty() {
        return Err(StorageError::ValidationFailed(
            "Product id must not be empty".to_string(),
        ));
    }
    if category_id.trim().is_empty() {
        return Err(StorageError::ValidationFailed(
            "Category id must not be empty".to_string(),
        ));
    }
    if name.trim().is_empty() {
        return Err(StorageError::ValidationFailed(
            "Product name must not be empty".to_string(),
        ));
    }
    if base_price_vnd <= 0 || base_price_vnd > MAX_CATALOG_PRICE_VND {
        return Err(StorageError::ValidationFailed(format!(
            "base_price_vnd must be an integer between 1 and {MAX_CATALOG_PRICE_VND}, got {base_price_vnd}"
        )));
    }
    if currency.trim() != "VND" {
        return Err(StorageError::ValidationFailed(format!(
            "Currency must be 'VND', got '{}'",
            currency
        )));
    }
    if !is_safe_product_image_path(image_path) {
        return Err(StorageError::ValidationFailed(format!(
            "Unsafe or invalid product image_path '{}'",
            image_path
        )));
    }
    Ok(())
}

fn map_product_row(row: &rusqlite::Row<'_>) -> Result<CatalogProduct, rusqlite::Error> {
    let ai_int: i64 = row.get(10)?;
    let active_int: i64 = row.get(11)?;
    let avail_int: i64 = row.get(12)?;
    Ok(CatalogProduct {
        id: row.get(0)?,
        category_id: row.get(1)?,
        category_name: row.get(2)?,
        name: row.get(3)?,
        base_price_vnd: row.get(4)?,
        currency: row.get(5)?,
        image_path: row.get(6)?,
        image_width: row.get(7)?,
        image_height: row.get(8)?,
        image_source: row.get(9)?,
        ai_generated: ai_int != 0,
        is_active: active_int != 0,
        is_available: avail_int != 0,
        sort_order: row.get(13)?,
        updated_at: row.get(14)?,
    })
}

const PRODUCT_SELECT_SQL: &str = "
    SELECT
        p.product_id,
        p.category_id,
        c.name AS category_name,
        p.name,
        p.base_price_vnd,
        p.currency,
        p.image_path,
        p.image_width,
        p.image_height,
        p.image_source,
        p.ai_generated,
        p.is_active,
        p.is_available,
        p.sort_order,
        p.updated_at
    FROM products p
    INNER JOIN product_categories c ON c.category_id = p.category_id
";

impl StorageManager {
    pub fn list_categories(
        &self,
        include_inactive: bool,
    ) -> Result<Vec<CatalogCategory>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let active_filter = if include_inactive {
            ""
        } else {
            "WHERE c.is_active = 1"
        };

        let sql = format!(
            "SELECT
                c.category_id,
                c.name,
                c.sort_order,
                c.is_active,
                COUNT(CASE WHEN p.is_active = 1 THEN 1 END) AS active_product_count
             FROM product_categories c
             LEFT JOIN products p ON p.category_id = c.category_id
             {active_filter}
             GROUP BY c.category_id, c.name, c.sort_order, c.is_active
             ORDER BY c.sort_order ASC, c.category_id ASC"
        );

        let mut stmt = conn
            .prepare(&sql)
            .map_err(|err| map_rusqlite_error(err, "Prepare list_categories"))?;
        let rows = stmt
            .query_map([], |row| {
                let active_int: i64 = row.get(3)?;
                Ok(CatalogCategory {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    sort_order: row.get(2)?,
                    is_active: active_int != 0,
                    product_count: row.get(4)?,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query list_categories"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect list_categories"))?;

        Ok(rows)
    }

    pub fn list_products(
        &self,
        include_inactive: bool,
    ) -> Result<Vec<CatalogProduct>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let active_filter = if include_inactive {
            ""
        } else {
            "WHERE p.is_active = 1 AND c.is_active = 1"
        };

        let sql = format!(
            "{PRODUCT_SELECT_SQL}
             {active_filter}
             ORDER BY p.sort_order ASC, p.product_id ASC"
        );

        let mut stmt = conn
            .prepare(&sql)
            .map_err(|err| map_rusqlite_error(err, "Prepare list_products"))?;
        let rows = stmt
            .query_map([], map_product_row)
            .map_err(|err| map_rusqlite_error(err, "Query list_products"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect list_products"))?;

        Ok(rows)
    }

    pub fn get_product_by_id(
        &self,
        product_id: &str,
    ) -> Result<Option<CatalogProduct>, StorageError> {
        let trimmed = product_id.trim();
        if trimmed.is_empty() {
            return Err(StorageError::ValidationFailed(
                "product_id must not be empty".to_string(),
            ));
        }

        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let sql = format!("{PRODUCT_SELECT_SQL} WHERE p.product_id = ?1");
        conn.query_row(&sql, params![trimmed], map_product_row)
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Get product by id"))
    }

    pub fn create_product(
        &self,
        input: CreateProductInput,
    ) -> Result<CatalogProduct, StorageError> {
        validate_product_fields(
            &input.id,
            &input.category_id,
            &input.name,
            input.base_price_vnd,
            &input.currency,
            &input.image_path,
        )?;
        if input.image_width <= 0 || input.image_height <= 0 {
            return Err(StorageError::ValidationFailed(
                "Image width and height must be positive".to_string(),
            ));
        }
        if input.sort_order < 0 {
            return Err(StorageError::ValidationFailed(
                "sort_order must be non-negative".to_string(),
            ));
        }

        let id = input.id.trim().to_string();
        let category_id = input.category_id.trim().to_string();
        let name = input.name.trim().to_string();
        let image_path = input.image_path.trim().to_string();

        {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            conn.execute(
                "INSERT INTO products (
                    product_id, category_id, name, base_price_vnd, currency,
                    image_path, image_width, image_height, image_source, ai_generated,
                    is_active, is_available, sort_order
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    id,
                    category_id,
                    name,
                    input.base_price_vnd,
                    input.currency.trim(),
                    image_path,
                    input.image_width,
                    input.image_height,
                    input.image_source.trim(),
                    i64::from(input.ai_generated),
                    i64::from(input.is_active),
                    i64::from(input.is_available),
                    input.sort_order,
                ],
            )
            .map_err(|err| map_rusqlite_error(err, "Create product"))?;
        }

        self.get_product_by_id(&id)?
            .ok_or_else(|| StorageError::NotFound(format!("Created product '{id}' missing")))
    }

    pub fn update_product(
        &self,
        input: UpdateProductInput,
    ) -> Result<CatalogProduct, StorageError> {
        validate_product_fields(
            &input.id,
            &input.category_id,
            &input.name,
            input.base_price_vnd,
            &input.currency,
            &input.image_path,
        )?;

        let id = input.id.trim().to_string();
        let category_id = input.category_id.trim().to_string();
        let name = input.name.trim().to_string();
        let image_path = input.image_path.trim().to_string();

        {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let changed = conn
                .execute(
                    "UPDATE products
                     SET category_id = ?2,
                         name = ?3,
                         base_price_vnd = ?4,
                         currency = ?5,
                         image_path = ?6,
                         is_active = ?7,
                         is_available = ?8,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                     WHERE product_id = ?1",
                    params![
                        id,
                        category_id,
                        name,
                        input.base_price_vnd,
                        input.currency.trim(),
                        image_path,
                        i64::from(input.is_active),
                        i64::from(input.is_available),
                    ],
                )
                .map_err(|err| map_rusqlite_error(err, "Update product"))?;

            if changed == 0 {
                return Err(StorageError::NotFound(format!(
                    "Product '{id}' does not exist"
                )));
            }
        }

        self.get_product_by_id(&id)?
            .ok_or_else(|| StorageError::NotFound(format!("Updated product '{id}' missing")))
    }

    pub fn read_catalog_state(&self) -> Result<CatalogState, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;

        let read_meta = |key: &str| -> Result<Option<String>, StorageError> {
            conn.query_row(
                "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Read catalog metadata"))
        };

        let seed_state = read_meta(CATALOG_SEED_STATE_KEY)?;
        let seed_version = read_meta(CATALOG_SEED_VERSION_KEY)?;
        let seed_source = read_meta(CATALOG_SEED_SOURCE_KEY)?;
        let seeded_at = read_meta(CATALOG_SEEDED_AT_KEY)?;

        let (total_categories, active_categories): (i64, i64) = conn
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0)
                 FROM product_categories",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|err| map_rusqlite_error(err, "Count product_categories"))?;

        let (total_products, active_products): (i64, i64) = conn
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0)
                 FROM products",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|err| map_rusqlite_error(err, "Count products"))?;

        Ok(CatalogState {
            seed_state,
            seed_version,
            seed_source,
            seeded_at,
            total_categories,
            active_categories,
            total_products,
            active_products,
        })
    }

    pub fn list_product_variants(
        &self,
        include_inactive: bool,
    ) -> Result<Vec<CatalogVariant>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let active_filter = if include_inactive {
            ""
        } else {
            "WHERE is_active = 1"
        };
        let sql = format!(
            "SELECT variant_id, product_id, name, price_adjustment_vnd, is_active, updated_at
             FROM product_variants
             {active_filter}
             ORDER BY product_id ASC, price_adjustment_vnd ASC, variant_id ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|err| map_rusqlite_error(err, "Prepare list_product_variants"))?;
        let rows = stmt
            .query_map([], |row| {
                let active_int: i64 = row.get(4)?;
                Ok(CatalogVariant {
                    id: row.get(0)?,
                    product_id: row.get(1)?,
                    name: row.get(2)?,
                    price_adjustment_vnd: row.get(3)?,
                    is_active: active_int != 0,
                    updated_at: row.get(5)?,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query list_product_variants"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect list_product_variants"))?;
        Ok(rows)
    }

    pub fn list_variants_for_product(
        &self,
        product_id: &str,
    ) -> Result<Vec<CatalogVariant>, StorageError> {
        let trimmed = product_id.trim();
        if trimmed.is_empty() {
            return Err(StorageError::ValidationFailed(
                "product_id must not be empty".to_string(),
            ));
        }
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn
            .prepare(
                "SELECT variant_id, product_id, name, price_adjustment_vnd, is_active, updated_at
                 FROM product_variants
                 WHERE product_id = ?1
                 ORDER BY price_adjustment_vnd ASC, variant_id ASC",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare list_variants_for_product"))?;
        let rows = stmt
            .query_map(params![trimmed], |row| {
                let active_int: i64 = row.get(4)?;
                Ok(CatalogVariant {
                    id: row.get(0)?,
                    product_id: row.get(1)?,
                    name: row.get(2)?,
                    price_adjustment_vnd: row.get(3)?,
                    is_active: active_int != 0,
                    updated_at: row.get(5)?,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query list_variants_for_product"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect list_variants_for_product"))?;
        Ok(rows)
    }

    pub fn get_catalog_snapshot(&self) -> Result<CatalogSnapshot, StorageError> {
        let categories = self.list_categories(false)?;
        let products = self
            .list_products(true)?
            .into_iter()
            .filter(|product| categories.iter().any(|cat| cat.id == product.category_id))
            .collect();
        // Include inactive variants so POS UI knows Cloud variants are active for a product
        // and explicitly locks is_active=false sizes instead of falling back to demo sizes.
        let variants = self.list_product_variants(true)?;
        let state = self.read_catalog_state()?;
        Ok(CatalogSnapshot {
            categories,
            products,
            variants,
            state,
        })
    }
}
