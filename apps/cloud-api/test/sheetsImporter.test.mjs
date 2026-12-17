import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

const wrangler = join(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");

function run(args, env) {
  const result = spawnSync(process.execPath, [wrangler, ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    env,
    timeout: 30_000,
  });
  assert.equal(result.error, undefined, result.error?.message);
  return { code: result.status, output: `${result.stdout}\n${result.stderr}` };
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

async function waitForHealth(url, child) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Wrangler exited ${child.exitCode}`);
    try {
      return await fetch(url);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Wrangler did not start within 10 seconds");
}

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Lightweight node:sqlite D1Database adapter for deterministic unit testing
 * of the pure importer + D1 snapshot idempotency & stale fallback (synthetic fixtures ONLY).
 */
function createInMemoryD1(sqlMigrations) {
  const db = new DatabaseSync(":memory:");
  for (const sql of sqlMigrations) {
    db.exec(sql);
  }
  const makePrepared = (sql, params = []) => ({
    _sql: sql,
    _params: params,
    bind(...nextParams) {
      return makePrepared(sql, nextParams);
    },
    async first() {
      const stmt = db.prepare(sql);
      return stmt.get(...params) ?? null;
    },
    async all() {
      const stmt = db.prepare(sql);
      return { results: stmt.all(...params) };
    },
    async run() {
      const stmt = db.prepare(sql);
      const info = stmt.run(...params);
      return { meta: { changes: Number(info.changes ?? 0) } };
    },
  });
  return {
    db,
    prepare(sql) {
      return makePrepared(sql);
    },
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) {
          out.push(await s.run());
        }
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

test("P1 demochitieu parser handles date carry-forward, UTC->VN conversion, VND validation, consumable vs asset split, and Col J salary without double-counting", async () => {
  // Import TS module directly (Node 24 executes TypeScript strip-types natively!)
  const mod = await import("../src/sheetsImporter.ts");

  assert.equal(mod.DEMO_SPREADSHEET_ID, "12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8");

  // Date parsing checks (UTC evening -> next calendar day in Asia/Ho_Chi_Minh +07:00)
  assert.equal(mod.parseSheetDateToVn("2026-03-01T18:30:00Z"), "2026-03-02");
  assert.equal(mod.parseSheetDateToVn("15/03/2026"), "2026-03-15");
  assert.equal(mod.parseSheetDateToVn(46096), "2026-03-15"); // Google Sheets serial for 2026-03-15
  assert.equal(mod.parseSheetDateToVn("not-a-date"), null);

  // VND validation checks
  assert.deepEqual(mod.parseVndCell("450.000 ₫"), { ok: true, value: 450000 });
  assert.deepEqual(mod.parseVndCell(1250000), { ok: true, value: 1250000 });
  assert.equal(mod.parseVndCell(-5000).ok, false);
  assert.equal(mod.parseVndCell(12345.67).ok, false);

  // Synthetic fixture data ONLY (zero real shop data)
  const syntheticPayload = {
    periodLabel: "Tháng 03/2026 (Dữ liệu mẫu kiểm thử)",
    ingredientsRows: [
      // Row 5: valid date + pre-summed cols G/H which MUST be ignored
      ["01/03/2026", "Cà phê hạt rang mẫu", 5, "kg", "1.100.000", "Mua tại chợ", 99999999, 88888888],
      // Row 6: carried-forward blank date!
      ["", "Sữa đặc hộp mẫu", 10, "hộp", 250000, ""],
      // Row 7: ISO UTC timestamp crossing VN midnight -> 2026-03-03
      ["2026-03-02T19:00:00Z", "Trà xanh bột mẫu", 2, "gói", 300000, ""],
      // Row 8: invalid negative amount -> logged as row error, skipped
      ["03/03/2026", "Đường cát lỗi mẫu", 1, "kg", -20000, ""],
      // Row 9: summary row -> MUST be skipped
      ["Tổng cộng", "", "", "", 1650000, ""],
    ],
    suppliesRows: [
      // Consumables -> counted in period operating cost
      ["02/03/2026", "Ly nhựa 500ml + nắp mẫu", 500, "cái", 300000, ""],
      ["", "Ống hút giấy mẫu", 1000, "cái", 150000, ""],
      // Multi-period durable equipment/assets -> separated, NOT deducted from provisional profit
      ["04/03/2026", "Máy xay cà phê công nghiệp mẫu", 1, "cái", 4500000, ""],
      ["", "Cân điện tử pha chế mẫu", 1, "cái", 350000, ""],
    ],
    // Bảng tính lương: A..M (index 5 = F base, index 7 = H advance, index 9 = J Thực nhận, index 10/11 = K/L MUST NOT be double-counted)
    salaryRows: [
      [1, "Nhân viên mẫu A", "Pha chế", 26, 200000, 5200000, 300000, 500000, 0, 5000000, 5500000, 500000],
      [2, "Nhân viên mẫu B", "Thu ngân", 24, 180000, 4320000, 0, 0, 0, 4320000, 4320000, 0],
      ["Tổng", "", "", "", "", 9520000, "", "", "", 9320000],
    ],
    // Lương theo ngày: cross-check only — NEVER added to operating expense!
    dailySalaryRows: [
      ["01/03/2026", "03/2026", "Nhân viên mẫu A", 2500000, "Ca sáng"],
      ["15/03/2026", "03/2026", "Nhân viên mẫu A", 2500000, "Ca chiều"],
      ["01/03/2026", "03/2026", "Nhân viên mẫu B", 4200000, ""],
    ],
  };

  const parsed = mod.parseDemoSheetTabs(syntheticPayload);
  assert.equal(parsed.cost_items.length, 7);
  assert.equal(parsed.errors.length, 1);
  assert.equal(parsed.errors[0].row_number, 8);
  assert.equal(parsed.errors[0].code, "INVALID_AMOUNT_VND");

  // Verify carried-forward date and UTC->VN conversion
  const milk = parsed.cost_items.find((i) => i.item_name === "Sữa đặc hộp mẫu");
  assert.equal(milk.business_date, "2026-03-01");
  assert.equal(parsed.cost_items[0].note, "Mua tại chợ");
  const tea = parsed.cost_items.find((i) => i.item_name === "Trà xanh bột mẫu");
  assert.equal(tea.business_date, "2026-03-03");

  // Verify totals & zero double-counting of F/H/K/L or Lương theo ngày
  assert.equal(parsed.totals.ingredient_purchases_vnd, 1_650_000);
  assert.equal(parsed.totals.consumable_supplies_vnd, 450_000);
  assert.equal(parsed.totals.asset_multi_period_vnd, 4_850_000);
  assert.equal(parsed.totals.salary_net_payable_vnd, 9_320_000);
  assert.equal(parsed.daily_crosscheck_total_vnd, 9_200_000);

  // Verify cross-check diffs per staff
  const staffA = parsed.salary_rows.find((s) => s.staff_name === "Nhân viên mẫu A");
  const staffB = parsed.salary_rows.find((s) => s.staff_name === "Nhân viên mẫu B");
  assert.equal(staffA.crosscheck_diff_vnd, 0);
  assert.equal(staffB.crosscheck_diff_vnd, 120_000);

  // Verify provisional profit formula excludes multi-period assets!
  const profit = mod.computeProvisionalProfit(20_000_000, parsed.totals);
  // 20,000,000 - 1,650,000 - 450,000 - 9,320,000 = 8,580,000
  assert.equal(profit.provisional_profit_vnd, 8_580_000);
  assert.equal(profit.asset_multi_period_excluded_vnd, 4_850_000);
  assert.equal(profit.is_provisional, true);
});

test("date-only purchase rows carry dates without creating false errors", async () => {
  const { parseDemoSheetTabs } = await import("../src/sheetsImporter.ts");
  const parsed = parseDemoSheetTabs({
    ingredientsRows: [
      ["01/03/2026"],
      ["", "Sữa mẫu", 3, "hộp", 200000, ""],
      ["02/03/2026"],
      ["", "Đường mẫu", 1, "kg", 30000, ""],
      ["03/03/2026", "Trà mẫu"],
    ],
    suppliesRows: [],
    salaryRows: [],
    dailySalaryRows: [],
  });
  assert.deepEqual(parsed.cost_items.map((item) => [item.item_name, item.business_date]), [
    ["Sữa mẫu", "2026-03-01"],
    ["Đường mẫu", "2026-03-02"],
  ]);
  assert.deepEqual(parsed.errors.map((error) => error.code), ["INVALID_AMOUNT_VND"]);
});

test("P1 demochitieu D1 snapshot is idempotent on edit/delete, preserves stale snapshot on API error, and rejects wrong spreadsheet ID", async () => {
  const mod = await import("../src/sheetsImporter.ts");
  const mig1 = await readFile(join(process.cwd(), "migrations", "0001_initial.sql"), "utf8");
  const mig10 = await readFile(join(process.cwd(), "migrations", "0010_demo_sheet_and_shifts.sql"), "utf8");
  const d1 = createInMemoryD1([mig1, mig10]);

  // 1. Reject any non-demochitieu spreadsheet ID
  const wrongResp = await mod.syncDemoSheetSnapshot(d1, {
    GOOGLE_SHEETS_SPREADSHEET_ID: "WRONG_ORIGINAL_SPREADSHEET_ID",
  });
  assert.equal(wrongResp.status, 403);

  // 2. Fail closed when secrets are missing
  const unconfiguredResp = await mod.syncDemoSheetSnapshot(d1, {});
  assert.equal(unconfiguredResp.status, 503);

  // 3. Initial sync with 2 items
  const v1Payload = {
    ingredientsRows: [
      ["01/03/2026", "Cà phê mẫu", 2, "kg", 400000, ""],
      ["02/03/2026", "Sữa tươi mẫu", 10, "hộp", 300000, ""],
    ],
    suppliesRows: [["02/03/2026", "Ly giấy mẫu", 200, "cái", 100000, ""]],
    salaryRows: [[1, "Nhân viên mẫu", "Thu ngân", 20, 200000, 4000000, 0, 0, 0, 4000000]],
    dailySalaryRows: [],
  };
  const sync1 = await mod.syncDemoSheetSnapshot(d1, {}, async () => v1Payload);
  assert.equal(sync1.status, 200);
  const s1Json = await sync1.json();
  assert.equal(s1Json.row_count, 4);

  // 4. Re-sync with edited row 5 and deleted row 6 -> idempotent convergence, zero duplicates!
  const v2Payload = {
    ingredientsRows: [["01/03/2026", "Cà phê mẫu (đã sửa)", 3, "kg", 600000, ""]],
    suppliesRows: [["02/03/2026", "Ly giấy mẫu", 200, "cái", 100000, ""]],
    salaryRows: [[1, "Nhân viên mẫu", "Thu ngân", 20, 200000, 4000000, 0, 0, 0, 4000000]],
    dailySalaryRows: [],
  };
  const sync2 = await mod.syncDemoSheetSnapshot(d1, {}, async () => v2Payload);
  assert.equal(sync2.status, 200);
  const s2Json = await sync2.json();
  assert.equal(s2Json.row_count, 3);
  assert.equal(s2Json.totals.ingredient_purchases_vnd, 600000);

  // Verify financial_ledger_entries was NEVER mutated!
  const ledgerCount = await d1.prepare("SELECT COUNT(*) AS c FROM financial_ledger_entries").first();
  assert.equal(ledgerCount.c, 0);

  // 5. Google API failure preserves old snapshot AND sets stale = true!
  const syncFail = await mod.syncDemoSheetSnapshot(d1, {}, async () => {
    throw new Error("GOOGLE_SHEETS_HTTP_503");
  });
  assert.equal(syncFail.status, 502);

  const summaryResp = await mod.getAdminCostsSummary(
    new Request("http://localhost/api/v1/admin/costs/summary?month=2026-03"),
    d1,
    {},
  );
  assert.equal(summaryResp.status, 200);
  const summary = await summaryResp.json();
  assert.equal(summary.source.stale, true);
  assert.equal(summary.source.connection_status, "SYNC_ERROR_STALE");
  assert.equal(summary.totals.ingredient_purchases_vnd, 600000);
  assert.equal(summary.totals.salary_net_payable_vnd, 4000000);
});

test("P1 Cloud API enforces ADMIN-only RBAC on costs, ingredients, and shifts (STAFF gets 403) while keeping /health schema_version=9", async () => {
  const temp = await mkdtemp(join(tmpdir(), "brewpos-p1-sheets-"));
  const state = join(temp, "state");
  const env = {
    ...process.env,
    CI: "1",
    XDG_CONFIG_HOME: join(temp, "config"),
    WRANGLER_SEND_METRICS: "false",
    WRANGLER_LOG_PATH: join(temp, "wrangler.log"),
  };
  const common = ["BREWPOS_DB", "--local", "--persist-to", state];
  const execute = (sql) => run(["d1", "execute", ...common, "--command", sql, "--json"], env);

  let child;
  try {
    const mig = run(["d1", "migrations", "apply", ...common], env);
    assert.equal(mig.code, 0, mig.output);
    assert.match(mig.output, /0010_demo_sheet_and_shifts\.sql/);

    const adminToken = "A".repeat(43);
    const staffToken = "S".repeat(43);
    const deviceToken = "D".repeat(43);
    const future = Math.floor(Date.now() / 1000) + 86400;
    const seedSql = [
      "INSERT INTO principals (principal_id, role) VALUES ('admin-1', 'ADMIN'), ('staff-1', 'STAFF'), ('pos-1', 'DEVICE');",
      `INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('t-a', 'admin-1', '${sha256Hex(adminToken)}', ${future}), ('t-s', 'staff-1', '${sha256Hex(staffToken)}', ${future}), ('t-d', 'pos-1', '${sha256Hex(deviceToken)}', ${future});`,
    ].join(" ");
    assert.equal(execute(seedSql).code, 0);

    const port = await availablePort();
    child = spawn(
      process.execPath,
      [wrangler, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state],
      { cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"] },
    );
    const base = `http://127.0.0.1:${port}`;
    const health = await waitForHealth(`${base}/health`, child);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).schema_version, 9);

    // STAFF must NEVER access costs (contains salaries!), ingredients, or admin shifts -> 403
    for (const path of [
      "/api/v1/admin/costs/summary",
      "/api/v1/admin/ingredients",
      "/api/v1/admin/shifts",
    ]) {
      const resp = await fetch(`${base}${path}`, {
        headers: { authorization: `Bearer ${staffToken}` },
      });
      assert.equal(resp.status, 403, `STAFF should get 403 on ${path}`);
    }

    // ADMIN gets honest NOT_CONNECTED state when Google secrets are absent
    const costsResp = await fetch(`${base}/api/v1/admin/costs/summary`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(costsResp.status, 200);
    const costs = await costsResp.json();
    assert.equal(costs.source.connection_status, "NOT_CONNECTED");
    assert.equal(costs.source.spreadsheet_id, "12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8");

    // DEVICE syncs a shift summary -> ADMIN reads it cleanly
    const postShift = await fetch(`${base}/api/v1/devices/self/shifts`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${deviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        shift_id: "shift-demo-1",
        shift_code: "CA-0001",
        shift_type: "SANG",
        planned_start_hm: "06:30",
        planned_end_hm: "14:00",
        crosses_midnight: false,
        status: "SHIFT_OPEN",
        opened_by_staff_id: "staff-1",
        opened_by_name_snapshot: "Nhân viên mẫu",
        current_staff_id: "staff-1",
        current_staff_name_snapshot: "Nhân viên mẫu",
        opening_float_vnd: 500000,
        reference_handover_vnd: 500000,
        opening_variance_vnd: 0,
        expected_cash_vnd: 650000,
        confirmed_qr_vnd: 120000,
        needs_admin_review: false,
        opened_at: "2026-03-15T06:32:00+07:00",
      }),
    });
    assert.equal(postShift.status, 200);

    const shiftsResp = await fetch(`${base}/api/v1/admin/shifts`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(shiftsResp.status, 200);
    const shiftsJson = await shiftsResp.json();
    assert.equal(shiftsJson.open_shift.shift_code, "CA-0001");
    assert.equal(shiftsJson.shifts.length, 1);

    // Completed shifts for payroll reconciliation are month-filtered and ADMIN-only.
    const closeShift = await fetch(`${base}/api/v1/devices/self/shifts`, {
      method: "POST",
      headers: { authorization: `Bearer ${deviceToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        shift_id: "shift-demo-1", shift_code: "CA-0001", shift_type: "SANG",
        status: "SHIFT_CLOSED", opened_by_staff_id: "staff-1",
        opened_by_name_snapshot: "Nhân viên mẫu", current_staff_id: "staff-2",
        current_staff_name_snapshot: "Nhân viên mẫu 2", closed_by_staff_id: "staff-2",
        closed_by_name_snapshot: "Nhân viên mẫu 2", opening_float_vnd: 500000,
        opened_at: "2026-03-15T06:32:00+07:00", closed_at: "2026-03-15T14:00:00+07:00",
        handovers: [{ to_staff_id: "staff-2", to_staff_name_snapshot: "Nhân viên mẫu 2",
          handed_over_at: "2026-03-15T10:00:00+07:00" }],
      }),
    });
    assert.equal(closeShift.status, 200);
    const timesheetPath = "/api/v1/admin/timekeeping?month=2026-03";
    const staffTimesheet = await fetch(`${base}${timesheetPath}`, {
      headers: { authorization: `Bearer ${staffToken}` },
    });
    assert.equal(staffTimesheet.status, 403);
    const timesheet = await fetch(`${base}${timesheetPath}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(timesheet.status, 200);
    const timesheetData = await timesheet.json();
    assert.equal(timesheetData.complete, true);
    assert.equal(timesheetData.shifts.length, 1);
    assert.equal(timesheetData.shifts[0].handovers[0].to_staff_id, "staff-2");
    const otherMonth = await fetch(`${base}/api/v1/admin/timekeeping?month=2026-04`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal((await otherMonth.json()).shifts.length, 0);
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        child.once("exit", resolve);
        setTimeout(resolve, 2000);
      });
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(() => {});
  }
});

test("quick purchase writes to demochitieu only, deduplicates retries by idempotency_key, and does not persist failed writes", async () => {
  const mod = await import("../src/sheetsImporter.ts");
  const mig22 = await readFile(join(process.cwd(), "migrations", "0022_quick_purchase_and_inventory_stock.sql"), "utf8");
  const d1 = createInMemoryD1([mig22]);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const testPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const baseEnv = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test-sa@brewpos-demo.iam.gserviceaccount.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: testPem,
  };

  // Wrong spreadsheet ID must be rejected immediately with 403.
  const wrongResp = await mod.appendQuickPurchase(
    new Request("https://local.test/api/v1/admin/costs/quick-purchase", {
      method: "POST",
      body: JSON.stringify({
        tab: "INGREDIENTS",
        item_name: "Sữa tươi",
        quantity: 3,
        unit: "hộp",
        amount_vnd: 200000,
        note: "",
        idempotency_key: "qp-wrong-target-1",
      }),
    }),
    { ...baseEnv, GOOGLE_SHEETS_SPREADSHEET_ID: "WRONG_SHEET" },
    d1,
    "admin-1",
  );
  assert.equal(wrongResp.status, 403);

  // Google Sheets 502 error must NOT store idempotency record, allowing safe retry.
  let sheetAppendCalls = 0;
  let shouldFailSheet = true;
  const mockFetcher = async (url) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "mock-google-token" }), { status: 200 });
    }
    assert.ok(String(url).includes(mod.DEMO_SPREADSHEET_ID), "Must target demochitieu only");
    sheetAppendCalls += 1;
    if (shouldFailSheet) {
      return new Response(JSON.stringify({ error: { message: "upstream unavailable" } }), { status: 503 });
    }
    return new Response(JSON.stringify({ updates: { updatedRange: "'Sổ mua hàng (Nguyên liệu)'!A10:F10" } }), {
      status: 200,
    });
  };

  const makeReq = (key, amount = 200000) =>
    new Request("https://local.test/api/v1/admin/costs/quick-purchase", {
      method: "POST",
      body: JSON.stringify({
        tab: "INGREDIENTS",
        item_name: "Sữa tươi",
        quantity: 3,
        unit: "hộp",
        amount_vnd: amount,
        note: "Mua tại chợ",
        idempotency_key: key,
      }),
    });

  const failResp = await mod.appendQuickPurchase(makeReq("qp-retry-key-01"), baseEnv, d1, "admin-1", mockFetcher);
  assert.equal(failResp.status, 502);
  assert.equal(sheetAppendCalls, 1);
  const countAfterFail = await d1.prepare("SELECT COUNT(*) AS c FROM sheet_quick_purchases").first();
  assert.equal(countAfterFail.c, 0);

  // Retry after transient Sheet error -> succeeds and appends row once.
  shouldFailSheet = false;
  const okResp = await mod.appendQuickPurchase(makeReq("qp-retry-key-01"), baseEnv, d1, "admin-1", mockFetcher);
  assert.equal(okResp.status, 200);
  const okBody = await okResp.json();
  assert.equal(okBody.status, "saved");
  assert.equal(okBody.range, "'Sổ mua hàng (Nguyên liệu)'!A10:F10");
  assert.equal(sheetAppendCalls, 2);

  // Replay with same idempotency_key -> returns duplicate without calling Google Sheets again.
  const dupResp = await mod.appendQuickPurchase(makeReq("qp-retry-key-01"), baseEnv, d1, "admin-1", mockFetcher);
  assert.equal(dupResp.status, 200);
  const dupBody = await dupResp.json();
  assert.equal(dupBody.status, "duplicate");
  assert.equal(sheetAppendCalls, 2);

  // Reusing key with different payload -> 409 IDEMPOTENCY_CONFLICT.
  const conflictResp = await mod.appendQuickPurchase(
    makeReq("qp-retry-key-01", 250000),
    baseEnv,
    d1,
    "admin-1",
    mockFetcher,
  );
  assert.equal(conflictResp.status, 409);
  assert.equal(sheetAppendCalls, 2);
});
