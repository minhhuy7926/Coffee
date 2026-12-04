const PAYOS_CODE_PREFIX = 'BREWPOS-PAYOS-V1.';
const SEPAY_CODE_PREFIX = 'BREWPOS-SEPAY-V1.';

export interface ParsedPayosActivation {
  readonly ok: true;
  readonly provider: 'PAYOS';
  readonly clientId: string;
  readonly apiKey: string;
  readonly checksumKey: string;
  readonly hints: {
    readonly clientIdHint: string;
    readonly apiKeyHint: string;
    readonly checksumKeyHint: string;
  };
}

export interface ParsedSepayActivation {
  readonly ok: true;
  readonly provider: 'SEPAY';
  readonly apiToken: string;
  readonly accountNumber: string | null;
  readonly hints: {
    readonly tokenHint: string;
  };
}

export interface ParsedActivationError {
  readonly ok: false;
  readonly error: string;
}

export type ParsedQuickActivation =
  | ParsedPayosActivation
  | ParsedSepayActivation
  | ParsedActivationError;

export function maskSecret(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): string | null {
  try {
    const clean = encoded.trim().replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (clean.length % 4)) % 4;
    const padded = clean + '='.repeat(padLen);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function hasInvalidChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 32 || code === 127) {
      return true;
    }
  }
  return false;
}

function validatePayosFields(
  clientId: string,
  apiKey: string,
  checksumKey: string,
): ParsedPayosActivation | ParsedActivationError {
  const c = clientId.trim();
  const a = apiKey.trim();
  const k = checksumKey.trim();

  if (!c || !a || !k) {
    return {
      ok: false,
      error: 'Thiếu thông tin: cần đủ cả 3 khóa payOS (Client ID, API Key và Checksum Key).',
    };
  }
  if (c.length < 8 || c.length > 128 || hasInvalidChars(c)) {
    return { ok: false, error: 'Client ID payOS không hợp lệ (8–128 ký tự, không khoảng trắng).' };
  }
  if (a.length < 16 || a.length > 256 || hasInvalidChars(a)) {
    return { ok: false, error: 'API Key payOS không hợp lệ (16–256 ký tự, không khoảng trắng).' };
  }
  if (k.length < 32 || k.length > 256 || hasInvalidChars(k)) {
    return {
      ok: false,
      error: 'Checksum Key payOS không hợp lệ (32–256 ký tự, không khoảng trắng).',
    };
  }

  return {
    ok: true,
    provider: 'PAYOS',
    clientId: c,
    apiKey: a,
    checksumKey: k,
    hints: {
      clientIdHint: maskSecret(c),
      apiKeyHint: maskSecret(a),
      checksumKeyHint: maskSecret(k),
    },
  };
}

function validateSepayFields(
  apiToken: string,
  accountNumber: string | null,
): ParsedSepayActivation | ParsedActivationError {
  const t = apiToken.trim();
  if (t.length < 16 || t.length > 512 || hasInvalidChars(t)) {
    return {
      ok: false,
      error: 'API Token SePay không hợp lệ (16–512 ký tự, không khoảng trắng).',
    };
  }
  const cleanAccount = accountNumber ? accountNumber.replace(/\D+/g, '') : '';
  return {
    ok: true,
    provider: 'SEPAY',
    apiToken: t,
    accountNumber: cleanAccount.length >= 6 ? cleanAccount : null,
    hints: {
      tokenHint: maskSecret(t),
    },
  };
}

function readStringKey(obj: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function parseJsonObject(raw: string): ParsedQuickActivation | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const providerHint = typeof obj.p === 'string'
    ? obj.p.toUpperCase()
    : typeof obj.provider === 'string'
      ? obj.provider.toUpperCase()
      : '';

  const clientId = readStringKey(obj, ['c', 'clientId', 'client_id', 'PAYOS_CLIENT_ID', 'x-client-id']);
  const apiKey = readStringKey(obj, ['a', 'apiKey', 'api_key', 'PAYOS_API_KEY', 'x-api-key']);
  const checksumKey = readStringKey(obj, ['k', 'checksumKey', 'checksum_key', 'PAYOS_CHECKSUM_KEY']);

  if (providerHint === 'PAYOS' || clientId || apiKey || checksumKey) {
    return validatePayosFields(clientId, apiKey, checksumKey);
  }

  const sepayToken = readStringKey(obj, ['t', 'apiToken', 'api_token', 'sepayApiToken', 'SEPAY_API_TOKEN', 'token']);
  const accountNumber = readStringKey(obj, ['acc', 'accountNumber', 'account_number', 'bankAccountNumber']) || null;
  if (providerHint === 'SEPAY' || sepayToken) {
    return validateSepayFields(sepayToken, accountNumber);
  }

  return null;
}

export function buildPayosActivationCode(params: {
  readonly clientId: string;
  readonly apiKey: string;
  readonly checksumKey: string;
}): string {
  const checked = validatePayosFields(params.clientId, params.apiKey, params.checksumKey);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const payload = JSON.stringify({
    p: 'payos',
    c: checked.clientId,
    a: checked.apiKey,
    k: checked.checksumKey,
  });
  return `${PAYOS_CODE_PREFIX}${toBase64Url(payload)}`;
}

export function buildSepayActivationCode(params: {
  readonly apiToken: string;
  readonly accountNumber?: string;
}): string {
  const checked = validateSepayFields(params.apiToken, params.accountNumber ?? null);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const payload = JSON.stringify({
    p: 'sepay',
    t: checked.apiToken,
    ...(checked.accountNumber ? { acc: checked.accountNumber } : {}),
  });
  return `${SEPAY_CODE_PREFIX}${toBase64Url(payload)}`;
}

export function parseQuickActivationInput(raw: string): ParsedQuickActivation {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Hãy dán mã kích hoạt BrewPOS hoặc sao chép cả 3 khóa từ my.payos.vn vào ô trên.',
    };
  }

  // 1. Compact 1-line BrewPOS activation code
  const compactSingle = trimmed.replace(/\s+/g, '');
  if (compactSingle.startsWith(PAYOS_CODE_PREFIX)) {
    const decoded = fromBase64Url(compactSingle.slice(PAYOS_CODE_PREFIX.length));
    if (!decoded) {
      return { ok: false, error: 'Mã kích hoạt payOS bị lỗi hoặc thiếu ký tự. Hãy copy lại đầy đủ.' };
    }
    const result = parseJsonObject(decoded);
    return result ?? { ok: false, error: 'Nội dung mã kích hoạt payOS không hợp lệ.' };
  }

  if (compactSingle.startsWith(SEPAY_CODE_PREFIX)) {
    const decoded = fromBase64Url(compactSingle.slice(SEPAY_CODE_PREFIX.length));
    if (!decoded) {
      return { ok: false, error: 'Mã kích hoạt SePay bị lỗi hoặc thiếu ký tự. Hãy copy lại đầy đủ.' };
    }
    const result = parseJsonObject(decoded);
    return result ?? { ok: false, error: 'Nội dung mã kích hoạt SePay không hợp lệ.' };
  }

  // 2. Raw JSON block
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const result = parseJsonObject(trimmed);
    if (result) return result;
  }

  // 3. Key-value lines (copied from my.payos.vn, .env, or Zalo message)
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let foundClientId = '';
  let foundApiKey = '';
  let foundChecksumKey = '';
  let foundSepayToken = '';
  let foundAccount = '';

  const extractAfterSeparator = (line: string): string => {
    const idx = line.search(/[:=]/);
    if (idx === -1) return '';
    return line
      .slice(idx + 1)
      .trim()
      .replace(/^["'`]+|["'`,;]+$/g, '')
      .trim();
  };

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (/client[\s_-]*id/.test(lower)) {
      foundClientId = extractAfterSeparator(line) || foundClientId;
    } else if (/checksum[\s_-]*key/.test(lower)) {
      foundChecksumKey = extractAfterSeparator(line) || foundChecksumKey;
    } else if (/sepay[\s_-]*(api[\s_-]*)?token/.test(lower)) {
      foundSepayToken = extractAfterSeparator(line) || foundSepayToken;
    } else if (/api[\s_-]*key/.test(lower)) {
      foundApiKey = extractAfterSeparator(line) || foundApiKey;
    } else if (/(account|stk|so tai khoan)/.test(lower)) {
      foundAccount = extractAfterSeparator(line) || foundAccount;
    }
  }

  if (foundClientId || foundApiKey || foundChecksumKey) {
    return validatePayosFields(foundClientId, foundApiKey, foundChecksumKey);
  }
  if (foundSepayToken) {
    return validateSepayFields(foundSepayToken, foundAccount || null);
  }

  // 4. Three bare lines in standard payOS dashboard order (Client ID, API Key, Checksum Key)
  if (lines.length === 3 && lines.every((line) => !hasInvalidChars(line))) {
    return validatePayosFields(lines[0], lines[1], lines[2]);
  }

  return {
    ok: false,
    error:
      'Chưa nhận diện được định dạng khóa. Hãy dán mã BREWPOS-PAYOS-V1..., JSON, hoặc 3 dòng gồm Client ID, API Key và Checksum Key.',
  };
}
