export interface BackupEnv {
  BREWPOS_BACKUPS?: R2Bucket;
  BACKUP_MAX_BYTES?: string;
  BACKUP_RETENTION_DAYS?: string;
}

export interface BackupRetentionResult {
  retention_days: number;
  pruned_count: number;
  failed_count: number;
}

export type R2BackupStatus =
  | "NOT_CONFIGURED"
  | "CONFIGURED_NO_BACKUP"
  | "BACKUP_OK"
  | "BACKUP_STALE";

export interface CloudBackupRecord {
  backup_id: string;
  device_id: string;
  r2_key: string;
  encryption_algorithm: string;
  kdf_algorithm: string;
  format_version: number;
  ciphertext_sha256: string;
  ciphertext_bytes: number;
  plaintext_sha256: string;
  plaintext_bytes: number;
  ledger_count: number;
  ledger_amount_vnd: number;
  outbox_count: number;
  backup_created_at: string;
  uploaded_at_epoch: number;
}

const DEFAULT_MAX_BACKUP_BYTES = 50 * 1024 * 1024;
const HARD_MAX_BACKUP_BYTES = 95 * 1024 * 1024;
const MIN_TEST_MAX_BACKUP_BYTES = 1024;
const BREWPOS_ENC_V1_MAGIC = new TextEncoder().encode("BREWPOS-ENC-v1\0");
const ENC_V1_SALT_BYTES = 16;
const ENC_V1_NONCE_PREFIX_BYTES = 8;
const ENC_V1_PLAINTEXT_LEN_OFFSET =
  BREWPOS_ENC_V1_MAGIC.byteLength +
  ENC_V1_SALT_BYTES +
  ENC_V1_NONCE_PREFIX_BYTES;
const ENC_V1_PLAINTEXT_SHA256_OFFSET = ENC_V1_PLAINTEXT_LEN_OFFSET + 8;
const ENC_V1_SHA256_HEX_BYTES = 64;
const ENC_V1_HEADER_BYTES =
  ENC_V1_PLAINTEXT_SHA256_OFFSET + ENC_V1_SHA256_HEX_BYTES;
const ENC_V1_CHUNK_SIZE = 1024 * 1024;
const ENC_V1_TAG_BYTES = 16;
const MIN_ENCRYPTED_PAYLOAD_BYTES =
  ENC_V1_HEADER_BYTES + 1 + ENC_V1_TAG_BYTES;
const DEFAULT_BACKUP_RETENTION_DAYS = 30;
const MIN_BACKUP_RETENTION_DAYS = 1;
const MAX_BACKUP_RETENTION_DAYS = 3650;
const SECONDS_PER_DAY = 86400;
const SQLITE_PLAINTEXT_MAGIC = new TextEncoder().encode("SQLite format 3");
const ALLOWED_ENCRYPTION_ALGORITHMS = new Set(["AES-256-GCM"]);
const ALLOWED_KDF_ALGORITHMS = new Set(["ARGON2ID"]);
const HEX_SHA256_RE = /^[a-f0-9]{64}$/;
const BACKUP_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function jsonReply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: BASE_HEADERS,
  });
}

function errorReply(code: string, message: string, status: number): Response {
  return jsonReply({ error: { code, message } }, status);
}

function parseIntHeader(
  headers: Headers,
  name: string,
  min: number,
  max: number,
): number | null {
  const raw = headers.get(name)?.trim();
  if (!raw || !/^-?\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

function resolveMaxBackupBytes(rawLimit?: string): number {
  if (!rawLimit) return DEFAULT_MAX_BACKUP_BYTES;
  const trimmed = rawLimit.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_MAX_BACKUP_BYTES;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return DEFAULT_MAX_BACKUP_BYTES;
  return Math.min(
    HARD_MAX_BACKUP_BYTES,
    Math.max(MIN_TEST_MAX_BACKUP_BYTES, parsed),
  );
}

export function resolveRetentionDays(rawDays?: string | number): number {
  if (typeof rawDays === "number") {
    if (!Number.isSafeInteger(rawDays)) return DEFAULT_BACKUP_RETENTION_DAYS;
    return Math.min(
      MAX_BACKUP_RETENTION_DAYS,
      Math.max(MIN_BACKUP_RETENTION_DAYS, rawDays),
    );
  }
  if (!rawDays) return DEFAULT_BACKUP_RETENTION_DAYS;
  const trimmed = rawDays.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_BACKUP_RETENTION_DAYS;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return DEFAULT_BACKUP_RETENTION_DAYS;
  return Math.min(
    MAX_BACKUP_RETENTION_DAYS,
    Math.max(MIN_BACKUP_RETENTION_DAYS, parsed),
  );
}

function startsWithSqliteMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < SQLITE_PLAINTEXT_MAGIC.byteLength) return false;
  for (let i = 0; i < SQLITE_PLAINTEXT_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== SQLITE_PLAINTEXT_MAGIC[i]) return false;
  }
  return true;
}

export function validateBrewposEncV1Payload(
  bytes: Uint8Array,
  expectedPlaintextBytes: number,
  expectedPlaintextSha256: string,
): { ok: true } | { ok: false; code: string; message: string } {
  if (startsWithSqliteMagic(bytes)) {
    return {
      ok: false,
      code: "PLAINTEXT_SQLITE_REJECTED",
      message: "Plaintext SQLite backups are not allowed; encrypt before upload",
    };
  }
  if (bytes.byteLength < MIN_ENCRYPTED_PAYLOAD_BYTES) {
    return {
      ok: false,
      code: "INVALID_ENCRYPTED_PAYLOAD",
      message:
        "Encrypted backup payload is shorter than BREWPOS-ENC-v1 minimum size",
    };
  }
  for (let i = 0; i < BREWPOS_ENC_V1_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== BREWPOS_ENC_V1_MAGIC[i]) {
      return {
        ok: false,
        code: "INVALID_ENCRYPTED_MAGIC",
        message: "Encrypted backup must start with BREWPOS-ENC-v1 header magic",
      };
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerPlaintextLen = view.getBigUint64(
    ENC_V1_PLAINTEXT_LEN_OFFSET,
    true,
  );
  if (headerPlaintextLen === 0n) {
    return {
      ok: false,
      code: "INVALID_ENCRYPTED_PAYLOAD",
      message: "Header plaintext length must be positive",
    };
  }
  if (headerPlaintextLen !== BigInt(expectedPlaintextBytes)) {
    return {
      ok: false,
      code: "ENCRYPTED_HEADER_MISMATCH",
      message: "Header plaintext length does not match x-brewpos-plaintext-bytes",
    };
  }
  const headerHashSlice = bytes.subarray(
    ENC_V1_PLAINTEXT_SHA256_OFFSET,
    ENC_V1_HEADER_BYTES,
  );
  const headerHashText = new TextDecoder().decode(headerHashSlice);
  if (!/^[a-fA-F0-9]{64}$/.test(headerHashText)) {
    return {
      ok: false,
      code: "INVALID_ENCRYPTED_PAYLOAD",
      message: "Header plaintext SHA-256 must be 64 ASCII hex characters",
    };
  }
  if (headerHashText.toLowerCase() !== expectedPlaintextSha256.toLowerCase()) {
    return {
      ok: false,
      code: "ENCRYPTED_HEADER_MISMATCH",
      message:
        "Header plaintext SHA-256 does not match x-brewpos-plaintext-sha256",
    };
  }
  const chunkSize = BigInt(ENC_V1_CHUNK_SIZE);
  const chunkCount = (headerPlaintextLen + chunkSize - 1n) / chunkSize;
  if (chunkCount > 0xffff_ffffn) {
    return {
      ok: false,
      code: "INVALID_ENCRYPTED_PAYLOAD",
      message: "Encrypted backup exceeds maximum supported chunk count",
    };
  }
  const expectedCiphertextLen =
    BigInt(ENC_V1_HEADER_BYTES) +
    headerPlaintextLen +
    chunkCount * BigInt(ENC_V1_TAG_BYTES);
  if (BigInt(bytes.byteLength) !== expectedCiphertextLen) {
    return {
      ok: false,
      code: "INVALID_ENCRYPTED_LENGTH",
      message:
        "Ciphertext length does not match BREWPOS-ENC-v1 header, chunk, and AES-GCM tag framing",
    };
  }
  return { ok: true };
}

async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function readRequestBytesWithinLimit(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | "TOO_LARGE" | "MISSING_BODY"> {
  if (!request.body) return "MISSING_BODY";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return "TOO_LARGE";
      }
      chunks.push(value);
    }
  } catch {
    return "MISSING_BODY";
  }
  const combined = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function getR2BackupStatus(
  db: D1Database,
  bucket?: R2Bucket,
  staleAfterSeconds = 26 * 3600,
): Promise<{
  r2_status: R2BackupStatus;
  latest_uploaded_at_epoch: number | null;
  backup_count: number;
}> {
  if (!bucket) {
    return {
      r2_status: "NOT_CONFIGURED",
      latest_uploaded_at_epoch: null,
      backup_count: 0,
    };
  }
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS backup_count, MAX(uploaded_at_epoch) AS latest_uploaded_at_epoch FROM cloud_backups",
    )
    .first<{ backup_count: number | null; latest_uploaded_at_epoch: number | null }>();
  const count = row?.backup_count ?? 0;
  const latest = row?.latest_uploaded_at_epoch ?? null;
  if (count === 0 || latest === null) {
    return {
      r2_status: "CONFIGURED_NO_BACKUP",
      latest_uploaded_at_epoch: null,
      backup_count: 0,
    };
  }
  const now = Math.floor(Date.now() / 1000);
  const status: R2BackupStatus =
    now - latest > staleAfterSeconds ? "BACKUP_STALE" : "BACKUP_OK";
  return {
    r2_status: status,
    latest_uploaded_at_epoch: latest,
    backup_count: count,
  };
}

export async function uploadDeviceBackup(
  request: Request,
  db: D1Database,
  env: BackupEnv,
  deviceId: string,
  backupId: string,
): Promise<Response> {
  if (!env.BREWPOS_BACKUPS) {
    return errorReply(
      "R2_NOT_CONFIGURED",
      "Cloud R2 backup bucket is not configured",
      503,
    );
  }
  if (!BACKUP_ID_RE.test(backupId)) {
    return errorReply("INVALID_BACKUP_ID", "Invalid backup ID format", 400);
  }
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/octet-stream")) {
    return errorReply(
      "UNSUPPORTED_MEDIA_TYPE",
      "Content-Type must be application/octet-stream",
      415,
    );
  }

  const formatVersion = parseIntHeader(
    request.headers,
    "x-brewpos-backup-format-version",
    1,
    1,
  );
  const encryption = request.headers.get("x-brewpos-encryption")?.trim() ?? "";
  const kdf = request.headers.get("x-brewpos-kdf")?.trim() ?? "";
  const ciphertextSha256 =
    request.headers.get("x-brewpos-ciphertext-sha256")?.trim().toLowerCase() ?? "";
  const plaintextSha256 =
    request.headers.get("x-brewpos-plaintext-sha256")?.trim().toLowerCase() ?? "";
  const plaintextBytes = parseIntHeader(
    request.headers,
    "x-brewpos-plaintext-bytes",
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const ledgerCount = parseIntHeader(
    request.headers,
    "x-brewpos-ledger-count",
    0,
    Number.MAX_SAFE_INTEGER,
  );
  const ledgerAmountVnd = parseIntHeader(
    request.headers,
    "x-brewpos-ledger-amount-vnd",
    Number.MIN_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER,
  );
  const outboxCount = parseIntHeader(
    request.headers,
    "x-brewpos-outbox-count",
    0,
    Number.MAX_SAFE_INTEGER,
  );
  const createdAt = request.headers.get("x-brewpos-created-at")?.trim() ?? "";

  if (
    formatVersion === null ||
    !ALLOWED_ENCRYPTION_ALGORITHMS.has(encryption) ||
    !ALLOWED_KDF_ALGORITHMS.has(kdf) ||
    !HEX_SHA256_RE.test(ciphertextSha256) ||
    !HEX_SHA256_RE.test(plaintextSha256) ||
    plaintextBytes === null ||
    ledgerCount === null ||
    ledgerAmountVnd === null ||
    outboxCount === null ||
    createdAt.length < 10 ||
    createdAt.length > 64
  ) {
    return errorReply(
      "INVALID_BACKUP_HEADERS",
      "Missing or invalid encrypted backup headers",
      400,
    );
  }

  if (plaintextSha256 === ciphertextSha256) {
    return errorReply(
      "PLAINTEXT_BACKUP_REJECTED",
      "Ciphertext hash must differ from plaintext SQLite hash",
      400,
    );
  }

  const maxBytes = resolveMaxBackupBytes(env.BACKUP_MAX_BYTES);
  const rawContentLength = request.headers.get("content-length")?.trim();
  if (rawContentLength && /^\d+$/.test(rawContentLength)) {
    const declaredLength = Number(rawContentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength > maxBytes) {
      return errorReply(
        "PAYLOAD_TOO_LARGE",
        `Encrypted backup exceeds max size (${maxBytes} bytes)`,
        413,
      );
    }
  }

  const readResult = await readRequestBytesWithinLimit(request, maxBytes);
  if (readResult === "TOO_LARGE") {
    return errorReply(
      "PAYLOAD_TOO_LARGE",
      `Encrypted backup exceeds max size (${maxBytes} bytes)`,
      413,
    );
  }
  if (readResult === "MISSING_BODY") {
    return errorReply("INVALID_BODY", "Backup payload body is required", 400);
  }
  const bytes = readResult;
  const formatCheck = validateBrewposEncV1Payload(
    bytes,
    plaintextBytes,
    plaintextSha256,
  );
  if (!formatCheck.ok) {
    return errorReply(formatCheck.code, formatCheck.message, 400);
  }

  const actualSha256 = await sha256Hex(bytes);
  if (actualSha256 !== ciphertextSha256) {
    return errorReply(
      "CHECKSUM_MISMATCH",
      "Ciphertext SHA-256 mismatch",
      400,
    );
  }

  const existing = await db
    .prepare("SELECT * FROM cloud_backups WHERE backup_id = ?1")
    .bind(backupId)
    .first<CloudBackupRecord>();
  if (existing) {
    if (existing.device_id !== deviceId) {
      return errorReply(
        "BACKUP_ID_CONFLICT",
        "Backup ID belongs to another device",
        409,
      );
    }
    if (
      existing.ciphertext_sha256 === ciphertextSha256 &&
      existing.ciphertext_bytes === bytes.byteLength &&
      existing.plaintext_sha256 === plaintextSha256
    ) {
      const head = await env.BREWPOS_BACKUPS.head(existing.r2_key);
      if (!head) {
        await env.BREWPOS_BACKUPS.put(existing.r2_key, bytes, {
          httpMetadata: { contentType: "application/octet-stream" },
          customMetadata: {
            backup_id: existing.backup_id,
            device_id: existing.device_id,
            ciphertext_sha256: existing.ciphertext_sha256,
            plaintext_sha256: existing.plaintext_sha256,
            encryption_algorithm: existing.encryption_algorithm,
            kdf_algorithm: existing.kdf_algorithm,
            format_version: String(existing.format_version),
          },
        });
      }
      return jsonReply({ status: "duplicate", backup: existing }, 200);
    }
    return errorReply(
      "BACKUP_HASH_CONFLICT",
      "Backup ID already exists with different checksum",
      409,
    );
  }

  const r2Key = `backups/${deviceId}/${backupId}.sqlite.enc`;
  await env.BREWPOS_BACKUPS.put(r2Key, bytes, {
    httpMetadata: { contentType: "application/octet-stream" },
    customMetadata: {
      backup_id: backupId,
      device_id: deviceId,
      ciphertext_sha256: ciphertextSha256,
      plaintext_sha256: plaintextSha256,
      encryption_algorithm: encryption,
      kdf_algorithm: kdf,
      format_version: String(formatVersion),
    },
  });

  try {
    await db
      .prepare(
        `INSERT INTO cloud_backups (
          backup_id, device_id, r2_key, encryption_algorithm, kdf_algorithm,
          format_version, ciphertext_sha256, ciphertext_bytes,
          plaintext_sha256, plaintext_bytes, ledger_count, ledger_amount_vnd,
          outbox_count, backup_created_at
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)`,
      )
      .bind(
        backupId,
        deviceId,
        r2Key,
        encryption,
        kdf,
        formatVersion,
        ciphertextSha256,
        bytes.byteLength,
        plaintextSha256,
        plaintextBytes,
        ledgerCount,
        ledgerAmountVnd,
        outboxCount,
        createdAt,
      )
      .run();
  } catch (err) {
    const raced = await db
      .prepare("SELECT * FROM cloud_backups WHERE backup_id = ?1")
      .bind(backupId)
      .first<CloudBackupRecord>();
    if (raced) {
      if (raced.device_id !== deviceId) {
        return errorReply(
          "BACKUP_ID_CONFLICT",
          "Backup ID belongs to another device",
          409,
        );
      }
      if (
        raced.ciphertext_sha256 === ciphertextSha256 &&
        raced.ciphertext_bytes === bytes.byteLength &&
        raced.plaintext_sha256 === plaintextSha256
      ) {
        return jsonReply({ status: "duplicate", backup: raced }, 200);
      }
      return errorReply(
        "BACKUP_HASH_CONFLICT",
        "Backup ID already exists with different checksum",
        409,
      );
    }
    throw err;
  }

  const inserted = await db
    .prepare("SELECT * FROM cloud_backups WHERE backup_id = ?1")
    .bind(backupId)
    .first<CloudBackupRecord>();
  const retentionDays = resolveRetentionDays(env.BACKUP_RETENTION_DAYS);
  let retention: BackupRetentionResult = {
    retention_days: retentionDays,
    pruned_count: 0,
    failed_count: 0,
  };
  if (inserted) {
    try {
      retention = await pruneExpiredDeviceBackups(
        db,
        env.BREWPOS_BACKUPS,
        deviceId,
        backupId,
        { retentionDays },
      );
    } catch {
      retention = {
        retention_days: retentionDays,
        pruned_count: 0,
        failed_count: 1,
      };
    }
  }
  return jsonReply({ status: "uploaded", backup: inserted, retention }, 201);
}

export async function pruneExpiredDeviceBackups(
  db: D1Database,
  bucket: R2Bucket,
  deviceId: string,
  preserveBackupId: string,
  options?: { retentionDays?: number; nowEpoch?: number },
): Promise<BackupRetentionResult> {
  const retentionDays = resolveRetentionDays(options?.retentionDays);
  const nowEpoch = options?.nowEpoch ?? Math.floor(Date.now() / 1000);
  const cutoffEpoch = nowEpoch - retentionDays * SECONDS_PER_DAY;

  const preserved = await db
    .prepare(
      "SELECT backup_id, r2_key FROM cloud_backups WHERE backup_id = ?1 AND device_id = ?2",
    )
    .bind(preserveBackupId, deviceId)
    .first<{ backup_id: string; r2_key: string }>();
  if (!preserved) {
    return { retention_days: retentionDays, pruned_count: 0, failed_count: 0 };
  }

  try {
    const head = await bucket.head(preserved.r2_key);
    if (!head) {
      return { retention_days: retentionDays, pruned_count: 0, failed_count: 1 };
    }
  } catch {
    return { retention_days: retentionDays, pruned_count: 0, failed_count: 1 };
  }

  const deviceRows = await db
    .prepare(
      `SELECT backup_id, device_id, r2_key, uploaded_at_epoch
         FROM cloud_backups
        WHERE device_id = ?1
        ORDER BY uploaded_at_epoch DESC, backup_id DESC`,
    )
    .bind(deviceId)
    .all<{
      backup_id: string;
      device_id: string;
      r2_key: string;
      uploaded_at_epoch: number;
    }>();

  let prunedCount = 0;
  let failedCount = 0;
  for (let index = 0; index < deviceRows.results.length; index += 1) {
    const candidate = deviceRows.results[index];
    if (index === 0) continue;
    if (candidate.backup_id === preserveBackupId) continue;
    if (candidate.device_id !== deviceId) continue;
    if (candidate.uploaded_at_epoch >= cutoffEpoch) continue;

    try {
      await bucket.delete(candidate.r2_key);
    } catch {
      failedCount += 1;
      continue;
    }

    try {
      await db
        .prepare(
          "DELETE FROM cloud_backups WHERE backup_id = ?1 AND device_id = ?2",
        )
        .bind(candidate.backup_id, deviceId)
        .run();
      prunedCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  return {
    retention_days: retentionDays,
    pruned_count: prunedCount,
    failed_count: failedCount,
  };
}

export async function listAdminBackups(
  request: Request,
  db: D1Database,
  env: BackupEnv,
): Promise<Response> {
  const url = new URL(request.url);
  let deviceIdFilter: string | null = null;
  let limit = 50;
  let queryError: string | null = null;
  url.searchParams.forEach((value, key) => {
    if (queryError) return;
    if (key === "device_id") {
      if (!DEVICE_ID_RE.test(value)) {
        queryError = "Invalid device_id filter";
        return;
      }
      deviceIdFilter = value;
    } else if (key === "limit") {
      if (!/^\d+$/.test(value)) {
        queryError = "Invalid limit filter";
        return;
      }
      const parsed = Number(value);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
        queryError = "Limit must be between 1 and 100";
        return;
      }
      limit = parsed;
    } else {
      queryError = `Unexpected parameter: ${key}`;
    }
  });
  if (queryError) {
    return errorReply("INVALID_QUERY", queryError, 400);
  }

  const retentionDays = resolveRetentionDays(env.BACKUP_RETENTION_DAYS);
  if (!env.BREWPOS_BACKUPS) {
    return jsonReply({
      r2_status: "NOT_CONFIGURED",
      configured: false,
      retention_days: retentionDays,
      latest_uploaded_at_epoch: null,
      backup_count: 0,
      backups: [],
    });
  }

  const summary = await getR2BackupStatus(db, env.BREWPOS_BACKUPS);
  const rows = deviceIdFilter
    ? await db
        .prepare(
          "SELECT * FROM cloud_backups WHERE device_id = ?1 ORDER BY uploaded_at_epoch DESC, backup_id DESC LIMIT ?2",
        )
        .bind(deviceIdFilter, limit)
        .all<CloudBackupRecord>()
    : await db
        .prepare(
          "SELECT * FROM cloud_backups ORDER BY uploaded_at_epoch DESC, backup_id DESC LIMIT ?1",
        )
        .bind(limit)
        .all<CloudBackupRecord>();

  return jsonReply({
    r2_status: summary.r2_status,
    configured: true,
    retention_days: retentionDays,
    latest_uploaded_at_epoch: summary.latest_uploaded_at_epoch,
    backup_count: summary.backup_count,
    backups: rows.results,
  });
}

export async function getAdminBackupMetadata(
  db: D1Database,
  env: BackupEnv,
  backupId: string,
): Promise<Response> {
  if (!env.BREWPOS_BACKUPS) {
    return errorReply(
      "R2_NOT_CONFIGURED",
      "Cloud R2 backup bucket is not configured",
      503,
    );
  }
  if (!BACKUP_ID_RE.test(backupId)) {
    return errorReply("INVALID_BACKUP_ID", "Invalid backup ID format", 400);
  }
  const row = await db
    .prepare("SELECT * FROM cloud_backups WHERE backup_id = ?1")
    .bind(backupId)
    .first<CloudBackupRecord>();
  if (!row) {
    return errorReply("BACKUP_NOT_FOUND", "Backup not found", 404);
  }
  return jsonReply({ backup: row });
}

export async function downloadAdminBackup(
  db: D1Database,
  env: BackupEnv,
  backupId: string,
): Promise<Response> {
  if (!env.BREWPOS_BACKUPS) {
    return errorReply(
      "R2_NOT_CONFIGURED",
      "Cloud R2 backup bucket is not configured",
      503,
    );
  }
  if (!BACKUP_ID_RE.test(backupId)) {
    return errorReply("INVALID_BACKUP_ID", "Invalid backup ID format", 400);
  }
  const row = await db
    .prepare("SELECT * FROM cloud_backups WHERE backup_id = ?1")
    .bind(backupId)
    .first<CloudBackupRecord>();
  if (!row) {
    return errorReply("BACKUP_NOT_FOUND", "Backup not found", 404);
  }
  const object = await env.BREWPOS_BACKUPS.get(row.r2_key);
  if (!object) {
    return errorReply(
      "BACKUP_OBJECT_MISSING",
      "Encrypted backup object missing from R2",
      404,
    );
  }
  return new Response(object.body, {
    status: 200,
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="brewpos-${row.backup_id}.sqlite.enc"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-brewpos-backup-id": row.backup_id,
      "x-brewpos-device-id": row.device_id,
      "x-brewpos-ciphertext-sha256": row.ciphertext_sha256,
      "x-brewpos-plaintext-sha256": row.plaintext_sha256,
      "x-brewpos-plaintext-bytes": String(row.plaintext_bytes),
      "x-brewpos-encryption": row.encryption_algorithm,
      "x-brewpos-kdf": row.kdf_algorithm,
      "x-brewpos-format-version": String(row.format_version),
      "x-brewpos-ledger-count": String(row.ledger_count),
      "x-brewpos-ledger-amount-vnd": String(row.ledger_amount_vnd),
      "x-brewpos-outbox-count": String(row.outbox_count),
      "x-brewpos-created-at": row.backup_created_at,
    },
  });
}
