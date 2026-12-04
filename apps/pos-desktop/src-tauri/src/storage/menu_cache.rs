use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::payments::sha256_hex;
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const MENU_PULL_MAX_PAGES_PER_PASS: usize = 5;
const MENU_MORE_PENDING_MESSAGE: &str = "Còn bản cập nhật thực đơn đang chờ tải.";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct MenuCacheStatus {
    pub applied_revision: i64,
    pub last_checked_at: Option<String>,
    pub last_error: String,
    pub stale: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MenuPullCycleOutcome {
    pub previous_revision: i64,
    pub applied_count: i64,
    pub updated: bool,
    pub status: MenuCacheStatus,
}

struct MenuPullFlightGuard<'a>(&'a AtomicBool);

impl Drop for MenuPullFlightGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MenuChanges {
    #[serde(default)]
    categories: Vec<MenuCategoryChange>,
    #[serde(default)]
    products: Vec<MenuProductChange>,
    #[serde(default)]
    variants: Vec<MenuVariantChange>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MenuCategoryChange {
    id: String,
    name: String,
    is_active: bool,
    sort_order: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MenuProductChange {
    id: String,
    base_price_vnd: i64,
    is_available: bool,
    category_id: Option<String>,
    name: Option<String>,
    image_path: Option<String>,
    is_active: Option<bool>,
    sort_order: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MenuVariantChange {
    id: String,
    product_id: String,
    name: String,
    price_adjustment_vnd: i64,
    is_active: bool,
}

#[derive(Deserialize)]
struct RemoteMenuRevision {
    revision: i64,
    previous_revision: i64,
    changes_json: String,
    payload_hash: String,
}

#[derive(Deserialize)]
struct RemoteMenuResponse {
    revisions: Vec<RemoteMenuRevision>,
    latest_revision: i64,
}

fn valid_id(value: &str) -> bool {
    value.len() <= 64
        && value.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && value
            .bytes()
            .skip(1)
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
}

fn valid_name(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && value.trim() == value
}

fn valid_image_path(value: &str) -> bool {
    let parts: Vec<_> = value.split('/').collect();
    parts.len() == 3
        && parts[0] == "images"
        && !parts[1].is_empty()
        && parts[1]
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        && parts[2].ends_with(".jpg")
        && parts[2].len() > 4
        && parts[2][..parts[2].len() - 4]
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

impl StorageManager {
    pub fn menu_cache_status(&self) -> Result<MenuCacheStatus, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.query_row(
            "SELECT applied_revision, last_checked_at, last_error FROM menu_cache_state WHERE singleton_id = 1",
            [],
            |row| {
                let applied_revision: i64 = row.get(0)?;
                let last_checked_at: Option<String> = row.get(1)?;
                let last_error: String = row.get(2)?;
                Ok(MenuCacheStatus {
                    applied_revision,
                    stale: applied_revision == 0 || !last_error.is_empty(),
                    last_checked_at,
                    last_error,
                })
            },
        ).map_err(|err| map_rusqlite_error(err, "Read menu cache status"))
    }

    pub fn apply_menu_revision(
        &self,
        revision: i64,
        previous_revision: i64,
        changes_json: &str,
        payload_hash: &str,
    ) -> Result<bool, StorageError> {
        if revision <= 0
            || previous_revision < 0
            || revision != previous_revision + 1
            || changes_json.len() > 100_000
            || sha256_hex(changes_json.as_bytes()) != payload_hash
        {
            return Err(StorageError::ValidationFailed(
                "Invalid menu revision or hash".into(),
            ));
        }
        let changes: MenuChanges = serde_json::from_str(changes_json)
            .map_err(|_| StorageError::ValidationFailed("Invalid menu changes JSON".into()))?;
        let change_count =
            changes.categories.len() + changes.products.len() + changes.variants.len();
        if !(1..=100).contains(&change_count) {
            return Err(StorageError::ValidationFailed(
                "Menu revision must change 1..100 catalog entries".into(),
            ));
        }
        let mut seen = HashSet::new();
        for category in &changes.categories {
            if !valid_id(&category.id)
                || !valid_name(&category.name, 80)
                || category.sort_order < 0
                || !seen.insert(format!("c:{}", category.id))
            {
                return Err(StorageError::ValidationFailed(
                    "Invalid or duplicate menu category change".into(),
                ));
            }
        }
        for product in &changes.products {
            if !valid_id(&product.id)
                || !seen.insert(format!("p:{}", product.id))
                || !(1..=1_000_000_000).contains(&product.base_price_vnd)
                || product
                    .category_id
                    .as_deref()
                    .is_some_and(|id| !valid_id(id))
                || product
                    .name
                    .as_deref()
                    .is_some_and(|name| !valid_name(name, 120))
                || product
                    .image_path
                    .as_deref()
                    .is_some_and(|path| !valid_image_path(path))
                || product.sort_order.is_some_and(|order| order < 0)
            {
                return Err(StorageError::ValidationFailed(
                    "Invalid or duplicate menu product change".into(),
                ));
            }
        }
        for variant in &changes.variants {
            if !valid_id(&variant.id)
                || !valid_id(&variant.product_id)
                || !valid_name(&variant.name, 80)
                || !(0..=1_000_000_000).contains(&variant.price_adjustment_vnd)
                || !seen.insert(format!("v:{}", variant.id))
            {
                return Err(StorageError::ValidationFailed(
                    "Invalid or duplicate menu variant change".into(),
                ));
            }
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin menu revision"))?;
        let current: i64 = tx
            .query_row(
                "SELECT applied_revision FROM menu_cache_state WHERE singleton_id = 1",
                [],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Read current menu revision"))?;
        if revision == current {
            let stored: Option<String> = tx
                .query_row(
                    "SELECT payload_hash FROM menu_revision_log WHERE revision = ?1",
                    [revision],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|err| map_rusqlite_error(err, "Read applied menu hash"))?;
            return if stored.as_deref() == Some(payload_hash) {
                Ok(false)
            } else {
                Err(StorageError::ValidationFailed(
                    "Menu revision replay has different hash".into(),
                ))
            };
        }
        if previous_revision != current {
            return Err(StorageError::ValidationFailed(
                "Menu revision gap or stale update".into(),
            ));
        }
        for category in changes.categories {
            tx.execute(
                "INSERT INTO product_categories (category_id, name, is_active, sort_order) VALUES (?1,?2,?3,?4)
                 ON CONFLICT(category_id) DO UPDATE SET name=excluded.name, is_active=excluded.is_active,
                   sort_order=excluded.sort_order, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
                params![category.id, category.name, i64::from(category.is_active), category.sort_order],
            ).map_err(|err| map_rusqlite_error(err, "Apply menu category change"))?;
        }
        for product in changes.products {
            let exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM products WHERE product_id = ?1)",
                    [&product.id],
                    |row| row.get(0),
                )
                .map_err(|err| map_rusqlite_error(err, "Check menu product"))?;
            if exists {
                tx.execute(
                    "UPDATE products SET base_price_vnd=?2, is_available=?3,
                     category_id=COALESCE(?4,category_id), name=COALESCE(?5,name),
                     image_path=COALESCE(?6,image_path), is_active=COALESCE(?7,is_active),
                     sort_order=COALESCE(?8,sort_order), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                     WHERE product_id=?1",
                    params![product.id, product.base_price_vnd, i64::from(product.is_available),
                        product.category_id, product.name, product.image_path,
                        product.is_active.map(i64::from), product.sort_order],
                ).map_err(|err| map_rusqlite_error(err, "Update menu product"))?;
            } else {
                let (
                    Some(category_id),
                    Some(name),
                    Some(image_path),
                    Some(is_active),
                    Some(sort_order),
                ) = (
                    product.category_id,
                    product.name,
                    product.image_path,
                    product.is_active,
                    product.sort_order,
                )
                else {
                    return Err(StorageError::ValidationFailed(
                        "New menu product needs full details".into(),
                    ));
                };
                tx.execute(
                    "INSERT INTO products (product_id, category_id, name, base_price_vnd, image_path,
                     image_source, is_active, is_available, sort_order) VALUES (?1,?2,?3,?4,?5,'Cloud menu',?6,?7,?8)",
                    params![product.id, category_id, name, product.base_price_vnd, image_path,
                        i64::from(is_active), i64::from(product.is_available), sort_order],
                ).map_err(|err| map_rusqlite_error(err, "Insert menu product"))?;
            }
        }
        for variant in changes.variants {
            tx.execute(
                "INSERT INTO product_variants (variant_id, product_id, name, price_adjustment_vnd, is_active)
                 VALUES (?1,?2,?3,?4,?5) ON CONFLICT(variant_id) DO UPDATE SET
                 product_id=excluded.product_id, name=excluded.name,
                 price_adjustment_vnd=excluded.price_adjustment_vnd, is_active=excluded.is_active,
                 updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
                params![variant.id, variant.product_id, variant.name, variant.price_adjustment_vnd,
                    i64::from(variant.is_active)],
            ).map_err(|err| map_rusqlite_error(err, "Apply menu variant change"))?;
        }
        tx.execute(
            "INSERT INTO menu_revision_log (revision, payload_hash) VALUES (?1, ?2)",
            params![revision, payload_hash],
        )
        .map_err(|err| map_rusqlite_error(err, "Record menu revision hash"))?;
        tx.execute(
            "UPDATE menu_cache_state SET applied_revision = ?1, last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_error = '' WHERE singleton_id = 1",
            [revision],
        ).map_err(|err| map_rusqlite_error(err, "Commit menu revision checkpoint"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit menu revision"))?;
        Ok(true)
    }

    pub fn mark_menu_pull_failed(&self, reason: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "UPDATE menu_cache_state SET last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_error = ?1 WHERE singleton_id = 1",
            [reason.chars().take(128).collect::<String>()],
        ).map_err(|err| map_rusqlite_error(err, "Record menu pull error"))?;
        Ok(())
    }

    pub async fn pull_menu_revisions(
        &self,
        endpoint: &str,
        bearer_token: &str,
    ) -> Result<MenuCacheStatus, StorageError> {
        let mut url = reqwest::Url::parse(endpoint)
            .map_err(|_| StorageError::ValidationFailed("Invalid menu endpoint".into()))?;
        let local_http =
            url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
        if !(url.scheme() == "https" || local_http)
            || url.path() != "/api/v1/menu/revisions"
            || url.query().is_some()
            || url.fragment().is_some()
            || url.username() != ""
            || url.password().is_some()
            || bearer_token.len() != 43
            || !bearer_token
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        {
            return Err(StorageError::ValidationFailed(
                "Unsafe menu endpoint or token".into(),
            ));
        }
        let current = self.menu_cache_status()?.applied_revision;
        url.query_pairs_mut()
            .append_pair("after", &current.to_string());
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| StorageError::QueryFailed("Create menu HTTP client".into()))?;
        let response = client.get(url).bearer_auth(bearer_token).send().await;
        let payload = match response {
            Ok(response) if response.status().is_success() => {
                match response.json::<RemoteMenuResponse>().await {
                    Ok(parsed) => Ok(parsed),
                    Err(_) => Err("Phản hồi thực đơn từ Cloud không hợp lệ. Đang dùng menu trên máy."),
                }
            }
            Ok(response)
                if response.status() == reqwest::StatusCode::UNAUTHORIZED
                    || response.status() == reqwest::StatusCode::FORBIDDEN =>
            {
                Err("Token đồng bộ không hợp lệ hoặc đã bị thu hồi (HTTP 401/403). Đang dùng menu trên máy.")
            }
            _ => Err("Không thể cập nhật thực đơn từ Cloud. Đang dùng menu trên máy."),
        };
        let payload = match payload {
            Ok(parsed) => parsed,
            Err(reason) => {
                self.mark_menu_pull_failed(reason)?;
                return self.menu_cache_status();
            }
        };
        if payload.latest_revision < current {
            self.mark_menu_pull_failed(
                "Phiên bản thực đơn trên Cloud cũ hơn menu trên máy. Cần đối soát.",
            )?;
            return self.menu_cache_status();
        }
        for revision in payload.revisions {
            if self
                .apply_menu_revision(
                    revision.revision,
                    revision.previous_revision,
                    &revision.changes_json,
                    &revision.payload_hash,
                )
                .is_err()
            {
                self.mark_menu_pull_failed(
                    "Bản cập nhật thực đơn không hợp lệ. Đang dùng menu trên máy.",
                )?;
                return self.menu_cache_status();
            }
        }
        let updated = self.menu_cache_status()?;
        if payload.latest_revision > updated.applied_revision {
            self.mark_menu_pull_failed(MENU_MORE_PENDING_MESSAGE)?;
        } else {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            conn.execute(
                "UPDATE menu_cache_state SET last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_error = '' WHERE singleton_id = 1",
                [],
            ).map_err(|err| map_rusqlite_error(err, "Record menu pull success"))?;
        }
        self.menu_cache_status()
    }

    /// Single-flight automatic menu pull cycle using configured Cloud credentials and
    /// the existing `pull_menu_revisions` + `/api/v1/menu/revisions` contract.
    ///
    /// Returns `Ok(None)` when Cloud Sync is not configured or another pull is already
    /// in flight (recording a coalesced follow-up pass). Never blocks offline sales.
    pub async fn run_menu_pull_cycle(&self) -> Result<Option<MenuPullCycleOutcome>, StorageError> {
        let Some((initial_base_url, initial_token)) = self.cloud_sync_credentials()? else {
            return Ok(None);
        };
        if initial_base_url.is_empty() || initial_token.len() != 43 {
            return Ok(None);
        }

        if self
            .menu_pull_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            self.menu_pull_rerun_requested
                .store(true, Ordering::Release);
            return Ok(None);
        }

        let _flight_guard = MenuPullFlightGuard(&self.menu_pull_in_flight);
        self.menu_pull_rerun_requested
            .store(false, Ordering::Release);

        let previous_revision = self.menu_cache_status()?.applied_revision;
        let mut latest_status = self.menu_cache_status()?;

        for _pass in 0..2 {
            let Some((base_url, token)) = self.cloud_sync_credentials()? else {
                break;
            };
            let endpoint = format!("{base_url}/api/v1/menu/revisions");

            let mut hit_error = false;
            for _page in 0..MENU_PULL_MAX_PAGES_PER_PASS {
                let before_page = self.menu_cache_status()?.applied_revision;
                latest_status = self.pull_menu_revisions(&endpoint, &token).await?;
                if latest_status.last_error == MENU_MORE_PENDING_MESSAGE
                    && latest_status.applied_revision > before_page
                {
                    continue;
                }
                if !latest_status.last_error.is_empty() {
                    hit_error = true;
                }
                break;
            }

            let rerun = self.menu_pull_rerun_requested.swap(false, Ordering::AcqRel);
            if !rerun || hit_error {
                break;
            }
        }

        let applied_count = (latest_status.applied_revision - previous_revision).max(0);
        Ok(Some(MenuPullCycleOutcome {
            previous_revision,
            applied_count,
            updated: applied_count > 0,
            status: latest_status,
        }))
    }
}
