export type BankConnectProvider = "payos" | "sepay";

export interface BankConnectEnv {
  PAYOS_PARTNER_CLIENT_ID?: string;
  PAYOS_PARTNER_CLIENT_SECRET?: string;
  PAYOS_OAUTH_AUTHORIZE_URL?: string;
  PAYOS_OAUTH_TOKEN_URL?: string;
  SEPAY_PARTNER_CLIENT_ID?: string;
  SEPAY_PARTNER_CLIENT_SECRET?: string;
  SEPAY_OAUTH_AUTHORIZE_URL?: string;
  SEPAY_OAUTH_TOKEN_URL?: string;
  BANK_CONNECT_STATE_SECRET?: string;
}

interface ProviderConfig {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
}

interface SignedStatePayload {
  p: BankConnectProvider;
  u: string;
  n: string;
  exp: number;
}

const STATE_TTL_SECONDS = 600;

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const htmlHeaders = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const normalized = input.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacSign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return toBase64Url(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function createSignedState(
  secret: string,
  payload: SignedStatePayload,
): Promise<string> {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(secret, body);
  return `${body}.${sig}`;
}

export async function verifySignedState(
  secret: string,
  state: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<SignedStatePayload | null> {
  const parts = state.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expectedSig = await hmacSign(secret, parts[0]);
  if (!constantTimeEqual(parts[1], expectedSig)) return null;
  const rawBytes = fromBase64Url(parts[0]);
  if (!rawBytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as Partial<SignedStatePayload>;
    if (
      (parsed.p !== "payos" && parsed.p !== "sepay") ||
      typeof parsed.u !== "string" ||
      !parsed.u ||
      typeof parsed.n !== "string" ||
      !parsed.n ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    return { p: parsed.p, u: parsed.u, n: parsed.n, exp: parsed.exp };
  } catch {
    return null;
  }
}

function getProviderConfig(env: BankConnectEnv, provider: BankConnectProvider): ProviderConfig | null {
  if (!env.BANK_CONNECT_STATE_SECRET?.trim()) return null;
  if (provider === "payos") {
    const clientId = env.PAYOS_PARTNER_CLIENT_ID?.trim() ?? "";
    const clientSecret = env.PAYOS_PARTNER_CLIENT_SECRET?.trim() ?? "";
    const authorizeUrl = env.PAYOS_OAUTH_AUTHORIZE_URL?.trim() ?? "";
    const tokenUrl = env.PAYOS_OAUTH_TOKEN_URL?.trim() ?? "";
    if (!clientId || !clientSecret || !authorizeUrl || !tokenUrl) return null;
    return {
      clientId,
      clientSecret,
      authorizeUrl,
      tokenUrl,
      scope: "payment-requests:write payment-requests:read",
    };
  }
  const clientId = env.SEPAY_PARTNER_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.SEPAY_PARTNER_CLIENT_SECRET?.trim() ?? "";
  const authorizeUrl = env.SEPAY_OAUTH_AUTHORIZE_URL?.trim() ?? "";
  const tokenUrl = env.SEPAY_OAUTH_TOKEN_URL?.trim() ?? "";
  if (!clientId || !clientSecret || !authorizeUrl || !tokenUrl) return null;
  return {
    clientId,
    clientSecret,
    authorizeUrl,
    tokenUrl,
    scope: "bank-account:read transaction:read",
  };
}

function buildCallbackUrl(requestUrl: URL): string {
  return `${requestUrl.origin}/api/v1/bank-connect/callback`;
}

export function getBankConnectStatus(requestUrl: URL, env: BankConnectEnv): Response {
  const payosReady = getProviderConfig(env, "payos") !== null;
  const sepayReady = getProviderConfig(env, "sepay") !== null;
  return json({
    payos: { partner_ready: payosReady },
    sepay: { partner_ready: sepayReady },
    callback_url: buildCallbackUrl(requestUrl),
  });
}

export async function startBankConnect(
  request: Request,
  env: BankConnectEnv,
  principalId: string,
): Promise<Response> {
  let body: { provider?: unknown };
  try {
    body = (await request.json()) as { provider?: unknown };
  } catch {
    return json({ error: { code: "INVALID_JSON", message: "Invalid JSON body" } }, 400);
  }
  if (body.provider !== "payos" && body.provider !== "sepay") {
    return json(
      { error: { code: "INVALID_PROVIDER", message: "Provider must be 'payos' or 'sepay'" } },
      400,
    );
  }
  const provider: BankConnectProvider = body.provider;
  const config = getProviderConfig(env, provider);
  if (!config || !env.BANK_CONNECT_STATE_SECRET) {
    return json(
      {
        error: {
          code: "PARTNER_NOT_CONFIGURED",
          message: `Cổng đối tác OAuth2 cho ${provider === "payos" ? "payOS" : "SePay"} chưa được cấu hình trên máy chủ Cloud.`,
        },
      },
      503,
    );
  }

  let authorizeUrl: URL;
  try {
    authorizeUrl = new URL(config.authorizeUrl);
    if (authorizeUrl.protocol !== "https:") {
      throw new Error("HTTPS required");
    }
  } catch {
    return json(
      { error: { code: "INVALID_PARTNER_CONFIG", message: "Partner OAuth URL must use HTTPS" } },
      500,
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const nonceBytes = crypto.getRandomValues(new Uint8Array(16));
  const state = await createSignedState(env.BANK_CONNECT_STATE_SECRET, {
    p: provider,
    u: principalId,
    n: toBase64Url(nonceBytes),
    exp: now + STATE_TTL_SECONDS,
  });

  const redirectUri = buildCallbackUrl(new URL(request.url));
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", config.clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("scope", config.scope);
  authorizeUrl.searchParams.set("state", state);

  return json({
    provider,
    state,
    authorize_url: authorizeUrl.toString(),
    expires_in_seconds: STATE_TTL_SECONDS,
  });
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderCallbackPage(opts: {
  title: string;
  subtitle: string;
  activationCode?: string;
  isError?: boolean;
}): Response {
  const safeTitle = escapeHtml(opts.title);
  const safeSubtitle = escapeHtml(opts.subtitle);
  const codeBlock = opts.activationCode
    ? `<div class="code-box"><code id="act-code">${escapeHtml(opts.activationCode)}</code></div>
       <button type="button" class="btn" onclick="navigator.clipboard.writeText(document.getElementById('act-code').textContent).then(()=>{this.textContent='Đã sao chép — Quay lại BrewPOS để dán!';})">Sao chép mã kích hoạt về BrewPOS</button>`
    : "";
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} · BrewPOS</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #faf7f2; color: #18181b; margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .card { width: 100%; max-width: 520px; background: #fff; border: 1px solid #e4e4e7; border-radius: 12px; padding: 24px; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
    h1 { margin: 0 0 8px; font-size: 20px; color: ${opts.isError ? "#b91c1c" : "#166534"}; }
    p { margin: 0 0 16px; line-height: 1.5; color: #52525b; font-size: 14px; }
    .code-box { background: #f4f4f5; border: 1px solid #d4d4d8; border-radius: 8px; padding: 12px; word-break: break-all; font-family: ui-monospace, monospace; font-size: 12px; margin-bottom: 16px; }
    .btn { width: 100%; min-height: 44px; border: 0; border-radius: 8px; background: #1d4ed8; color: #fff; font-weight: 600; font-size: 14px; cursor: pointer; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${safeTitle}</h1>
    <p>${safeSubtitle}</p>
    ${codeBlock}
  </main>
</body>
</html>`;
  return new Response(html, { status: opts.isError ? 400 : 200, headers: htmlHeaders });
}

export async function handleBankConnectCallback(
  request: Request,
  env: BankConnectEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const wantsJson = (request.headers.get("accept") ?? "").includes("application/json");
  const oauthError = url.searchParams.get("error");
  const code = url.searchParams.get("code")?.trim() ?? "";
  const stateRaw = url.searchParams.get("state")?.trim() ?? "";

  if (!env.BANK_CONNECT_STATE_SECRET) {
    return wantsJson
      ? json({ error: { code: "PARTNER_NOT_CONFIGURED", message: "Bank Connect not configured" } }, 503)
      : renderCallbackPage({
          title: "Chưa kích hoạt cổng đối tác",
          subtitle: "Máy chủ BrewPOS Cloud chưa được cấu hình khóa đối tác OAuth2.",
          isError: true,
        });
  }

  if (oauthError) {
    return wantsJson
      ? json({ error: { code: "OAUTH_DENIED", message: "User denied bank connection" } }, 400)
      : renderCallbackPage({
          title: "Đã hủy kết nối ngân hàng",
          subtitle: "Bạn đã từ chối cấp quyền hoặc phiên kết nối bị hủy. Bạn có thể đóng tab này và thử lại từ BrewPOS.",
          isError: true,
        });
  }

  const verifiedState = await verifySignedState(env.BANK_CONNECT_STATE_SECRET, stateRaw);
  if (!verifiedState || !code) {
    return wantsJson
      ? json({ error: { code: "INVALID_STATE", message: "Invalid or expired OAuth state" } }, 400)
      : renderCallbackPage({
          title: "Phiên kết nối không hợp lệ hoặc đã hết hạn",
          subtitle: "Vui lòng quay lại ứng dụng BrewPOS và bấm Kết nối ngân hàng lại từ đầu.",
          isError: true,
        });
  }

  const config = getProviderConfig(env, verifiedState.p);
  if (!config) {
    return wantsJson
      ? json({ error: { code: "PARTNER_NOT_CONFIGURED", message: "Partner config missing" } }, 503)
      : renderCallbackPage({
          title: "Thiếu cấu hình đối tác",
          subtitle: "Cổng đối tác OAuth2 chưa sẵn sàng trên máy chủ Cloud.",
          isError: true,
        });
  }

  const redirectUri = buildCallbackUrl(url);
  let tokenResponse: Response;
  try {
    tokenResponse = await fetch(config.tokenUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
    });
  } catch {
    return wantsJson
      ? json({ error: { code: "TOKEN_EXCHANGE_FAILED", message: "Cannot reach OAuth token server" } }, 502)
      : renderCallbackPage({
          title: "Không thể hoàn tất xác thực",
          subtitle: "Không kết nối được tới máy chủ xác thực của đối tác ngân hàng. Vui lòng thử lại.",
          isError: true,
        });
  }

  if (!tokenResponse.ok) {
    return wantsJson
      ? json({ error: { code: "TOKEN_EXCHANGE_REJECTED", message: "OAuth provider rejected code" } }, 502)
      : renderCallbackPage({
          title: "Đối tác từ chối mã xác thực",
          subtitle: "Mã ủy quyền đã hết hạn hoặc đã dùng. Hãy quay lại BrewPOS để bắt đầu lại.",
          isError: true,
        });
  }

  let tokenJson: Record<string, unknown>;
  try {
    tokenJson = (await tokenResponse.json()) as Record<string, unknown>;
  } catch {
    return wantsJson
      ? json({ error: { code: "INVALID_TOKEN_RESPONSE", message: "Invalid provider JSON" } }, 502)
      : renderCallbackPage({
          title: "Phản hồi đối tác không hợp lệ",
          subtitle: "Không đọc được thông tin kết nối từ đối tác ngân hàng.",
          isError: true,
        });
  }

  let activationCode = "";
  if (verifiedState.p === "payos") {
    const clientId = String(tokenJson.clientId ?? tokenJson.client_id ?? "").trim();
    const apiKey = String(tokenJson.apiKey ?? tokenJson.api_key ?? "").trim();
    const checksumKey = String(tokenJson.checksumKey ?? tokenJson.checksum_key ?? "").trim();
    if (!clientId || !apiKey || !checksumKey) {
      return wantsJson
        ? json({ error: { code: "INCOMPLETE_CREDENTIALS", message: "Missing payOS channel keys" } }, 502)
        : renderCallbackPage({
            title: "Thiếu khóa kênh thanh toán payOS",
            subtitle: "Tài khoản payOS chưa tạo Kênh thanh toán ngân hàng. Hãy tạo kênh trên my.payos.vn rồi thử lại.",
            isError: true,
          });
    }
    const payload = JSON.stringify({ p: "payos", c: clientId, a: apiKey, k: checksumKey });
    activationCode = `BREWPOS-PAYOS-V1.${toBase64Url(new TextEncoder().encode(payload))}`;
  } else {
    const accessToken = String(tokenJson.access_token ?? tokenJson.api_token ?? "").trim();
    const accountNumber = String(tokenJson.account_number ?? "").replace(/\D+/g, "");
    if (!accessToken) {
      return wantsJson
        ? json({ error: { code: "INCOMPLETE_CREDENTIALS", message: "Missing SePay access token" } }, 502)
        : renderCallbackPage({
            title: "Thiếu mã truy cập SePay",
            subtitle: "SePay không trả về mã ủy quyền hợp lệ.",
            isError: true,
          });
    }
    const payload = JSON.stringify({
      p: "sepay",
      t: accessToken,
      ...(accountNumber ? { acc: accountNumber } : {}),
    });
    activationCode = `BREWPOS-SEPAY-V1.${toBase64Url(new TextEncoder().encode(payload))}`;
  }

  if (wantsJson) {
    return json({ status: "ok", provider: verifiedState.p, activation_code: activationCode });
  }

  return renderCallbackPage({
    title: "Kết nối ngân hàng thành công!",
    subtitle:
      "Bấm nút bên dưới để sao chép mã kích hoạt 1 lần, sau đó dán vào ô Kích hoạt nhanh trong BrewPOS để hoàn tất.",
    activationCode,
  });
}
