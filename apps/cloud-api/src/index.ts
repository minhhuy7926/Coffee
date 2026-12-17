import { authenticate, revokeDevice, rotateToken } from "./auth";
import { changeAdminPassword, configureAdminPassword, loginAdminPassword, logoutAdmin } from "./adminPassword";
import { pushEvents } from "./sync";
import { handleLoyalty, isLoyaltyRoute } from "./loyalty";
import { getMenuRevisions } from "./menu";
import { getAdminMenu, postAdminMenuRevision } from "./adminMenu";
import { getRevenueReport, getSyncSummary, reportDeviceSyncStatus } from "./revenue";
import { getAdminOrders, getAdminOrderDetail } from "./orders";
import { getLedgerReport, getLedgerCsv } from "./reports";
import {
  getBankConnectStatus,
  handleBankConnectCallback,
  startBankConnect,
  type BankConnectEnv,
} from "./bankConnect";
import {
  getAdminCostsSummary,
  appendQuickPurchase,
  getAdminIngredientsReport,
  syncDemoSheetSnapshot,
  type SheetsImporterEnv,
} from "./sheetsImporter";
import { getAdminShifts, reviewAdminShift, upsertDeviceShiftSummary } from "./shifts";
import { getAdminTimekeeping } from "./timekeeping";
import { getAdminTables, getDeviceTables, upsertAdminTable } from "./tables";
import { getInventoryDrafts, saveIngredientDraft, saveRecipeDraft } from "./inventoryDrafts";
import { syncDeviceInventorySnapshot } from "./deviceInventorySync";
import {
  createAdminInventoryStockItem,
  getAdminInventoryStock,
  recordAdminInventoryMovement,
} from "./inventoryStock";
import { getPromotionDrafts, savePromotionDraft } from "./promotionDrafts";
import { getPayrollDrafts, savePayrollDraft } from "./payrollDrafts";
import {
  downloadAdminBackup,
  getAdminBackupMetadata,
  listAdminBackups,
  uploadDeviceBackup,
  type BackupEnv,
} from "./backups";
import {
  getAdminPushStatus,
  registerAdminPushDevice,
  sendAdminTestPush,
  unregisterAdminPushDevice,
  type PushNotificationEnv,
} from "./pushNotifications";

interface Env extends BankConnectEnv, SheetsImporterEnv, BackupEnv, PushNotificationEnv {
  BREWPOS_DB: D1Database;
  BP18_FAULT_INJECTION?: string;
}

const responseHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...responseHeaders, ...extraHeaders },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/api/v1/health") {
      if (request.method !== "GET") {
        return json(
          { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET" } },
          405,
          { allow: "GET" },
        );
      }
      try {
        const schema = await env.BREWPOS_DB.prepare(
          "SELECT schema_version FROM app_schema WHERE singleton_id = 1",
        ).first<{ schema_version: number }>();
        if (schema?.schema_version !== 9) {
          return json({ status: "unavailable", error: "SCHEMA_VERSION_MISMATCH" }, 503);
        }
        return json({ status: "ok", service: "brewpos-api", api_version: "v1", schema_version: 9 });
      } catch {
        // The health response must not reveal D1 query text or binding details.
        return json({ status: "unavailable", error: "DATABASE_UNAVAILABLE" }, 503);
      }
    }

    if (url.pathname === "/api/v1/bank-connect/callback") {
      if (request.method !== "GET") {
        return json(
          { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET" } },
          405,
          { allow: "GET" },
        );
      }
      return handleBankConnectCallback(request, env);
    }

    if (url.pathname === "/api/v1/auth/admin-login") {
      if (request.method !== "POST") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use POST" } }, 405, { allow: "POST" });
      }
      try { return await loginAdminPassword(request, env.BREWPOS_DB); }
      catch { return json({ error: { code: "SERVICE_UNAVAILABLE", message: "Authentication service unavailable" } }, 503); }
    }

    if (isLoyaltyRoute(url.pathname)) return handleLoyalty(request, url, env.BREWPOS_DB);

    const deviceMatch = /^\/api\/v1\/devices\/([A-Za-z0-9_-]{1,64})\/ping$/.exec(url.pathname);
    const revokeMatch = /^\/api\/v1\/admin\/devices\/([A-Za-z0-9_-]{1,64})\/revoke$/.exec(url.pathname);
    const adminConfig = url.pathname === "/api/v1/admin/config";
    const adminPassword = url.pathname === "/api/v1/admin/password";
    const adminPasswordChange = url.pathname === "/api/v1/admin/password/change";
    const logout = url.pathname === "/api/v1/auth/logout";
    const adminBankConnectStatus = url.pathname === "/api/v1/admin/bank-connect/status";
    const adminBankConnectStart = url.pathname === "/api/v1/admin/bank-connect/start";
    const rotate = url.pathname === "/api/v1/auth/rotate";
    const sync = url.pathname === "/api/v1/sync/events";
    const menu = url.pathname === "/api/v1/menu/revisions";
    const adminMenuCatalog = url.pathname === "/api/v1/admin/menu/catalog";
    const adminMenuRevision = url.pathname === "/api/v1/admin/menu/revisions";
    const deviceSyncStatus = url.pathname === "/api/v1/devices/self/sync-status";
    const deviceShiftSync = url.pathname === "/api/v1/devices/self/shifts";
    const deviceInventorySync = url.pathname === "/api/v1/devices/self/inventory";
    const deviceBackupUploadMatch = /^\/api\/v1\/devices\/self\/backups\/([A-Za-z0-9_-]{8,64})$/.exec(url.pathname);
    const adminBackups = url.pathname === "/api/v1/admin/backups";
    const adminBackupDownloadMatch = /^\/api\/v1\/admin\/backups\/([A-Za-z0-9_-]{8,64})\/download$/.exec(url.pathname);
    const adminBackupDetailMatch = /^\/api\/v1\/admin\/backups\/([A-Za-z0-9_-]{8,64})$/.exec(url.pathname);
    const adminRevenue = url.pathname === "/api/v1/admin/revenue";
    const adminOrders = url.pathname === "/api/v1/admin/orders";
    const adminLedgerReport = url.pathname === "/api/v1/admin/reports/ledger";
    const adminLedgerCsv = url.pathname === "/api/v1/admin/reports/ledger.csv";
    const adminCostsSummary = url.pathname === "/api/v1/admin/costs/summary";
    const adminCostsSync = url.pathname === "/api/v1/admin/costs/sync";
    const adminQuickPurchase = url.pathname === "/api/v1/admin/costs/quick-purchase";
    const adminIngredients = url.pathname === "/api/v1/admin/ingredients";
    const adminShifts = url.pathname === "/api/v1/admin/shifts";
    const adminShiftReviewMatch = /^\/api\/v1\/admin\/shifts\/([A-Za-z0-9_.:-]{1,128})\/review$/.exec(url.pathname);
    const adminTimekeeping = url.pathname === "/api/v1/admin/timekeeping";
    const deviceTables = url.pathname === "/api/v1/tables";
    const adminTables = url.pathname === "/api/v1/admin/tables";
    const adminTableMatch = /^\/api\/v1\/admin\/tables\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
    const adminInventory = url.pathname === "/api/v1/admin/inventory/config";
    const adminIngredientsDraft = url.pathname === "/api/v1/admin/inventory/ingredients";
    const adminIngredientDraftMatch = /^\/api\/v1\/admin\/inventory\/ingredients\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
    const adminRecipeDraftMatch = /^\/api\/v1\/admin\/inventory\/recipes\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
    const adminStock = url.pathname === "/api/v1/admin/inventory/stock";
    const adminStockMovementMatch = /^\/api\/v1\/admin\/inventory\/stock\/([A-Za-z0-9_-]{1,64})\/movements$/.exec(url.pathname);
    const adminPromotions = url.pathname === "/api/v1/admin/promotions";
    const adminPromotionMatch = /^\/api\/v1\/admin\/promotions\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
    const adminPayrollDrafts = url.pathname === "/api/v1/admin/payroll/drafts";
    const adminPayrollDraftMatch = /^\/api\/v1\/admin\/payroll\/drafts\/([A-Za-z0-9_-]{1,64})$/.exec(url.pathname);
    const adminOrderMatch = /^\/api\/v1\/admin\/orders\/([A-Za-z0-9_-]{1,128})$/.exec(url.pathname);
    const adminPushStatus = url.pathname === "/api/v1/admin/push/status";
    const adminPushDevices = url.pathname === "/api/v1/admin/push/devices";
    const adminPushTest = url.pathname === "/api/v1/admin/push/test";
    if (
      !deviceMatch &&
      !revokeMatch &&
      !adminConfig &&
      !adminPassword &&
      !adminPasswordChange &&
      !logout &&
      !adminBankConnectStatus &&
      !adminBankConnectStart &&
      !rotate &&
      !sync &&
      !menu &&
      !deviceTables &&
      !adminTables &&
      !adminTableMatch &&
      !adminInventory &&
      !adminIngredientsDraft &&
      !adminIngredientDraftMatch &&
      !adminRecipeDraftMatch &&
      !adminStock &&
      !adminStockMovementMatch &&
      !adminPromotions &&
      !adminPromotionMatch &&
      !adminPayrollDrafts &&
      !adminPayrollDraftMatch &&
      !adminMenuCatalog &&
      !adminMenuRevision &&
      !deviceSyncStatus &&
      !deviceShiftSync &&
      !deviceInventorySync &&
      !deviceBackupUploadMatch &&
      !adminBackups &&
      !adminBackupDownloadMatch &&
      !adminBackupDetailMatch &&
      !adminRevenue &&
      !adminOrders &&
      !adminOrderMatch &&
      !adminLedgerReport &&
      !adminLedgerCsv &&
      !adminCostsSummary &&
      !adminCostsSync &&
      !adminQuickPurchase &&
      !adminIngredients &&
      !adminShifts &&
      !adminShiftReviewMatch &&
      !adminTimekeeping &&
      !adminPushStatus &&
      !adminPushDevices &&
      !adminPushTest
    ) {
      return json({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
    }
    if (adminPayrollDraftMatch) {
      if (request.method !== "PUT") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use PUT" } }, 405, { allow: "PUT" });
      }
    } else if (adminPromotions) {
      if (request.method !== "GET" && request.method !== "POST") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST" } }, 405, { allow: "GET, POST" });
      }
    } else if (adminPromotionMatch) {
      if (request.method !== "PUT") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use PUT" } }, 405, { allow: "PUT" });
      }
    } else if (adminIngredientsDraft) {
      if (request.method !== "POST") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use POST" } }, 405, { allow: "POST" });
      }
    } else if (adminIngredientDraftMatch || adminRecipeDraftMatch) {
      if (request.method !== "PUT") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use PUT" } }, 405, { allow: "PUT" });
      }
    } else if (adminStock) {
      if (request.method !== "GET" && request.method !== "POST") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST" } }, 405, { allow: "GET, POST" });
      }
    } else if (adminStockMovementMatch) {
      if (request.method !== "POST") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use POST" } }, 405, { allow: "POST" });
      }
    } else if (adminTables) {
      if (request.method !== "GET" && request.method !== "POST") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST" } }, 405, { allow: "GET, POST" });
      }
    } else if (deviceBackupUploadMatch) {
      if (request.method !== "PUT") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use PUT" } }, 405, { allow: "PUT" });
      }
    } else if (adminShiftReviewMatch) {
      if (request.method !== "POST") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use POST" } }, 405, { allow: "POST" });
      }
    } else if (adminTableMatch) {
      if (request.method !== "PUT") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use PUT" } }, 405, { allow: "PUT" });
      }
    } else if (adminPushDevices) {
      if (request.method !== "POST" && request.method !== "DELETE") {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use POST or DELETE" } }, 405, { allow: "POST, DELETE" });
      }
    } else {
      const expectedMethod =
        rotate ||
        revokeMatch ||
        sync ||
        adminMenuRevision ||
        deviceSyncStatus ||
        deviceShiftSync ||
        deviceInventorySync ||
        adminBankConnectStart ||
        adminCostsSync ||
        adminQuickPurchase ||
        adminPassword ||
        adminPasswordChange ||
        logout ||
        adminPushTest
          ? "POST"
          : "GET";
      if (request.method !== expectedMethod) {
        return json({ error: { code: "METHOD_NOT_ALLOWED", message: `Use ${expectedMethod}` } }, 405, { allow: expectedMethod });
      }
    }
    try {
      const principal = await authenticate(request, env.BREWPOS_DB);
      if (!principal) return json({ error: { code: "UNAUTHORIZED", message: "Authentication required" } }, 401);
      if (menu) {
        if (principal.role !== "DEVICE") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return getMenuRevisions(request, env.BREWPOS_DB);
      }
      if (deviceTables) {
        if (principal.role !== "DEVICE") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return getDeviceTables(env.BREWPOS_DB);
      }
      if (sync) {
        if (principal.role !== "DEVICE") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return pushEvents(request, env.BREWPOS_DB, principal.principal_id, env.BP18_FAULT_INJECTION === "1");
      }
      if (deviceSyncStatus) {
        if (principal.role !== "DEVICE") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return reportDeviceSyncStatus(request, env.BREWPOS_DB, principal.principal_id);
      }
      if (deviceShiftSync) {
        if (principal.role !== "DEVICE") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return upsertDeviceShiftSummary(request, env.BREWPOS_DB, principal.principal_id, env, ctx);
      }
      if (deviceInventorySync) {
        if (principal.role !== "DEVICE") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return syncDeviceInventorySnapshot(request, env.BREWPOS_DB, principal.principal_id, env, ctx);
      }
      if (deviceBackupUploadMatch) {
        if (principal.role !== "DEVICE") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return uploadDeviceBackup(request, env.BREWPOS_DB, env, principal.principal_id, deviceBackupUploadMatch[1]);
      }
      if (deviceMatch) {
        if (principal.role !== "DEVICE" || principal.principal_id !== deviceMatch[1]) {
          return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        }
        return json({ status: "ok", device_id: principal.principal_id });
      }
      if (logout) {
        if (principal.role !== "ADMIN") return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        return logoutAdmin(env.BREWPOS_DB, principal);
      }
      if (adminConfig || adminPassword || adminPasswordChange || adminBankConnectStatus || adminBankConnectStart || revokeMatch || adminMenuCatalog || adminMenuRevision || adminTables || adminTableMatch || adminInventory || adminIngredientsDraft || adminIngredientDraftMatch || adminRecipeDraftMatch || adminStock || adminStockMovementMatch || adminPromotions || adminPromotionMatch || adminPayrollDrafts || adminBackupDetailMatch || adminPayrollDraftMatch || adminBackups || adminBackupDownloadMatch || adminRevenue || adminOrders || adminOrderMatch || adminLedgerReport || adminLedgerCsv || adminCostsSummary || adminCostsSync || adminQuickPurchase || adminIngredients || adminShifts || adminShiftReviewMatch || adminTimekeeping || adminPushStatus || adminPushDevices || adminPushTest) {
        if (principal.role !== "ADMIN") {
          return json({ error: { code: "FORBIDDEN", message: "Access denied" } }, 403);
        }
        if (adminPushStatus) return getAdminPushStatus(env.BREWPOS_DB, env);
        if (adminPushDevices) {
          return request.method === "POST"
            ? registerAdminPushDevice(request, env.BREWPOS_DB, env, principal.principal_id)
            : unregisterAdminPushDevice(request, env.BREWPOS_DB);
        }
        if (adminPushTest) return sendAdminTestPush(request, env.BREWPOS_DB, env);
        if (adminConfig) return json({ mode: "development", cloud_sync_enabled: false });
        if (adminPassword) return configureAdminPassword(request, env.BREWPOS_DB, principal);
        if (adminPasswordChange) return changeAdminPassword(request, env.BREWPOS_DB, principal);
        if (adminBankConnectStatus) return getBankConnectStatus(url, env);
        if (adminBankConnectStart) return startBankConnect(request, env, principal.principal_id);
        if (adminMenuCatalog) return getAdminMenu(env.BREWPOS_DB);
        if (adminMenuRevision) return postAdminMenuRevision(request, env.BREWPOS_DB);
        if (adminTables) {
          return request.method === "POST"
            ? upsertAdminTable(request, env.BREWPOS_DB)
            : getAdminTables(env.BREWPOS_DB);
        }
        if (adminTableMatch) return upsertAdminTable(request, env.BREWPOS_DB, adminTableMatch[1]);
        if (adminInventory) return getInventoryDrafts(env.BREWPOS_DB);
        if (adminIngredientsDraft) return saveIngredientDraft(request, env.BREWPOS_DB);
        if (adminIngredientDraftMatch) return saveIngredientDraft(request, env.BREWPOS_DB, adminIngredientDraftMatch[1]);
        if (adminRecipeDraftMatch) return saveRecipeDraft(request, env.BREWPOS_DB, adminRecipeDraftMatch[1]);
        if (adminStock) {
          return request.method === "POST"
            ? createAdminInventoryStockItem(request, env.BREWPOS_DB, env, ctx)
            : getAdminInventoryStock(env.BREWPOS_DB);
        }
        if (adminStockMovementMatch) {
          return recordAdminInventoryMovement(
            request,
            env.BREWPOS_DB,
            env,
            principal.principal_id,
            adminStockMovementMatch[1],
            undefined,
            ctx,
          );
        }
        if (adminPromotions) return request.method === "POST"
          ? savePromotionDraft(request, env.BREWPOS_DB) : getPromotionDrafts(env.BREWPOS_DB);
        if (adminPromotionMatch) return savePromotionDraft(request, env.BREWPOS_DB, adminPromotionMatch[1]);
        if (adminPayrollDrafts) return getPayrollDrafts(env.BREWPOS_DB);
        if (adminPayrollDraftMatch) return savePayrollDraft(request, env.BREWPOS_DB, adminPayrollDraftMatch[1]);
        if (adminBackups) return listAdminBackups(request, env.BREWPOS_DB, env);
        if (adminBackupDownloadMatch) return downloadAdminBackup(env.BREWPOS_DB, env, adminBackupDownloadMatch[1]);
        if (adminBackupDetailMatch) return getAdminBackupMetadata(env.BREWPOS_DB, env, adminBackupDetailMatch[1]);
        if (adminRevenue) return getRevenueReport(request, env.BREWPOS_DB, env.BREWPOS_BACKUPS);
        if (adminOrders) return getAdminOrders(request, env.BREWPOS_DB);
        if (adminOrderMatch) return getAdminOrderDetail(env.BREWPOS_DB, adminOrderMatch[1]);
        if (adminLedgerReport) return getLedgerReport(request, env.BREWPOS_DB);
        if (adminLedgerCsv) return getLedgerCsv(request, env.BREWPOS_DB);
        if (adminCostsSummary) {
          return getAdminCostsSummary(request, env.BREWPOS_DB, env, await getSyncSummary(env.BREWPOS_DB, env.BREWPOS_BACKUPS));
        }
        if (adminCostsSync) return syncDemoSheetSnapshot(env.BREWPOS_DB, env);
        if (adminQuickPurchase) return appendQuickPurchase(request, env, env.BREWPOS_DB, principal.principal_id);
        if (adminIngredients) return getAdminIngredientsReport(env.BREWPOS_DB, env);
        if (adminShifts) return getAdminShifts(env.BREWPOS_DB);
        if (adminShiftReviewMatch) return reviewAdminShift(request, env.BREWPOS_DB, principal, adminShiftReviewMatch[1]);
        if (adminTimekeeping) return getAdminTimekeeping(request, env.BREWPOS_DB);
        const revoked = await revokeDevice(env.BREWPOS_DB, principal.principal_id, revokeMatch![1]);
        return revoked
          ? json({ status: "revoked", device_id: revokeMatch![1] })
          : json({ error: { code: "DEVICE_NOT_ACTIVE", message: "Device not active" } }, 409);
      }
      if (principal.role !== 'DEVICE')
        return json({ error: { code: 'FORBIDDEN', message: 'Access denied' } }, 403);
      const newToken = await rotateToken(env.BREWPOS_DB, principal);
      return newToken
        ? json({ token: newToken, token_type: "Bearer", expires_in_seconds: 604800 })
        : json({ error: { code: "ROTATION_CONFLICT", message: "Token rotation failed" } }, 409);
    } catch {
      return json({ error: { code: "SERVICE_UNAVAILABLE", message: "Authentication service unavailable" } }, 503);
    }
  },
};
