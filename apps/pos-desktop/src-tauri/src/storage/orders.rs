use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_ORDER_LINE_QUANTITY: i64 = 999;
pub const MAX_ORDER_LINE_NOTE_CHARS: usize = 120;
pub const MAX_ORDER_MONEY_VND: i64 = 1_000_000_000;
const ORDER_CODE_SEQ_KEY: &str = "order_code_seq";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum OrderStatus {
    Draft,
    Open,
    PaymentPending,
    Paid,
    Cancelled,
    Refunded,
}

impl OrderStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            OrderStatus::Draft => "DRAFT",
            OrderStatus::Open => "OPEN",
            OrderStatus::PaymentPending => "PAYMENT_PENDING",
            OrderStatus::Paid => "PAID",
            OrderStatus::Cancelled => "CANCELLED",
            OrderStatus::Refunded => "REFUNDED",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, StorageError> {
        match raw.trim() {
            "DRAFT" => Ok(OrderStatus::Draft),
            "OPEN" => Ok(OrderStatus::Open),
            "PAYMENT_PENDING" => Ok(OrderStatus::PaymentPending),
            "PAID" => Ok(OrderStatus::Paid),
            "CANCELLED" => Ok(OrderStatus::Cancelled),
            "REFUNDED" => Ok(OrderStatus::Refunded),
            other => Err(StorageError::ValidationFailed(format!(
                "Unknown order status '{other}'"
            ))),
        }
    }

    pub fn is_editable(self) -> bool {
        matches!(self, OrderStatus::Draft | OrderStatus::Open)
    }
}

/// Validates order lifecycle transitions per `docs/BUSINESS_RULES.md` §2.2.
pub fn validate_order_transition(from: OrderStatus, to: OrderStatus) -> Result<(), StorageError> {
    let allowed = match from {
        OrderStatus::Draft => matches!(
            to,
            OrderStatus::Draft
                | OrderStatus::Open
                | OrderStatus::PaymentPending
                | OrderStatus::Paid
                | OrderStatus::Cancelled
        ),
        OrderStatus::Open => matches!(
            to,
            OrderStatus::Open
                | OrderStatus::PaymentPending
                | OrderStatus::Paid
                | OrderStatus::Cancelled
        ),
        OrderStatus::PaymentPending => matches!(to, OrderStatus::Open | OrderStatus::Paid),
        OrderStatus::Paid => matches!(to, OrderStatus::Refunded),
        OrderStatus::Cancelled => false,
        OrderStatus::Refunded => false,
    };

    if allowed {
        Ok(())
    } else {
        Err(StorageError::InvalidStateTransition {
            from: from.as_str().to_string(),
            to: to.as_str().to_string(),
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OrderSummary {
    pub order_id: String,
    pub order_code: String,
    pub display_code: String,
    pub order_day: String,
    pub status: OrderStatus,
    pub revision: i64,
    pub currency: String,
    pub line_count: i64,
    pub total_quantity: i64,
    pub subtotal_vnd: i64,
    pub discount_vnd: i64,
    pub total_vnd: i64,
    pub note: String,
    pub service_mode: String,
    pub table_id: Option<String>,
    pub table_name_snapshot: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OrderLineModifierDetail {
    pub order_line_modifier_id: String,
    pub modifier_seq: i64,
    pub modifier_id: String,
    pub group_id: String,
    pub name_snapshot: String,
    pub price_snapshot_vnd: i64,
    pub quantity: i64,
    pub origin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OrderLineDetail {
    pub order_line_id: String,
    pub line_seq: i64,
    pub product_id: String,
    pub product_name_snapshot: String,
    pub image_src_snapshot: String,
    pub base_price_snapshot_vnd: i64,
    pub size_id_snapshot: Option<String>,
    pub size_label_snapshot: Option<String>,
    pub size_adjustment_snapshot_vnd: i64,
    pub modifier_total_snapshot_vnd: i64,
    pub unit_price_snapshot_vnd: i64,
    pub quantity: i64,
    pub line_total_vnd: i64,
    pub note: String,
    pub configuration_key: String,
    pub modifiers: Vec<OrderLineModifierDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OrderDetail {
    pub order_id: String,
    pub order_code: String,
    pub display_code: String,
    pub order_day: String,
    pub status: OrderStatus,
    pub revision: i64,
    pub currency: String,
    pub line_count: i64,
    pub total_quantity: i64,
    pub subtotal_vnd: i64,
    pub discount_vnd: i64,
    pub total_vnd: i64,
    pub note: String,
    pub service_mode: String,
    pub table_id: Option<String>,
    pub table_name_snapshot: String,
    pub client_save_key: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub lines: Vec<OrderLineDetail>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct SaveOrderModifierInput {
    pub modifier_id: String,
    pub group_id: String,
    pub name_snapshot: String,
    pub price_snapshot_vnd: i64,
    pub quantity: i64,
    pub origin: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct SaveOrderLineInput {
    pub product_id: String,
    pub product_name_snapshot: String,
    pub image_src_snapshot: String,
    pub base_price_snapshot_vnd: i64,
    pub size_id_snapshot: Option<String>,
    pub size_label_snapshot: Option<String>,
    pub size_adjustment_snapshot_vnd: i64,
    pub quantity: i64,
    pub note: String,
    pub configuration_key: String,
    pub modifiers: Vec<SaveOrderModifierInput>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct SaveOrderInput {
    pub order_id: Option<String>,
    pub expected_revision: Option<i64>,
    pub client_save_key: Option<String>,
    pub target_status: String,
    pub note: String,
    pub discount_vnd: i64,
    #[serde(default)]
    pub service_mode: Option<String>,
    #[serde(default)]
    pub table_id: Option<String>,
    pub lines: Vec<SaveOrderLineInput>,
}

struct ComputedLine {
    line_seq: i64,
    input: SaveOrderLineInput,
    modifier_total_vnd: i64,
    unit_price_vnd: i64,
    line_total_vnd: i64,
}

fn saved_order_matches_create_retry(
    saved: &OrderDetail,
    input: &SaveOrderInput,
    computed_lines: &[ComputedLine],
    target_status: OrderStatus,
    total_vnd: i64,
    service_mode: &str,
    table_id: Option<&str>,
) -> bool {
    if saved.status != target_status
        || saved.note != input.note.trim()
        || saved.discount_vnd != input.discount_vnd
        || saved.total_vnd != total_vnd
        || saved.service_mode != service_mode
        || saved.table_id.as_deref() != table_id
        || saved.lines.len() != computed_lines.len()
    {
        return false;
    }
    saved
        .lines
        .iter()
        .zip(computed_lines)
        .all(|(saved_line, computed)| {
            let source = &computed.input;
            saved_line.line_seq == computed.line_seq
                && saved_line.product_id == source.product_id.trim()
                && saved_line.product_name_snapshot == source.product_name_snapshot.trim()
                && saved_line.image_src_snapshot == source.image_src_snapshot.trim()
                && saved_line.base_price_snapshot_vnd == source.base_price_snapshot_vnd
                && saved_line.size_id_snapshot.as_deref()
                    == source
                        .size_id_snapshot
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                && saved_line.size_label_snapshot.as_deref()
                    == source
                        .size_label_snapshot
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                && saved_line.size_adjustment_snapshot_vnd == source.size_adjustment_snapshot_vnd
                && saved_line.modifier_total_snapshot_vnd == computed.modifier_total_vnd
                && saved_line.unit_price_snapshot_vnd == computed.unit_price_vnd
                && saved_line.quantity == source.quantity
                && saved_line.line_total_vnd == computed.line_total_vnd
                && saved_line.note == source.note.trim()
                && saved_line.configuration_key == source.configuration_key.trim()
                && saved_line.modifiers.len() == source.modifiers.len()
                && saved_line.modifiers.iter().zip(&source.modifiers).all(
                    |(saved_mod, source_mod)| {
                        saved_mod.modifier_id == source_mod.modifier_id.trim()
                            && saved_mod.group_id == source_mod.group_id.trim()
                            && saved_mod.name_snapshot == source_mod.name_snapshot.trim()
                            && saved_mod.price_snapshot_vnd == source_mod.price_snapshot_vnd
                            && saved_mod.quantity == source_mod.quantity
                            && saved_mod.origin == source_mod.origin.trim()
                    },
                )
        })
}

fn compute_validated_order_totals(
    lines: &[SaveOrderLineInput],
    discount_vnd: i64,
) -> Result<(Vec<ComputedLine>, i64, i64, i64), StorageError> {
    if lines.is_empty() {
        return Err(StorageError::ValidationFailed(
            "Order must contain at least one line before saving".to_string(),
        ));
    }
    if !(0..=MAX_ORDER_MONEY_VND).contains(&discount_vnd) {
        return Err(StorageError::ValidationFailed(format!(
            "Invalid discount_vnd {discount_vnd}"
        )));
    }

    let mut computed = Vec::with_capacity(lines.len());
    let mut subtotal_vnd: i64 = 0;
    let mut total_quantity: i64 = 0;

    for (idx, line) in lines.iter().enumerate() {
        if line.product_id.trim().is_empty() || line.product_name_snapshot.trim().is_empty() {
            return Err(StorageError::ValidationFailed(
                "Order line product_id and product_name_snapshot must not be empty".to_string(),
            ));
        }
        if line.configuration_key.trim().is_empty() {
            return Err(StorageError::ValidationFailed(
                "Order line configuration_key must not be empty".to_string(),
            ));
        }
        if line.note.chars().count() > MAX_ORDER_LINE_NOTE_CHARS {
            return Err(StorageError::ValidationFailed(format!(
                "Order line note exceeds {MAX_ORDER_LINE_NOTE_CHARS} characters"
            )));
        }
        if !(1..=MAX_ORDER_MONEY_VND).contains(&line.base_price_snapshot_vnd)
            || !(0..=MAX_ORDER_MONEY_VND).contains(&line.size_adjustment_snapshot_vnd)
        {
            return Err(StorageError::ValidationFailed(
                "Invalid integer VND price snapshot on order line".to_string(),
            ));
        }
        if !(1..=MAX_ORDER_LINE_QUANTITY).contains(&line.quantity) {
            return Err(StorageError::ValidationFailed(format!(
                "Order line quantity must be between 1 and {MAX_ORDER_LINE_QUANTITY}, got {}",
                line.quantity
            )));
        }

        let mut modifier_total_vnd: i64 = 0;
        let mut seen_modifiers = HashSet::new();
        for modifier in &line.modifiers {
            let mod_id = modifier.modifier_id.trim();
            if mod_id.is_empty()
                || modifier.group_id.trim().is_empty()
                || modifier.name_snapshot.trim().is_empty()
            {
                return Err(StorageError::ValidationFailed(
                    "Order line modifier identifiers and name_snapshot must not be empty"
                        .to_string(),
                ));
            }
            if !seen_modifiers.insert(mod_id.to_string()) {
                return Err(StorageError::ValidationFailed(format!(
                    "Duplicate modifier_id '{mod_id}' within same order line"
                )));
            }
            if !(0..=MAX_ORDER_MONEY_VND).contains(&modifier.price_snapshot_vnd)
                || modifier.quantity < 1
            {
                return Err(StorageError::ValidationFailed(format!(
                    "Invalid modifier price/quantity for '{mod_id}'"
                )));
            }
            if !matches!(
                modifier.origin.trim(),
                "SOURCE_DATA" | "DEMO_CONFIGURATION" | "PENDING_OWNER_DECISION"
            ) {
                return Err(StorageError::ValidationFailed(format!(
                    "Invalid modifier origin '{}'",
                    modifier.origin
                )));
            }
            let mod_cost = modifier
                .price_snapshot_vnd
                .checked_mul(modifier.quantity)
                .ok_or_else(|| {
                    StorageError::ValidationFailed("Modifier price arithmetic overflow".to_string())
                })?;
            modifier_total_vnd = modifier_total_vnd.checked_add(mod_cost).ok_or_else(|| {
                StorageError::ValidationFailed("Modifier sum overflow".to_string())
            })?;
        }

        let unit_price_vnd = line
            .base_price_snapshot_vnd
            .checked_add(line.size_adjustment_snapshot_vnd)
            .and_then(|sum| sum.checked_add(modifier_total_vnd))
            .ok_or_else(|| {
                StorageError::ValidationFailed("Unit price arithmetic overflow".to_string())
            })?;
        let line_total_vnd = unit_price_vnd.checked_mul(line.quantity).ok_or_else(|| {
            StorageError::ValidationFailed("Line total arithmetic overflow".to_string())
        })?;

        subtotal_vnd = subtotal_vnd.checked_add(line_total_vnd).ok_or_else(|| {
            StorageError::ValidationFailed("Order subtotal arithmetic overflow".to_string())
        })?;
        total_quantity = total_quantity.checked_add(line.quantity).ok_or_else(|| {
            StorageError::ValidationFailed("Order quantity arithmetic overflow".to_string())
        })?;

        computed.push(ComputedLine {
            line_seq: i64::try_from(idx + 1).unwrap_or(1),
            input: line.clone(),
            modifier_total_vnd,
            unit_price_vnd,
            line_total_vnd,
        });
    }

    if discount_vnd > subtotal_vnd {
        return Err(StorageError::ValidationFailed(format!(
            "discount_vnd ({discount_vnd}) cannot exceed subtotal_vnd ({subtotal_vnd})"
        )));
    }
    let total_vnd = subtotal_vnd - discount_vnd;

    Ok((computed, total_quantity, subtotal_vnd, total_vnd))
}

pub(crate) fn load_order_detail_in_conn(
    conn: &rusqlite::Connection,
    order_id: &str,
) -> Result<Option<OrderDetail>, StorageError> {
    let header_row = conn
        .query_row(
            "SELECT
                order_id, order_code, status, revision, currency,
                line_count, total_quantity, subtotal_vnd, discount_vnd, total_vnd,
                note, service_mode, table_id, table_name_snapshot,
                client_save_key, created_at, updated_at, display_code, order_day
             FROM orders_for_display
             WHERE order_id = ?1",
            params![order_id],
            |row| {
                let status_str: String = row.get(2)?;
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    status_str,
                    row.get::<_, i64>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                    row.get::<_, i64>(7)?,
                    row.get::<_, i64>(8)?,
                    row.get::<_, i64>(9)?,
                    row.get::<_, String>(10)?,
                    row.get::<_, String>(11)?,
                    row.get::<_, Option<String>>(12)?,
                    row.get::<_, String>(13)?,
                    row.get::<_, Option<String>>(14)?,
                    row.get::<_, String>(15)?,
                    row.get::<_, String>(16)?,
                    row.get::<_, String>(17)?,
                    row.get::<_, String>(18)?,
                ))
            },
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read order header"))?;

    let Some((
        id,
        order_code,
        status_raw,
        revision,
        currency,
        line_count,
        total_quantity,
        subtotal_vnd,
        discount_vnd,
        total_vnd,
        note,
        service_mode,
        table_id,
        table_name_snapshot,
        client_save_key,
        created_at,
        updated_at,
        display_code,
        order_day,
    )) = header_row
    else {
        return Ok(None);
    };

    let status = OrderStatus::parse(&status_raw)?;

    let mut line_stmt = conn
        .prepare(
            "SELECT
                order_line_id, line_seq, product_id, product_name_snapshot, image_src_snapshot,
                base_price_snapshot_vnd, size_id_snapshot, size_label_snapshot,
                size_adjustment_snapshot_vnd, modifier_total_snapshot_vnd,
                unit_price_snapshot_vnd, quantity, line_total_vnd, note, configuration_key
             FROM order_lines
             WHERE order_id = ?1
             ORDER BY line_seq ASC",
        )
        .map_err(|err| map_rusqlite_error(err, "Prepare order_lines query"))?;

    let raw_lines = line_stmt
        .query_map(params![&id], |row| {
            Ok(OrderLineDetail {
                order_line_id: row.get(0)?,
                line_seq: row.get(1)?,
                product_id: row.get(2)?,
                product_name_snapshot: row.get(3)?,
                image_src_snapshot: row.get(4)?,
                base_price_snapshot_vnd: row.get(5)?,
                size_id_snapshot: row.get(6)?,
                size_label_snapshot: row.get(7)?,
                size_adjustment_snapshot_vnd: row.get(8)?,
                modifier_total_snapshot_vnd: row.get(9)?,
                unit_price_snapshot_vnd: row.get(10)?,
                quantity: row.get(11)?,
                line_total_vnd: row.get(12)?,
                note: row.get(13)?,
                configuration_key: row.get(14)?,
                modifiers: Vec::new(),
            })
        })
        .map_err(|err| map_rusqlite_error(err, "Query order_lines"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| map_rusqlite_error(err, "Collect order_lines"))?;
    drop(line_stmt);

    let mut mod_stmt = conn
        .prepare(
            "SELECT
                order_line_modifier_id, modifier_seq, modifier_id, group_id,
                name_snapshot, price_snapshot_vnd, quantity, origin
             FROM order_line_modifiers
             WHERE order_line_id = ?1
             ORDER BY modifier_seq ASC",
        )
        .map_err(|err| map_rusqlite_error(err, "Prepare order_line_modifiers query"))?;

    let mut lines = Vec::with_capacity(raw_lines.len());
    for mut line in raw_lines {
        let modifiers = mod_stmt
            .query_map(params![&line.order_line_id], |row| {
                Ok(OrderLineModifierDetail {
                    order_line_modifier_id: row.get(0)?,
                    modifier_seq: row.get(1)?,
                    modifier_id: row.get(2)?,
                    group_id: row.get(3)?,
                    name_snapshot: row.get(4)?,
                    price_snapshot_vnd: row.get(5)?,
                    quantity: row.get(6)?,
                    origin: row.get(7)?,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query order_line_modifiers"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect order_line_modifiers"))?;
        line.modifiers = modifiers;
        lines.push(line);
    }

    Ok(Some(OrderDetail {
        order_id: id,
        order_code,
        display_code,
        order_day,
        status,
        revision,
        currency,
        line_count,
        total_quantity,
        subtotal_vnd,
        discount_vnd,
        total_vnd,
        note,
        service_mode,
        table_id,
        table_name_snapshot,
        client_save_key,
        created_at,
        updated_at,
        lines,
    }))
}

fn next_order_sequence(tx: &rusqlite::Transaction<'_>) -> Result<i64, StorageError> {
    let existing: Option<String> = tx
        .query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
            params![ORDER_CODE_SEQ_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read order_code_seq"))?;

    let next_seq = match existing {
        Some(raw) => {
            raw.trim().parse::<i64>().map_err(|_| {
                StorageError::QueryFailed(format!("Corrupt order_code_seq value '{raw}'"))
            })? + 1
        }
        None => 1,
    };

    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value)
         VALUES (?1, ?2)
         ON CONFLICT(meta_key) DO UPDATE SET
           meta_value = excluded.meta_value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![ORDER_CODE_SEQ_KEY, next_seq.to_string()],
    )
    .map_err(|err| map_rusqlite_error(err, "Update order_code_seq"))?;

    Ok(next_seq)
}

fn is_valid_drink_level_modifier(group_id: &str, modifier_id: &str) -> bool {
    match group_id {
        "sugar_level" => matches!(
            modifier_id,
            "sugar_0" | "sugar_25" | "sugar_50" | "sugar_75" | "sugar_100"
        ),
        "ice_level" => matches!(
            modifier_id,
            "ice_0" | "ice_25" | "ice_50" | "ice_75" | "ice_100"
        ),
        _ => false,
    }
}

fn saved_line_matches_prior_snapshot(
    saved: &OrderLineDetail,
    line: &SaveOrderLineInput,
    requested_size_id: Option<&str>,
    requested_size_label: Option<&str>,
) -> bool {
    if saved.product_id != line.product_id.trim()
        || saved.configuration_key != line.configuration_key.trim()
        || saved.base_price_snapshot_vnd != line.base_price_snapshot_vnd
        || saved.size_id_snapshot.as_deref() != requested_size_id
        || saved.size_label_snapshot.as_deref() != requested_size_label
        || saved.size_adjustment_snapshot_vnd != line.size_adjustment_snapshot_vnd
        || saved.modifiers.len() != line.modifiers.len()
    {
        return false;
    }
    saved
        .modifiers
        .iter()
        .zip(&line.modifiers)
        .all(|(saved_mod, line_mod)| {
            saved_mod.modifier_id == line_mod.modifier_id.trim()
                && saved_mod.group_id == line_mod.group_id.trim()
                && saved_mod.name_snapshot == line_mod.name_snapshot.trim()
                && saved_mod.price_snapshot_vnd == line_mod.price_snapshot_vnd
                && saved_mod.quantity == line_mod.quantity
                && saved_mod.origin == line_mod.origin.trim()
        })
}

fn normalize_service_request(
    input: &SaveOrderInput,
    prior_service_mode: Option<&str>,
) -> Result<(&'static str, Option<String>), StorageError> {
    let explicit_raw = input
        .service_mode
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let raw_mode = match explicit_raw {
        Some("UNKNOWN") => {
            return Err(StorageError::ValidationFailed(
                "Vui lòng chọn Mang đi hoặc Tại quán trước khi lưu đơn.".to_string(),
            ));
        }
        Some(mode) => mode,
        None => {
            if prior_service_mode == Some("UNKNOWN") {
                return Err(StorageError::ValidationFailed(
                    "Đơn cũ chưa ghi nhận hình thức phục vụ — vui lòng chọn Mang đi hoặc Tại quán."
                        .to_string(),
                ));
            }
            "TAKEAWAY"
        }
    };
    let table_id = input
        .table_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    match raw_mode {
        "TAKEAWAY" => {
            if table_id.is_some() {
                return Err(StorageError::ValidationFailed(
                    "Đơn Mang đi không được gắn bàn.".to_string(),
                ));
            }
            Ok(("TAKEAWAY", None))
        }
        "DINE_IN" => {
            if table_id.is_none() {
                return Err(StorageError::ValidationFailed(
                    "Vui lòng chọn một bàn đang bật cho đơn Tại quán.".to_string(),
                ));
            }
            Ok(("DINE_IN", table_id))
        }
        other => Err(StorageError::ValidationFailed(format!(
            "Hình thức phục vụ không hợp lệ: '{other}'"
        ))),
    }
}

fn resolve_order_service_selection_in_tx(
    tx: &rusqlite::Transaction<'_>,
    service_mode: &'static str,
    requested_table_id: Option<&str>,
    prior: Option<(&str, Option<&str>, &str)>,
) -> Result<(String, Option<String>, String), StorageError> {
    if service_mode == "TAKEAWAY" {
        return Ok(("TAKEAWAY".to_string(), None, String::new()));
    }

    let table_id = requested_table_id.ok_or_else(|| {
        StorageError::ValidationFailed(
            "Vui lòng chọn một bàn đang bật cho đơn Tại quán.".to_string(),
        )
    })?;

    if let Some((prior_mode, prior_table_id, prior_table_name)) = prior {
        if prior_mode == "DINE_IN"
            && prior_table_id == Some(table_id)
            && !prior_table_name.trim().is_empty()
        {
            return Ok((
                "DINE_IN".to_string(),
                Some(table_id.to_string()),
                prior_table_name.to_string(),
            ));
        }
    }

    let cached_table: Option<(String, i64)> = tx
        .query_row(
            "SELECT name, is_active FROM dining_tables_cache WHERE table_id = ?1",
            params![table_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Lookup dining table in cache"))?;

    match cached_table {
        Some((name, is_active)) if is_active != 0 => Ok((
            "DINE_IN".to_string(),
            Some(table_id.to_string()),
            name.trim().to_string(),
        )),
        Some((name, _)) => Err(StorageError::ValidationFailed(format!(
            "Bàn '{}' đã bị tắt bởi Admin, không thể chọn cho đơn mới.",
            name.trim()
        ))),
        None => Err(StorageError::ValidationFailed(
            "Bàn đã chọn không tồn tại trong bộ đệm bàn cục bộ.".to_string(),
        )),
    }
}

impl StorageManager {
    fn validate_authorized_line_size(
        &self,
        product: &crate::storage::catalog::CatalogProduct,
        requested_size_id: Option<&str>,
        requested_size_label: Option<&str>,
        requested_adjustment_vnd: i64,
    ) -> Result<(), StorageError> {
        let variants = self.list_variants_for_product(&product.id)?;
        if !variants.is_empty() {
            match requested_size_id {
                Some(size_id) => {
                    let matched = variants.iter().find(|v| v.id == size_id);
                    match matched {
                        Some(variant)
                            if variant.is_active
                                && requested_size_label == Some(variant.name.trim())
                                && variant.price_adjustment_vnd == requested_adjustment_vnd =>
                        {
                            Ok(())
                        }
                        Some(variant) if !variant.is_active => Err(StorageError::Unauthorized(
                            "Order size variant is inactive in the catalog".to_string(),
                        )),
                        _ => Err(StorageError::Unauthorized(
                            "Order size id, label, and price must match an active catalog variant"
                                .to_string(),
                        )),
                    }
                }
                None => {
                    if requested_size_label.is_some() || requested_adjustment_vnd != 0 {
                        return Err(StorageError::Unauthorized(
                            "Order size label or adjustment requires an active catalog variant"
                                .to_string(),
                        ));
                    }
                    Ok(())
                }
            }
        } else {
            // Product has no Cloud/SQLite variants yet: enforce strict boundary on local defaults
            // so STAFF cannot tamper paid size adjustments or forge unapproved size prices.
            match requested_size_id {
                None => {
                    if requested_size_label.is_some() || requested_adjustment_vnd != 0 {
                        return Err(StorageError::Unauthorized(
                            "Order size label or adjustment requires a valid size".to_string(),
                        ));
                    }
                    Ok(())
                }
                Some(size_id) => {
                    if matches!(product.category_id.as_str(), "topping" | "snack") {
                        return Err(StorageError::Unauthorized(
                            "Size options are not allowed for this product category".to_string(),
                        ));
                    }
                    let valid_local = matches!(
                        (size_id, requested_size_label, requested_adjustment_vnd),
                        ("size_l", Some("Size L"), 5_000) | ("size_xl", Some("Size XL"), 10_000)
                    );
                    if !valid_local {
                        return Err(StorageError::Unauthorized(
                            "Order size id, label, and adjustment must match approved size pricing"
                                .to_string(),
                        ));
                    }
                    Ok(())
                }
            }
        }
    }

    fn validate_authorized_line_modifiers(
        &self,
        product: &crate::storage::catalog::CatalogProduct,
        modifiers: &[SaveOrderModifierInput],
    ) -> Result<(), StorageError> {
        for modifier in modifiers {
            let mod_id = modifier.modifier_id.trim();
            let group_id = modifier.group_id.trim();
            let name = modifier.name_snapshot.trim();
            let origin = modifier.origin.trim();

            if origin == "PENDING_OWNER_DECISION" {
                return Err(StorageError::Unauthorized(
                    "Unapproved modifier policy (PENDING_OWNER_DECISION) is not allowed"
                        .to_string(),
                ));
            }

            if is_valid_drink_level_modifier(group_id, mod_id) {
                if matches!(
                    product.category_id.as_str(),
                    "topping" | "snack" | "ice_cream"
                ) || modifier.price_snapshot_vnd != 0
                    || modifier.quantity != 1
                {
                    return Err(StorageError::Unauthorized(
                        "Invalid drink level modifier or forged price".to_string(),
                    ));
                }
                continue;
            }

            if matches!(product.category_id.as_str(), "topping" | "snack") {
                return Err(StorageError::Unauthorized(
                    "Modifiers are not allowed on this product category".to_string(),
                ));
            }

            let topping_product_id = mod_id.strip_prefix("demo-topping-").unwrap_or(mod_id);
            let topping = self.get_product_by_id(topping_product_id)?.ok_or_else(|| {
                StorageError::Unauthorized(
                    "Modifier is not backed by an active catalog topping".to_string(),
                )
            })?;
            if topping.category_id != "topping"
                || !topping.is_active
                || !topping.is_available
                || topping.base_price_vnd != modifier.price_snapshot_vnd
                || topping.name.trim() != name
            {
                return Err(StorageError::Unauthorized(
                    "Modifier name and price must match an active catalog topping".to_string(),
                ));
            }
        }
        Ok(())
    }

    /// Validates the price authority at the IPC boundary before accepting a staff order.
    /// Existing saved snapshots may retain their original base, size, and modifier prices after catalog edits.
    pub fn save_authorized_order(
        &self,
        input: SaveOrderInput,
    ) -> Result<OrderDetail, StorageError> {
        if input.discount_vnd != 0 {
            return Err(StorageError::Unauthorized(
                "Discount policy is not approved for staff orders".to_string(),
            ));
        }
        let prior = input
            .order_id
            .as_deref()
            .map(|id| self.get_order_detail(id))
            .transpose()?
            .flatten();
        for line in &input.lines {
            let requested_size_id = line
                .size_id_snapshot
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let requested_size_label = line
                .size_label_snapshot
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let prior_snapshot = prior.as_ref().is_some_and(|order| {
                order.lines.iter().any(|saved| {
                    saved_line_matches_prior_snapshot(
                        saved,
                        line,
                        requested_size_id,
                        requested_size_label,
                    )
                })
            });
            if prior_snapshot {
                continue;
            }
            let product = self
                .get_product_by_id(&line.product_id)?
                .ok_or_else(|| StorageError::ValidationFailed("Unknown product in order".into()))?;
            if !product.is_active
                || !product.is_available
                || product.base_price_vnd != line.base_price_snapshot_vnd
            {
                return Err(StorageError::Unauthorized(
                    "Order base price must match the active catalog".to_string(),
                ));
            }
            self.validate_authorized_line_size(
                &product,
                requested_size_id,
                requested_size_label,
                line.size_adjustment_snapshot_vnd,
            )?;
            self.validate_authorized_line_modifiers(&product, &line.modifiers)?;
        }
        self.save_draft_or_open_order(input)
    }
    /// Saves a new or existing `DRAFT`/`OPEN` order atomically inside a single SQLite IMMEDIATE transaction.
    /// Enforces state transitions, optimistic concurrency (`expected_revision`), idempotent `client_save_key`,
    /// checked integer VND totals, and immutable item/modifier snapshots.
    pub fn save_draft_or_open_order(
        &self,
        input: SaveOrderInput,
    ) -> Result<OrderDetail, StorageError> {
        let target_status = OrderStatus::parse(&input.target_status)?;
        if !target_status.is_editable() {
            return Err(StorageError::ValidationFailed(format!(
                "save_draft_or_open_order only permits DRAFT or OPEN status, got '{}'",
                target_status.as_str()
            )));
        }

        let (computed_lines, total_quantity, subtotal_vnd, total_vnd) =
            compute_validated_order_totals(&input.lines, input.discount_vnd)?;
        let line_count = i64::try_from(computed_lines.len()).unwrap_or(0);
        let trimmed_note = input.note.trim().to_string();
        let client_save_key = input
            .client_save_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| {
                StorageError::QueryFailed(format!("Cannot begin save order transaction: {err}"))
            })?;

        let order_id = match input
            .order_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(existing_id) => {
                let current_row: Option<(String, i64, String, Option<String>, String)> = tx
                    .query_row(
                        "SELECT status, revision, service_mode, table_id, table_name_snapshot
                         FROM orders WHERE order_id = ?1",
                        params![existing_id],
                        |row| {
                            Ok((
                                row.get(0)?,
                                row.get(1)?,
                                row.get(2)?,
                                row.get(3)?,
                                row.get(4)?,
                            ))
                        },
                    )
                    .optional()
                    .map_err(|err| map_rusqlite_error(err, "Lookup existing order for update"))?;

                let Some((
                    current_status_raw,
                    current_revision,
                    prior_service_mode,
                    prior_table_id,
                    prior_table_name_snapshot,
                )) = current_row
                else {
                    return Err(StorageError::NotFound(format!(
                        "Order '{existing_id}' does not exist"
                    )));
                };

                let current_status = OrderStatus::parse(&current_status_raw)?;
                if !current_status.is_editable() {
                    return Err(StorageError::InvalidStateTransition {
                        from: current_status.as_str().to_string(),
                        to: target_status.as_str().to_string(),
                    });
                }
                validate_order_transition(current_status, target_status)?;

                let expected_rev = input.expected_revision.ok_or_else(|| {
                    StorageError::ValidationFailed(
                        "expected_revision is required when updating an order".to_string(),
                    )
                })?;
                if expected_rev != current_revision {
                    return Err(StorageError::RevisionConflict {
                        expected: expected_rev,
                        actual: current_revision,
                    });
                }
                let has_redeem: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM order_loyalty WHERE order_id=?1 AND redeem_points>0)",
                    [existing_id], |r| r.get(0),
                ).map_err(|err| map_rusqlite_error(err, "Check point discount before order edit"))?;
                if has_redeem {
                    return Err(StorageError::ValidationFailed(
                        "Hãy bỏ điểm đã đổi trước khi sửa đơn hàng".into(),
                    ));
                }

                let (requested_service_mode, requested_table_id) =
                    normalize_service_request(&input, Some(prior_service_mode.as_str()))?;
                let (resolved_mode, resolved_table_id, resolved_table_name) =
                    resolve_order_service_selection_in_tx(
                        &tx,
                        requested_service_mode,
                        requested_table_id.as_deref(),
                        Some((
                            prior_service_mode.as_str(),
                            prior_table_id.as_deref(),
                            prior_table_name_snapshot.as_str(),
                        )),
                    )?;

                let next_revision = current_revision + 1;
                tx.execute(
                    "UPDATE orders
                     SET status = ?2,
                         revision = ?3,
                         line_count = ?4,
                         total_quantity = ?5,
                         subtotal_vnd = ?6,
                         discount_vnd = ?7,
                         total_vnd = ?8,
                         note = ?9,
                         service_mode = ?10,
                         table_id = ?11,
                         table_name_snapshot = ?12,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                     WHERE order_id = ?1",
                    params![
                        existing_id,
                        target_status.as_str(),
                        next_revision,
                        line_count,
                        total_quantity,
                        subtotal_vnd,
                        input.discount_vnd,
                        total_vnd,
                        trimmed_note,
                        resolved_mode,
                        resolved_table_id,
                        resolved_table_name,
                    ],
                )
                .map_err(|err| map_rusqlite_error(err, "Update order header"))?;

                tx.execute(
                    "DELETE FROM order_lines WHERE order_id = ?1",
                    params![existing_id],
                )
                .map_err(|err| map_rusqlite_error(err, "Replace order_lines"))?;

                existing_id.to_string()
            }
            None => {
                let (requested_service_mode, requested_table_id) =
                    normalize_service_request(&input, None)?;
                if let Some(ref key) = client_save_key {
                    let existing_by_key: Option<String> = tx
                        .query_row(
                            "SELECT order_id FROM orders WHERE client_save_key = ?1",
                            params![key],
                            |row| row.get(0),
                        )
                        .optional()
                        .map_err(|err| map_rusqlite_error(err, "Check client_save_key"))?;

                    if let Some(found_id) = existing_by_key {
                        let existing_detail = load_order_detail_in_conn(&tx, &found_id)?
                            .ok_or_else(|| {
                                StorageError::NotFound(format!("Order '{found_id}' missing"))
                            })?;
                        if !saved_order_matches_create_retry(
                            &existing_detail,
                            &input,
                            &computed_lines,
                            target_status,
                            total_vnd,
                            requested_service_mode,
                            requested_table_id.as_deref(),
                        ) {
                            return Err(StorageError::ValidationFailed(
                                "client_save_key already belongs to a different order payload"
                                    .to_string(),
                            ));
                        }
                        return Ok(existing_detail);
                    }
                }

                let (resolved_mode, resolved_table_id, resolved_table_name) =
                    resolve_order_service_selection_in_tx(
                        &tx,
                        requested_service_mode,
                        requested_table_id.as_deref(),
                        None,
                    )?;

                let seq = next_order_sequence(&tx)?;
                let epoch_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                let new_order_id = format!("ord-{seq:04}-{epoch_ms}");
                let new_order_code = format!("ORD-{seq:04}");

                tx.execute(
                    "INSERT INTO orders (
                        order_id, order_code, status, revision, currency,
                        line_count, total_quantity, subtotal_vnd, discount_vnd, total_vnd,
                        note, service_mode, table_id, table_name_snapshot, client_save_key
                     ) VALUES (?1, ?2, ?3, 1, 'VND', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                    params![
                        new_order_id,
                        new_order_code,
                        target_status.as_str(),
                        line_count,
                        total_quantity,
                        subtotal_vnd,
                        input.discount_vnd,
                        total_vnd,
                        trimmed_note,
                        resolved_mode,
                        resolved_table_id,
                        resolved_table_name,
                        client_save_key,
                    ],
                )
                .map_err(|err| map_rusqlite_error(err, "Insert new order header"))?;

                new_order_id
            }
        };

        for line in computed_lines {
            let line_id = format!("{order_id}-L{}", line.line_seq);
            let size_id = line
                .input
                .size_id_snapshot
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let size_label = line
                .input
                .size_label_snapshot
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());

            tx.execute(
                "INSERT INTO order_lines (
                    order_line_id, order_id, line_seq, product_id, product_name_snapshot,
                    image_src_snapshot, base_price_snapshot_vnd,
                    size_id_snapshot, size_label_snapshot, size_adjustment_snapshot_vnd,
                    modifier_total_snapshot_vnd, unit_price_snapshot_vnd,
                    quantity, line_total_vnd, note, configuration_key
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                params![
                    line_id,
                    order_id,
                    line.line_seq,
                    line.input.product_id.trim(),
                    line.input.product_name_snapshot.trim(),
                    line.input.image_src_snapshot.trim(),
                    line.input.base_price_snapshot_vnd,
                    size_id,
                    size_label,
                    line.input.size_adjustment_snapshot_vnd,
                    line.modifier_total_vnd,
                    line.unit_price_vnd,
                    line.input.quantity,
                    line.line_total_vnd,
                    line.input.note.trim(),
                    line.input.configuration_key.trim(),
                ],
            )
            .map_err(|err| map_rusqlite_error(err, "Insert order_line snapshot"))?;

            for (mod_idx, modifier) in line.input.modifiers.iter().enumerate() {
                let mod_seq = i64::try_from(mod_idx + 1).unwrap_or(1);
                let mod_pk = format!("{line_id}-M{mod_seq}");
                tx.execute(
                    "INSERT INTO order_line_modifiers (
                        order_line_modifier_id, order_line_id, modifier_seq, modifier_id,
                        group_id, name_snapshot, price_snapshot_vnd, quantity, origin
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![
                        mod_pk,
                        line_id,
                        mod_seq,
                        modifier.modifier_id.trim(),
                        modifier.group_id.trim(),
                        modifier.name_snapshot.trim(),
                        modifier.price_snapshot_vnd,
                        modifier.quantity,
                        modifier.origin.trim(),
                    ],
                )
                .map_err(|err| map_rusqlite_error(err, "Insert order_line_modifier snapshot"))?;
            }
        }

        tx.commit().map_err(|err| {
            StorageError::QueryFailed(format!("Failed committing order transaction: {err}"))
        })?;

        load_order_detail_in_conn(&conn, &order_id)?
            .ok_or_else(|| StorageError::NotFound(format!("Saved order '{order_id}' missing")))
    }

    pub fn list_unpaid_orders(&self) -> Result<Vec<OrderSummary>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn
            .prepare(
                "SELECT
                    order_id, order_code, status, revision, currency,
                    line_count, total_quantity, subtotal_vnd, discount_vnd, total_vnd,
                    note, service_mode, table_id, table_name_snapshot, created_at, updated_at, display_code, order_day
                 FROM orders_for_display
                 WHERE status IN ('DRAFT', 'OPEN')
                 ORDER BY updated_at DESC, order_code DESC",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare list_unpaid_orders"))?;

        let rows = stmt
            .query_map([], |row| {
                let status_raw: String = row.get(2)?;
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    status_raw,
                    row.get::<_, i64>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                    row.get::<_, i64>(7)?,
                    row.get::<_, i64>(8)?,
                    row.get::<_, i64>(9)?,
                    row.get::<_, String>(10)?,
                    row.get::<_, String>(11)?,
                    row.get::<_, Option<String>>(12)?,
                    row.get::<_, String>(13)?,
                    row.get::<_, String>(14)?,
                    row.get::<_, String>(15)?,
                    row.get::<_, String>(16)?,
                    row.get::<_, String>(17)?,
                ))
            })
            .map_err(|err| map_rusqlite_error(err, "Query list_unpaid_orders"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect list_unpaid_orders"))?;

        let mut summaries = Vec::with_capacity(rows.len());
        for row in rows {
            summaries.push(OrderSummary {
                order_id: row.0,
                order_code: row.1,
                display_code: row.16,
                order_day: row.17,
                status: OrderStatus::parse(&row.2)?,
                revision: row.3,
                currency: row.4,
                line_count: row.5,
                total_quantity: row.6,
                subtotal_vnd: row.7,
                discount_vnd: row.8,
                total_vnd: row.9,
                note: row.10,
                service_mode: row.11,
                table_id: row.12,
                table_name_snapshot: row.13,
                created_at: row.14,
                updated_at: row.15,
            });
        }
        Ok(summaries)
    }

    pub fn get_order_detail(&self, order_id: &str) -> Result<Option<OrderDetail>, StorageError> {
        let trimmed = order_id.trim();
        if trimmed.is_empty() {
            return Err(StorageError::ValidationFailed(
                "order_id must not be empty".to_string(),
            ));
        }
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        load_order_detail_in_conn(&conn, trimmed)
    }

    pub fn get_order_detail_by_client_save_key(
        &self,
        key: &str,
    ) -> Result<Option<OrderDetail>, StorageError> {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            return Err(StorageError::ValidationFailed(
                "client_save_key must not be empty".to_string(),
            ));
        }
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let order_id: Option<String> = conn
            .query_row(
                "SELECT order_id FROM orders WHERE client_save_key = ?1",
                params![trimmed],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Lookup order by client_save_key"))?;
        order_id
            .map(|id| load_order_detail_in_conn(&conn, &id))
            .transpose()
            .map(Option::flatten)
    }

    pub fn transition_order_status(
        &self,
        order_id: &str,
        target: OrderStatus,
        expected_revision: Option<i64>,
    ) -> Result<OrderDetail, StorageError> {
        let trimmed = order_id.trim();
        if trimmed.is_empty() {
            return Err(StorageError::ValidationFailed(
                "order_id must not be empty".to_string(),
            ));
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| {
                StorageError::QueryFailed(format!("Cannot begin status transition tx: {err}"))
            })?;

        let current_row: Option<(String, i64)> = tx
            .query_row(
                "SELECT status, revision FROM orders WHERE order_id = ?1",
                params![trimmed],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Lookup order for transition"))?;

        let Some((current_raw, current_rev)) = current_row else {
            return Err(StorageError::NotFound(format!(
                "Order '{trimmed}' does not exist"
            )));
        };

        let current_status = OrderStatus::parse(&current_raw)?;
        validate_order_transition(current_status, target)?;
        if matches!(target, OrderStatus::Paid | OrderStatus::Refunded) {
            return Err(StorageError::ValidationFailed(
                "PAID and REFUNDED require dedicated atomic financial transactions".to_string(),
            ));
        }

        if let Some(expected_rev) = expected_revision {
            if expected_rev != current_rev {
                return Err(StorageError::RevisionConflict {
                    expected: expected_rev,
                    actual: current_rev,
                });
            }
        }

        tx.execute(
            "UPDATE orders
             SET status = ?2,
                 revision = revision + 1,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE order_id = ?1",
            params![trimmed, target.as_str()],
        )
        .map_err(|err| map_rusqlite_error(err, "Update order status"))?;

        tx.commit().map_err(|err| {
            StorageError::QueryFailed(format!("Failed committing order transition: {err}"))
        })?;

        load_order_detail_in_conn(&conn, trimmed)?
            .ok_or_else(|| StorageError::NotFound(format!("Order '{trimmed}' missing")))
    }

    pub fn get_sales_history_summary(&self) -> Result<SalesHistorySummary, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let (today_gross_sales_vnd, today_order_count): (i64, i64) = conn
            .query_row(
                "SELECT COALESCE(SUM(amount_vnd), 0), COUNT(*)
                 FROM confirmed_payments
                 WHERE status = 'CONFIRMED'
                   AND date(created_at, '+7 hours') = date('now', '+7 hours')",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|err| map_rusqlite_error(err, "Read today gross sales"))?;

        let today_refunds_vnd: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(amount_vnd), 0)
                 FROM refund_actions
                 WHERE date(created_at, '+7 hours') = date('now', '+7 hours')",
                [],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Read today refunds"))?;

        let all_gross: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(amount_vnd), 0) FROM confirmed_payments WHERE status = 'CONFIRMED'",
                [],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Read total gross sales"))?;

        let all_refunds: i64 = conn
            .query_row(
                "SELECT COALESCE(SUM(amount_vnd), 0) FROM refund_actions",
                [],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Read total refunds"))?;

        let mut stmt = conn
            .prepare(
                "SELECT
                    o.order_id,
                    o.order_code,
                    o.status,
                    o.total_quantity,
                    o.total_vnd,
                    COALESCE((SELECT SUM(r.amount_vnd) FROM refund_actions r WHERE r.order_id = o.order_id), 0) AS refunded_vnd,
                    CASE WHEN EXISTS(SELECT 1 FROM zero_total_sales z WHERE z.order_id=o.order_id)
                         THEN 'LOYALTY_POINTS'
                         ELSE COALESCE((SELECT p.method FROM confirmed_payments p WHERE p.order_id = o.order_id AND p.status = 'CONFIRMED' ORDER BY p.created_at DESC LIMIT 1), 'CASH')
                    END AS payment_method,
                    o.updated_at,
                    o.service_mode,
                    o.table_id,
                    o.table_name_snapshot,
                    EXISTS(SELECT 1 FROM zero_total_cancellations c WHERE c.order_id=o.order_id) AS loyalty_cancelled,
                    o.display_code, o.order_day, o.created_at
                 FROM orders_for_display o
                 WHERE o.status IN ('PAID', 'REFUNDED')
                 ORDER BY o.created_at DESC, o.creation_rowid DESC
                 LIMIT 50",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare paid orders history"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(PaidOrderRecord {
                    order_id: row.get(0)?,
                    order_code: row.get(1)?,
                    status: row.get(2)?,
                    total_quantity: row.get(3)?,
                    total_vnd: row.get(4)?,
                    refunded_vnd: row.get(5)?,
                    payment_method: row.get(6)?,
                    paid_at: row.get(7)?,
                    service_mode: row.get(8)?,
                    table_id: row.get(9)?,
                    table_name_snapshot: row.get(10)?,
                    loyalty_cancelled: row.get(11)?,
                    display_code: row.get(12)?,
                    order_day: row.get(13)?,
                    created_at: row.get(14)?,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query paid orders history"))?;

        let mut recent_orders = Vec::new();
        for item in rows {
            recent_orders.push(item.map_err(|err| map_rusqlite_error(err, "Decode paid order"))?);
        }

        let today_best_sellers = today_best_sellers(&conn)?;

        Ok(SalesHistorySummary {
            today_best_sellers,
            today_gross_sales_vnd,
            today_refunds_vnd,
            today_net_sales_vnd: today_gross_sales_vnd.saturating_sub(today_refunds_vnd),
            today_order_count,
            all_time_net_sales_vnd: all_gross.saturating_sub(all_refunds),
            recent_orders,
        })
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ProductSales {
    pub product_id: String,
    pub name: String,
    pub quantity: i64,
}

fn today_best_sellers(conn: &rusqlite::Connection) -> Result<Vec<ProductSales>, StorageError> {
    let mut stmt = conn.prepare(
        "WITH sales AS (
             SELECT order_id, created_at FROM confirmed_payments WHERE status = 'CONFIRMED'
             UNION ALL
             SELECT order_id, created_at FROM zero_total_sales z
             WHERE NOT EXISTS (SELECT 1 FROM zero_total_cancellations c WHERE c.order_id = z.order_id)
         )
         SELECT l.product_id, COALESCE(p.name, MIN(l.product_name_snapshot)), SUM(l.quantity) AS sold
         FROM sales s
         JOIN order_lines l ON l.order_id = s.order_id
         LEFT JOIN products p ON p.product_id = l.product_id
         WHERE date(s.created_at, '+7 hours') = date('now', '+7 hours')
         GROUP BY l.product_id
         ORDER BY sold DESC, l.product_id
         LIMIT 5",
    ).map_err(|err| map_rusqlite_error(err, "Prepare today's best sellers"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ProductSales {
                product_id: row.get(0)?,
                name: row.get(1)?,
                quantity: row.get(2)?,
            })
        })
        .map_err(|err| map_rusqlite_error(err, "Query today's best sellers"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|err| map_rusqlite_error(err, "Read today's best sellers"))
}

#[test]
fn best_sellers_rank_units_in_vietnam_day() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE confirmed_payments(order_id, created_at, status);
         CREATE TABLE zero_total_sales(order_id, created_at);
         CREATE TABLE zero_total_cancellations(order_id);
         CREATE TABLE products(product_id, name);
         CREATE TABLE order_lines(order_id, product_id, product_name_snapshot, quantity);
         INSERT INTO confirmed_payments VALUES
           ('paid', datetime('now','+7 hours','start of day','-7 hours'), 'CONFIRMED'),
           ('prior', datetime('now','+7 hours','start of day','-7 hours','-1 second'), 'CONFIRMED');
         INSERT INTO zero_total_sales VALUES ('points', datetime('now')), ('void', datetime('now'));
         INSERT INTO zero_total_cancellations VALUES ('void');
         INSERT INTO order_lines VALUES
           ('prior','b','B',20), ('open','b','B',30), ('void','b','B',40),
           ('paid','a','Old A',2), ('paid','b','B',4), ('points','a','A',3);
         INSERT INTO products VALUES ('a','New A');",
    )
    .unwrap();
    let ranked = today_best_sellers(&db).unwrap();
    assert_eq!(ranked.len(), 2);
    assert_eq!((ranked[0].name.as_str(), ranked[0].quantity), ("New A", 5));
    assert_eq!((ranked[1].name.as_str(), ranked[1].quantity), ("B", 4));
}

#[derive(Debug, Clone, Serialize)]
pub struct PaidOrderRecord {
    pub order_id: String,
    pub order_code: String,
    pub display_code: String,
    pub order_day: String,
    pub status: String,
    pub total_quantity: i64,
    pub total_vnd: i64,
    pub refunded_vnd: i64,
    pub payment_method: String,
    pub paid_at: String,
    pub created_at: String,
    pub service_mode: String,
    pub table_id: Option<String>,
    pub table_name_snapshot: String,
    pub loyalty_cancelled: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SalesHistorySummary {
    pub today_best_sellers: Vec<ProductSales>,
    pub today_gross_sales_vnd: i64,
    pub today_refunds_vnd: i64,
    pub today_net_sales_vnd: i64,
    pub today_order_count: i64,
    pub all_time_net_sales_vnd: i64,
    pub recent_orders: Vec<PaidOrderRecord>,
}
