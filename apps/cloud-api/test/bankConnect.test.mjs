import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  createSignedState,
  getBankConnectStatus,
  handleBankConnectCallback,
  startBankConnect,
  verifySignedState,
} from "../src/bankConnect.ts";

test("Bank Connect Mức 1: fails closed with PARTNER_NOT_CONFIGURED when secrets are absent", async () => {
  const statusRes = getBankConnectStatus(new URL("https://api.brewpos.test/api/v1/admin/bank-connect/status"), {});
  assert.equal(statusRes.status, 200);
  const statusBody = await statusRes.json();
  assert.equal(statusBody.payos.partner_ready, false);
  assert.equal(statusBody.sepay.partner_ready, false);
  assert.equal(statusBody.callback_url, "https://api.brewpos.test/api/v1/bank-connect/callback");

  const startRes = await startBankConnect(
    new Request("https://api.brewpos.test/api/v1/admin/bank-connect/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "payos" }),
    }),
    {},
    "admin123",
  );
  assert.equal(startRes.status, 503);
  const startBody = await startRes.json();
  assert.equal(startBody.error.code, "PARTNER_NOT_CONFIGURED");
});

test("Bank Connect Mức 1: HMAC-SHA256 state rejects tampering and expiry", async () => {
  const secret = "test-bank-connect-state-secret-32-chars-minimum";
  const now = Math.floor(Date.now() / 1000);
  const validState = await createSignedState(secret, {
    p: "payos",
    u: "admin123",
    n: "nonce-1",
    exp: now + 300,
  });

  const verified = await verifySignedState(secret, validState, now);
  assert.ok(verified);
  assert.equal(verified.p, "payos");
  assert.equal(verified.u, "admin123");

  // Tampering signature must fail
  const tampered = `${validState.slice(0, -1)}${validState.endsWith("A") ? "B" : "A"}`;
  assert.equal(await verifySignedState(secret, tampered, now), null);

  // Expired state must fail
  assert.equal(await verifySignedState(secret, validState, now + 301), null);
});

test("Bank Connect Mức 1: full OAuth2 start + callback exchanges code for BREWPOS-PAYOS-V1 activation code", async () => {
  const mockTokenServer = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
    });
    req.on("end", () => {
      const params = new URLSearchParams(body);
      assert.equal(params.get("grant_type"), "authorization_code");
      assert.equal(params.get("code"), "auth-code-999");
      assert.equal(params.get("client_id"), "partner-client-01");
      assert.equal(params.get("client_secret"), "partner-secret-01");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          clientId: "12345678-aaaa-bbbb-cccc-1234567890ab",
          apiKey: "abcdef12-3456-7890-abcd-ef1234567890",
          checksumKey: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        }),
      );
    });
  });

  await new Promise((resolve) => mockTokenServer.listen(0, "127.0.0.1", resolve));
  const address = mockTokenServer.address();
  const tokenUrl = `http://127.0.0.1:${address.port}/oauth/token`;

  const env = {
    BANK_CONNECT_STATE_SECRET: "test-bank-connect-state-secret-32-chars-minimum",
    PAYOS_PARTNER_CLIENT_ID: "partner-client-01",
    PAYOS_PARTNER_CLIENT_SECRET: "partner-secret-01",
    PAYOS_OAUTH_AUTHORIZE_URL: "https://my.payos.vn/oauth/authorize",
    PAYOS_OAUTH_TOKEN_URL: tokenUrl,
  };

  try {
    const startRes = await startBankConnect(
      new Request("https://api.brewpos.test/api/v1/admin/bank-connect/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "payos" }),
      }),
      env,
      "admin123",
    );
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.equal(started.provider, "payos");
    assert.ok(started.authorize_url.startsWith("https://my.payos.vn/oauth/authorize?"));
    assert.ok(started.state);

    const callbackUrl = new URL("https://api.brewpos.test/api/v1/bank-connect/callback");
    callbackUrl.searchParams.set("code", "auth-code-999");
    callbackUrl.searchParams.set("state", started.state);

    const cbRes = await handleBankConnectCallback(
      new Request(callbackUrl.toString(), {
        method: "GET",
        headers: { accept: "application/json" },
      }),
      env,
    );
    assert.equal(cbRes.status, 200);
    const cbJson = await cbRes.json();
    assert.equal(cbJson.status, "ok");
    assert.equal(cbJson.provider, "payos");
    assert.ok(cbJson.activation_code.startsWith("BREWPOS-PAYOS-V1."));

    // HTML response also escapes & returns no-store header
    const cbHtmlRes = await handleBankConnectCallback(
      new Request(callbackUrl.toString(), { method: "GET" }),
      env,
    );
    assert.equal(cbHtmlRes.status, 200);
    assert.equal(cbHtmlRes.headers.get("cache-control"), "no-store");
    const html = await cbHtmlRes.text();
    assert.ok(html.includes("BREWPOS-PAYOS-V1."));
  } finally {
    await new Promise((resolve) => mockTokenServer.close(resolve));
  }
});
