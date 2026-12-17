use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use rand_core::OsRng;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const MAX_FAILED_LOGINS: i64 = 5;
const LOCK_SECONDS: i64 = 15 * 60;
const IDLE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const MAX_SESSION_AGE: Duration = Duration::from_secs(8 * 60 * 60);

#[derive(Debug, Clone)]
pub(crate) struct StaffSession {
    pub staff_id: String,
    pub role: String,
    pub cloud_username: Option<String>,
    pub created: Instant,
    pub last_seen: Instant,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct BootstrapAdminInput {
    #[serde(default)]
    pub staff_id: Option<String>,
    pub display_name: String,
    pub pin: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreateStaffInput {
    pub staff_id: String,
    pub display_name: String,
    pub role: String,
    pub pin: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LoginInput {
    pub staff_id: String,
    pub pin: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SessionIdentity {
    pub staff_id: String,
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoginResult {
    pub session_token: String,
    pub staff_id: String,
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StaffAccountSummary {
    pub staff_id: String,
    pub display_name: String,
    pub role: String,
    pub is_active: bool,
    pub is_locked: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ResetStaffPinInput {
    pub staff_id: String,
    pub new_pin: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeleteStaffInput {
    pub staff_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SetStaffActiveInput {
    pub staff_id: String,
    pub is_active: bool,
}

fn validate_password(password: &str) -> Result<(), StorageError> {
    let has_len = (6..=64).contains(&password.len());
    let no_space = !password.chars().any(char::is_whitespace);
    let has_upper = password.chars().any(|c| c.is_ascii_uppercase());
    let has_lower = password.chars().any(|c| c.is_ascii_lowercase());
    let has_digit = password.chars().any(|c| c.is_ascii_digit());
    let has_special = password
        .chars()
        .any(|c| !c.is_ascii_alphanumeric() && !c.is_whitespace());
    if has_len && no_space && has_upper && has_lower && has_digit && has_special {
        Ok(())
    } else {
        Err(StorageError::ValidationFailed(
            "Password must be 6-64 characters and include uppercase, lowercase, digit, and special character".into(),
        ))
    }
}

fn validate_staff_id(id: &str) -> Result<(), StorageError> {
    if (3..=32).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
    {
        Ok(())
    } else {
        Err(StorageError::ValidationFailed("Invalid staff ID".into()))
    }
}

fn hash_pin(pin: &str) -> Result<String, StorageError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pin.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|err| StorageError::QueryFailed(format!("Hash staff PIN: {err}")))
}

fn verify_pin(pin: &str, encoded: &str) -> bool {
    PasswordHash::new(encoded).ok().is_some_and(|hash| {
        Argon2::default()
            .verify_password(pin.as_bytes(), &hash)
            .is_ok()
    })
}

fn now_unix() -> Result<i64, StorageError> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|err| StorageError::QueryFailed(format!("Read system time: {err}")))?
        .as_secs() as i64)
}

impl StorageManager {
    pub fn needs_admin_bootstrap(&self) -> Result<bool, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM staff_accounts", [], |row| row.get(0))
            .map_err(|err| map_rusqlite_error(err, "Count staff accounts"))?;
        Ok(count == 0)
    }

    pub fn bootstrap_admin(&self, input: BootstrapAdminInput) -> Result<(), StorageError> {
        let admin_id = input
            .staff_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("admin");
        validate_staff_id(admin_id)?;
        let name = input.display_name.trim();
        if name.is_empty() || name.len() > 80 {
            return Err(StorageError::ValidationFailed(
                "Invalid admin display name".into(),
            ));
        }
        validate_password(&input.pin)?;
        let pin_hash = hash_pin(&input.pin)?;
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin admin bootstrap"))?;
        let count: i64 = tx
            .query_row("SELECT COUNT(*) FROM staff_accounts", [], |row| row.get(0))
            .map_err(|err| map_rusqlite_error(err, "Check admin bootstrap"))?;
        if count != 0 {
            return Err(StorageError::Unauthorized(
                "Admin bootstrap is already complete".into(),
            ));
        }
        tx.execute(
            "INSERT INTO staff_accounts (staff_id, display_name, role, pin_hash) VALUES (?1, ?2, 'ADMIN', ?3)",
            params![admin_id, name, pin_hash],
        )
        .map_err(|err| map_rusqlite_error(err, "Create first admin"))?;
        tx.execute(
            "INSERT INTO staff_auth_audit (audit_id, staff_id, event_type) VALUES (?1, ?2, 'BOOTSTRAP_ADMIN')",
            params![Uuid::new_v4().to_string(), admin_id],
        )
        .map_err(|err| map_rusqlite_error(err, "Audit admin bootstrap"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit admin bootstrap"))
    }

    pub fn create_staff_account(
        &self,
        session_token: &str,
        input: CreateStaffInput,
    ) -> Result<(), StorageError> {
        self.require_role(session_token, "ADMIN")?;
        validate_staff_id(&input.staff_id)?;
        validate_password(&input.pin)?;
        let name = input.display_name.trim();
        if name.is_empty() || name.len() > 80 || !matches!(input.role.as_str(), "STAFF" | "ADMIN") {
            return Err(StorageError::ValidationFailed(
                "Invalid staff account".into(),
            ));
        }
        let hash = hash_pin(&input.pin)?;
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin create staff"))?;
        tx.execute("INSERT INTO staff_accounts (staff_id, display_name, role, pin_hash) VALUES (?1, ?2, ?3, ?4)",
            params![input.staff_id, name, input.role, hash])
            .map_err(|err| map_rusqlite_error(err, "Create staff account"))?;
        tx.execute("INSERT INTO staff_auth_audit (audit_id, staff_id, event_type) VALUES (?1, ?2, 'CREATE_STAFF')",
            params![Uuid::new_v4().to_string(), input.staff_id])
            .map_err(|err| map_rusqlite_error(err, "Audit create staff"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit create staff"))
    }

    pub fn login_staff(&self, input: LoginInput) -> Result<LoginResult, StorageError> {
        let id = input.staff_id.trim();
        if validate_staff_id(id).is_err() || input.pin.is_empty() || input.pin.len() > 64 {
            return Err(StorageError::Unauthorized("Invalid staff ID or PIN".into()));
        }
        let now = now_unix()?;
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin staff login"))?;
        let row: Option<(String, String, String, i64, i64, i64)> = tx.query_row(
            "SELECT display_name, role, pin_hash, failed_attempts, locked_until, is_active FROM staff_accounts WHERE staff_id = ?1",
            [id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
        ).optional().map_err(|err| map_rusqlite_error(err, "Read staff login"))?;
        let Some((display_name, role, encoded, failed, locked_until, active)) = row else {
            return Err(StorageError::Unauthorized("Invalid staff ID or PIN".into()));
        };
        if active != 1 || locked_until > now {
            return Err(StorageError::Unauthorized(
                "Staff account is inactive or temporarily locked".into(),
            ));
        }
        if !verify_pin(&input.pin, &encoded) {
            let base_failed = if locked_until > 0 && locked_until <= now {
                0
            } else {
                failed
            };
            let next = base_failed + 1;
            let locked = if next >= MAX_FAILED_LOGINS {
                now + LOCK_SECONDS
            } else {
                0
            };
            tx.execute("UPDATE staff_accounts SET failed_attempts = ?2, locked_until = ?3 WHERE staff_id = ?1", params![id, next, locked])
                .map_err(|err| map_rusqlite_error(err, "Count failed PIN"))?;
            tx.execute(
                "INSERT INTO staff_auth_audit (audit_id, staff_id, event_type) VALUES (?1, ?2, ?3)",
                params![
                    Uuid::new_v4().to_string(),
                    id,
                    if locked > 0 { "LOCKED" } else { "LOGIN_DENIED" }
                ],
            )
            .map_err(|err| map_rusqlite_error(err, "Audit failed PIN"))?;
            tx.commit()
                .map_err(|err| map_rusqlite_error(err, "Commit failed PIN"))?;
            if locked > 0 {
                return Err(StorageError::Unauthorized(
                    "Account temporarily locked for 15 minutes after 5 failed PIN attempts".into(),
                ));
            }
            return Err(StorageError::Unauthorized("Invalid staff ID or PIN".into()));
        }
        tx.execute(
            "UPDATE staff_accounts SET failed_attempts = 0, locked_until = 0 WHERE staff_id = ?1",
            [id],
        )
        .map_err(|err| map_rusqlite_error(err, "Reset failed PIN count"))?;
        tx.execute("INSERT INTO staff_auth_audit (audit_id, staff_id, event_type) VALUES (?1, ?2, 'LOGIN_OK')", params![Uuid::new_v4().to_string(), id])
            .map_err(|err| map_rusqlite_error(err, "Audit login"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit login"))?;
        drop(conn);
        let token = Uuid::new_v4().to_string();
        let now = Instant::now();
        self.sessions
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?
            .insert(
                token.clone(),
                StaffSession {
                    staff_id: id.to_string(),
                    role: role.clone(),
                    cloud_username: None,
                    created: now,
                    last_seen: now,
                },
            );
        Ok(LoginResult {
            session_token: token,
            staff_id: id.to_string(),
            display_name,
            role,
        })
    }

    /// A verified Cloud ADMIN may open the local ADMIN workspace without a second password.
    /// The local account is used only for existing on-device permission checks and audit trails.
    pub fn login_admin_from_cloud(
        &self,
        cloud_username: &str,
    ) -> Result<LoginResult, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let staff_id: String = conn
            .query_row(
                "SELECT staff_id FROM staff_accounts WHERE role = 'ADMIN' AND is_active = 1 ORDER BY rowid LIMIT 1",
                [],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Find local admin for Cloud login"))?;
        conn.execute(
            "INSERT INTO staff_auth_audit (audit_id, staff_id, event_type, detail) VALUES (?1, ?2, 'LOGIN_OK', ?3)",
            params![Uuid::new_v4().to_string(), staff_id, format!("CLOUD_ADMIN:{cloud_username}")],
        )
        .map_err(|err| map_rusqlite_error(err, "Audit Cloud admin login"))?;
        drop(conn);
        let token = Uuid::new_v4().to_string();
        let now = Instant::now();
        self.sessions
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?
            .insert(
                token.clone(),
                StaffSession {
                    staff_id: staff_id.clone(),
                    role: "ADMIN".into(),
                    cloud_username: Some(cloud_username.to_string()),
                    created: now,
                    last_seen: now,
                },
            );
        Ok(LoginResult {
            session_token: token,
            staff_id,
            display_name: cloud_username.to_string(),
            role: "ADMIN".into(),
        })
    }

    pub fn require_role(
        &self,
        session_token: &str,
        required_role: &str,
    ) -> Result<String, StorageError> {
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?;
        let Some(session) = sessions.get_mut(session_token) else {
            return Err(StorageError::Unauthorized("Sign in is required".into()));
        };
        if session.created.elapsed() > MAX_SESSION_AGE || session.last_seen.elapsed() > IDLE_TIMEOUT
        {
            sessions.remove(session_token);
            return Err(StorageError::Unauthorized(
                "Session expired; sign in again".into(),
            ));
        }
        if required_role == "ADMIN" && session.role != "ADMIN" {
            let denied_staff_id = session.staff_id.clone();
            drop(sessions);
            if let Ok(conn) = self.conn.lock() {
                let _ = conn.execute(
                    "INSERT INTO staff_auth_audit (audit_id, staff_id, event_type, detail) VALUES (?1, ?2, 'ACCESS_DENIED', ?3)",
                    params![Uuid::new_v4().to_string(), denied_staff_id, required_role],
                );
            }
            return Err(StorageError::Unauthorized("Admin role required".into()));
        }
        session.last_seen = Instant::now();
        Ok(session.staff_id.clone())
    }

    pub fn require_role_identity(
        &self,
        session_token: &str,
        required_role: &str,
    ) -> Result<SessionIdentity, StorageError> {
        let staff_id = self.require_role(session_token, required_role)?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let row: Option<(String, String, i64)> = conn
            .query_row(
                "SELECT display_name, role, is_active FROM staff_accounts WHERE staff_id = ?1",
                params![&staff_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Read session staff identity"))?;
        let Some((display_name, role, is_active)) = row else {
            return Err(StorageError::Unauthorized(
                "Staff account not found; sign in again".into(),
            ));
        };
        if is_active != 1 {
            return Err(StorageError::Unauthorized(
                "Staff account is inactive; sign in again".into(),
            ));
        }
        let cloud_username = self
            .sessions
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?
            .get(session_token)
            .and_then(|session| session.cloud_username.clone());
        Ok(SessionIdentity {
            staff_id,
            display_name: cloud_username.unwrap_or(display_name),
            role,
        })
    }

    pub fn logout_staff(&self, session_token: &str) -> Result<(), StorageError> {
        let removed = self
            .sessions
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?
            .remove(session_token);
        if let Some(session) = removed {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            conn.execute("INSERT INTO staff_auth_audit (audit_id, staff_id, event_type) VALUES (?1, ?2, 'LOGOUT')",
                params![Uuid::new_v4().to_string(), session.staff_id])
                .map_err(|err| map_rusqlite_error(err, "Audit logout"))?;
        }
        Ok(())
    }

    pub fn delete_staff_account(
        &self,
        session_token: &str,
        input: DeleteStaffInput,
    ) -> Result<(), StorageError> {
        let actor_id = self.require_role(session_token, "ADMIN")?;
        let target_id = input.staff_id.trim();
        validate_staff_id(target_id)?;
        if target_id == actor_id {
            return Err(StorageError::ValidationFailed(
                "Không thể xóa tài khoản quản trị đang đăng nhập.".into(),
            ));
        }
        let deleted_key = format!("staff_deleted_{target_id}");
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin delete staff"))?;
        let row: Option<(String, i64, Option<String>)> = tx
            .query_row(
                "SELECT s.role, s.is_active,
                        (SELECT m.meta_value FROM app_metadata m WHERE m.meta_key = ?2)
                 FROM staff_accounts s
                 WHERE s.staff_id = ?1",
                params![target_id, deleted_key],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Read staff for deletion"))?;
        let Some((role, is_active, deleted_flag)) = row else {
            return Err(StorageError::NotFound(
                "Không tìm thấy tài khoản nhân viên.".into(),
            ));
        };
        if deleted_flag.as_deref() == Some("1") {
            return Err(StorageError::NotFound(
                "Tài khoản này đã được xóa trước đó.".into(),
            ));
        }
        if role == "ADMIN" && is_active == 1 {
            let other_admins: i64 = tx
                .query_row(
                    "SELECT COUNT(*)
                     FROM staff_accounts s
                     WHERE s.role = 'ADMIN'
                       AND s.is_active = 1
                       AND s.staff_id != ?1
                       AND NOT EXISTS (
                           SELECT 1 FROM app_metadata m
                           WHERE m.meta_key = 'staff_deleted_' || s.staff_id
                             AND m.meta_value = '1'
                       )",
                    [target_id],
                    |row| row.get(0),
                )
                .map_err(|err| map_rusqlite_error(err, "Count remaining admins"))?;
            if other_admins == 0 {
                return Err(StorageError::ValidationFailed(
                    "Cần giữ lại ít nhất một tài khoản quản trị đang hoạt động.".into(),
                ));
            }
        }
        let holding_open_shift: i64 = tx
            .query_row(
                "SELECT COUNT(*)
                 FROM cash_shifts
                 WHERE status = 'SHIFT_OPEN'
                   AND (opened_by_staff_id = ?1 OR current_staff_id = ?1)",
                [target_id],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Check staff open cash shift"))?;
        if holding_open_shift > 0 {
            return Err(StorageError::ValidationFailed(
                "Nhân viên đang giữ ca tiền mặt đang mở. Hãy đóng ca trước khi xóa tài khoản."
                    .into(),
            ));
        }
        tx.execute(
            "UPDATE staff_accounts
             SET is_active = 0, pin_hash = '!DELETED!', failed_attempts = 0, locked_until = 0
             WHERE staff_id = ?1",
            [target_id],
        )
        .map_err(|err| map_rusqlite_error(err, "Soft delete staff account"))?;
        tx.execute(
            "INSERT INTO app_metadata (meta_key, meta_value, updated_at)
             VALUES (?1, '1', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
             ON CONFLICT(meta_key) DO UPDATE
               SET meta_value = excluded.meta_value,
                   updated_at = excluded.updated_at",
            [deleted_key],
        )
        .map_err(|err| map_rusqlite_error(err, "Persist staff deletion marker"))?;
        let detail = format!("DELETE_STAFF by {actor_id}");
        tx.execute(
            "INSERT INTO staff_auth_audit (audit_id, staff_id, event_type, detail)
             VALUES (?1, ?2, 'CREATE_STAFF', ?3)",
            params![Uuid::new_v4().to_string(), target_id, detail],
        )
        .map_err(|err| map_rusqlite_error(err, "Audit staff deletion"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit staff deletion"))?;
        drop(conn);
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.retain(|_, s| s.staff_id != target_id);
        }
        Ok(())
    }

    pub fn list_login_accounts(&self) -> Result<Vec<StaffAccountSummary>, StorageError> {
        let now = now_unix()?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn
            .prepare(
                "SELECT staff_id, display_name, role, is_active, locked_until
                 FROM staff_accounts
                 WHERE is_active = 1
                   AND NOT EXISTS (
                       SELECT 1 FROM app_metadata
                       WHERE meta_key = 'staff_deleted_' || staff_accounts.staff_id
                         AND meta_value = '1'
                   )
                 ORDER BY CASE role WHEN 'ADMIN' THEN 0 ELSE 1 END, staff_id ASC",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare login accounts"))?;
        let rows = stmt
            .query_map([], |row| {
                let locked_until: i64 = row.get(4)?;
                Ok(StaffAccountSummary {
                    staff_id: row.get(0)?,
                    display_name: row.get(1)?,
                    role: row.get(2)?,
                    is_active: row.get::<_, i64>(3)? == 1,
                    is_locked: locked_until > now,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query login accounts"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|err| map_rusqlite_error(err, "Decode login account"))?);
        }
        Ok(out)
    }

    pub fn list_staff_accounts(
        &self,
        session_token: &str,
    ) -> Result<Vec<StaffAccountSummary>, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let now = now_unix()?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn
            .prepare(
                "SELECT staff_id, display_name, role, is_active, locked_until
                 FROM staff_accounts
                 WHERE NOT EXISTS (
                     SELECT 1 FROM app_metadata
                     WHERE meta_key = 'staff_deleted_' || staff_accounts.staff_id
                       AND meta_value = '1'
                 )
                 ORDER BY CASE role WHEN 'ADMIN' THEN 0 ELSE 1 END, staff_id ASC",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare staff accounts"))?;
        let rows = stmt
            .query_map([], |row| {
                let locked_until: i64 = row.get(4)?;
                Ok(StaffAccountSummary {
                    staff_id: row.get(0)?,
                    display_name: row.get(1)?,
                    role: row.get(2)?,
                    is_active: row.get::<_, i64>(3)? == 1,
                    is_locked: locked_until > now,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query staff accounts"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|err| map_rusqlite_error(err, "Decode staff account"))?);
        }
        Ok(out)
    }

    pub fn reset_staff_pin(
        &self,
        session_token: &str,
        input: ResetStaffPinInput,
    ) -> Result<(), StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let target_id = input.staff_id.trim();
        validate_staff_id(target_id)?;
        validate_password(&input.new_pin)?;
        let hash = hash_pin(&input.new_pin)?;
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin reset PIN"))?;
        let changed = tx
            .execute(
                "UPDATE staff_accounts SET pin_hash = ?2, failed_attempts = 0, locked_until = 0 WHERE staff_id = ?1",
                params![target_id, hash],
            )
            .map_err(|err| map_rusqlite_error(err, "Update staff PIN"))?;
        if changed == 0 {
            return Err(StorageError::NotFound(format!(
                "Không tìm thấy tài khoản {target_id}"
            )));
        }
        tx.execute(
            "INSERT INTO staff_auth_audit (audit_id, staff_id, event_type, detail) VALUES (?1, ?2, 'CREATE_STAFF', 'RESET_PIN')",
            params![Uuid::new_v4().to_string(), target_id],
        )
        .map_err(|err| map_rusqlite_error(err, "Audit reset PIN"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit reset PIN"))
    }

    pub fn set_staff_active(
        &self,
        session_token: &str,
        input: SetStaffActiveInput,
    ) -> Result<(), StorageError> {
        let actor_id = self.require_role(session_token, "ADMIN")?;
        let target_id = input.staff_id.trim();
        validate_staff_id(target_id)?;
        if !input.is_active && actor_id == target_id {
            return Err(StorageError::ValidationFailed(
                "Không thể tự khóa tài khoản đang đăng nhập.".into(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin set staff active"))?;
        let target_role: Option<String> = tx
            .query_row(
                "SELECT role FROM staff_accounts WHERE staff_id = ?1",
                [target_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find staff role"))?;
        let Some(target_role) = target_role else {
            return Err(StorageError::NotFound(format!(
                "Không tìm thấy tài khoản {target_id}"
            )));
        };
        if !input.is_active && target_role == "ADMIN" {
            let active_admins: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM staff_accounts WHERE role = 'ADMIN' AND is_active = 1",
                    [],
                    |row| row.get(0),
                )
                .map_err(|err| map_rusqlite_error(err, "Count active admins"))?;
            if active_admins <= 1 {
                return Err(StorageError::ValidationFailed(
                    "Phải giữ lại ít nhất 1 tài khoản Quản trị viên đang hoạt động.".into(),
                ));
            }
        }
        tx.execute(
            "UPDATE staff_accounts SET is_active = ?2, failed_attempts = 0, locked_until = 0 WHERE staff_id = ?1",
            params![target_id, if input.is_active { 1 } else { 0 }],
        )
        .map_err(|err| map_rusqlite_error(err, "Update staff active flag"))?;
        let detail = if input.is_active {
            "ACTIVATE_STAFF"
        } else {
            "DEACTIVATE_STAFF"
        };
        tx.execute(
            "INSERT INTO staff_auth_audit (audit_id, staff_id, event_type, detail) VALUES (?1, ?2, 'CREATE_STAFF', ?3)",
            params![Uuid::new_v4().to_string(), target_id, detail],
        )
        .map_err(|err| map_rusqlite_error(err, "Audit staff active flag"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit staff active flag"))?;
        drop(conn);
        if !input.is_active {
            if let Ok(mut sessions) = self.sessions.lock() {
                sessions.retain(|_, s| s.staff_id != target_id);
            }
        }
        Ok(())
    }
}
