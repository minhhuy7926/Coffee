import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError, localizeAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface LoyaltyRuleDto {
  readonly rule_version: number;
  readonly earn_unit_vnd: number;
  readonly point_value_vnd: number;
  readonly min_redeem_points: number;
  readonly max_redeem_percent: number;
  readonly expiry_months: number;
}

export interface LoyaltyRuleStateDto {
  readonly status: 'active' | 'not_configured' | 'unsupported' | 'offline' | 'not_connected' | 'unavailable';
  readonly rule: LoyaltyRuleDto | null;
}

export function loyaltyRuleNotice(state: LoyaltyRuleStateDto): string | null {
  switch (state.status) {
    case 'active': return null;
    case 'unsupported': return 'Cloud chưa được cập nhật tính năng tích điểm.';
    case 'not_configured': return 'Chưa cài quy tắc tích điểm. Quản trị viên vào Quản trị → Tích điểm.';
    case 'offline': return state.rule
      ? 'Mất kết nối Cloud, đang dùng quy tắc đã lưu.'
      : 'Mất kết nối Cloud. Máy chưa có quy tắc tích điểm đã lưu.';
    case 'not_connected': return 'Máy quầy chưa kết nối với Cloud để tải quy tắc tích điểm.';
    case 'unavailable': return 'Chưa thể kiểm tra quy tắc tích điểm trên Cloud.';
  }
}

export interface LoyaltyCustomerDto {
  readonly customer_id: string;
  readonly display_name: string | null;
  readonly phone_masked: string;
  readonly balance: number;
  readonly cloud_confirmed: boolean;
}

export interface LoyaltyOrderSelectionDto {
  readonly order_id: string;
  readonly customer_id: string | null;
  readonly redeem_points: number;
  readonly redeem_value_vnd: number;
  readonly discount_label: string | null;
  readonly order_revision: number;
  readonly total_vnd: number;
}

export type LoyaltyLedgerKind = 'EARN' | 'REVERSE' | 'REDEEM' | 'REDEEM_REVERSE' | string;
export type LoyaltyOutboxSyncStatus =
  | 'PENDING'
  | 'ACKNOWLEDGED'
  | 'REJECTED'
  | 'NEEDS_RECONCILIATION'
  | string;

export interface LoyaltyEntryViewDto {
  readonly kind: LoyaltyLedgerKind;
  readonly points: number;
  readonly order_id: string;
  readonly occurred_at_epoch: number;
  readonly sync_status: LoyaltyOutboxSyncStatus;
}

export interface LoyaltyMemberCardDto {
  readonly customer: LoyaltyCustomerDto;
  readonly entries: readonly LoyaltyEntryViewDto[];
}

export interface LoyaltySyncStatusDto {
  readonly pending: number;
  readonly acknowledged: number;
  readonly rejected: number;
  readonly needs_reconciliation: number;
  readonly rules_configured: boolean;
}

export interface LoyaltyServicePort {
  readonly getRules: () => Promise<LoyaltyRuleStateDto>;
  readonly lookupCustomer: (phone: string) => Promise<LoyaltyCustomerDto | null>;
  readonly createCustomer: (
    phone: string,
    displayName?: string | null,
  ) => Promise<LoyaltyCustomerDto>;
  readonly attachCustomer: (
    orderId: string,
    customerId: string | null,
  ) => Promise<LoyaltyOrderSelectionDto>;
  readonly setRedeem: (orderId: string, points: number) => Promise<LoyaltyOrderSelectionDto>;
  readonly getMemberCard: (customerId: string) => Promise<LoyaltyMemberCardDto>;
  readonly refreshCustomer?: (customerId: string) => Promise<LoyaltyCustomerDto>;
  readonly getSyncStatus: () => Promise<LoyaltySyncStatusDto>;
}

export class LoyaltyStorageError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'LoyaltyStorageError';
    this.code = code;
  }
}

export type PhoneValidationResult =
  | { readonly valid: true; readonly normalizedLocal: string }
  | { readonly valid: false; readonly error: string };

/**
 * Validates Vietnamese mobile phone format matching Rust `normalize_phone` in `loyalty.rs`.
 */
export function validateVietnamPhoneInput(raw: string): PhoneValidationResult {
  if (typeof raw !== 'string') {
    return { valid: false, error: 'Số điện thoại không hợp lệ.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Vui lòng nhập số điện thoại di động.' };
  }
  if (trimmed.length > 20) {
    return { valid: false, error: 'Số điện thoại không hợp lệ (tối đa 20 ký tự).' };
  }
  const compact = trimmed.replace(/[ .()-]/g, '');
  let local = compact;
  if (compact.startsWith('+84') && compact.length === 12) {
    local = `0${compact.slice(3)}`;
  } else if (compact.startsWith('84') && compact.length === 11) {
    local = `0${compact.slice(2)}`;
  }

  if (!/^0[35789]\d{8}$/.test(local)) {
    return {
      valid: false,
      error: 'Số di động Việt Nam phải có 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09.',
    };
  }
  return { valid: true, normalizedLocal: local };
}

function isStorageErrorDto(err: unknown): err is StorageErrorDto {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string'
  );
}

function normalizeLoyaltyError(err: unknown, fallbackMessage: string): LoyaltyStorageError {
  if (err instanceof LoyaltyStorageError) {
    return err;
  }
  if (isStorageErrorDto(err)) {
    handleAuthError(err);
    const code = err.code || 'LOYALTY_ERROR';
    const rawDetail =
      typeof err.detail === 'string'
        ? err.detail.trim()
        : err.detail != null
          ? JSON.stringify(err.detail)
          : '';
    if (code === 'Unauthorized') {
      return new LoyaltyStorageError(code, localizeAuthError(rawDetail));
    }
    return new LoyaltyStorageError(code, rawDetail || fallbackMessage);
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    try {
      const parsed = JSON.parse(err) as unknown;
      if (isStorageErrorDto(parsed)) {
        return normalizeLoyaltyError(parsed, fallbackMessage);
      }
    } catch {
      // Plain error string
    }
    return new LoyaltyStorageError('IPC_ERROR', err.trim());
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return new LoyaltyStorageError('IPC_ERROR', err.message.trim());
  }
  return new LoyaltyStorageError('IPC_ERROR', fallbackMessage);
}

function requireTauriRuntime(actionLabel: string): void {
  if (!isTauriRuntime()) {
    throw new LoyaltyStorageError(
      'TAURI_UNAVAILABLE',
      `Không thể ${actionLabel} ngoài ứng dụng BrewPOS Desktop.`,
    );
  }
}

export async function getLoyaltyRulesFromSqlite(): Promise<LoyaltyRuleStateDto> {
  requireTauriRuntime('tải quy tắc tích điểm');
  try {
    return await invoke<LoyaltyRuleStateDto>('loyalty_get_rules', {
      sessionToken: getActiveSessionToken(),
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể tải quy tắc tích điểm từ máy.');
  }
}

export async function lookupLoyaltyCustomerInSqlite(
  phone: string,
): Promise<LoyaltyCustomerDto | null> {
  requireTauriRuntime('tra cứu khách tích điểm');
  try {
    return await invoke<LoyaltyCustomerDto | null>('loyalty_lookup_customer', {
      sessionToken: getActiveSessionToken(),
      phone,
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể tra cứu hồ sơ khách trong SQLite.');
  }
}

export async function createLoyaltyCustomerInSqlite(
  phone: string,
  displayName?: string | null,
): Promise<LoyaltyCustomerDto> {
  requireTauriRuntime('tạo hồ sơ khách tích điểm');
  const trimmedName = displayName?.trim() || null;
  try {
    return await invoke<LoyaltyCustomerDto>('loyalty_create_customer', {
      sessionToken: getActiveSessionToken(),
      phone,
      displayName: trimmedName,
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể tạo hồ sơ khách tích điểm.');
  }
}

export async function attachLoyaltyCustomerToOrder(
  orderId: string,
  customerId: string | null,
): Promise<LoyaltyOrderSelectionDto> {
  requireTauriRuntime('gắn khách tích điểm vào đơn');
  try {
    return await invoke<LoyaltyOrderSelectionDto>('loyalty_attach_customer', {
      sessionToken: getActiveSessionToken(),
      orderId,
      customerId,
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể gắn khách tích điểm vào đơn hàng.');
  }
}

export async function setOrderLoyaltyRedeemPoints(
  orderId: string,
  points: number,
): Promise<LoyaltyOrderSelectionDto> {
  requireTauriRuntime('áp dụng điểm đổi cho đơn');
  try {
    return await invoke<LoyaltyOrderSelectionDto>('loyalty_set_redeem', {
      sessionToken: getActiveSessionToken(),
      orderId,
      points,
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể áp dụng đổi điểm cho đơn hàng.');
  }
}

export async function getLoyaltyMemberCardFromSqlite(
  customerId: string,
): Promise<LoyaltyMemberCardDto> {
  requireTauriRuntime('mở thẻ thành viên');
  try {
    return await invoke<LoyaltyMemberCardDto>('loyalty_member_card', {
      sessionToken: getActiveSessionToken(),
      customerId,
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể tải thẻ thành viên.');
  }
}

export async function refreshLoyaltyCustomerFromCloud(customerId: string): Promise<LoyaltyCustomerDto> {
  requireTauriRuntime('cập nhật điểm khách');
  try {
    return await invoke<LoyaltyCustomerDto>('loyalty_refresh_customer', {
      sessionToken: getActiveSessionToken(), customerId,
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể cập nhật điểm từ Cloud.');
  }
}

export async function getLoyaltySyncStatusFromSqlite(): Promise<LoyaltySyncStatusDto> {
  requireTauriRuntime('đọc trạng thái đồng bộ điểm');
  try {
    return await invoke<LoyaltySyncStatusDto>('loyalty_sync_status', {
      sessionToken: getActiveSessionToken(),
    });
  } catch (err) {
    throw normalizeLoyaltyError(err, 'Không thể đọc trạng thái đồng bộ tích điểm.');
  }
}

export const sqliteLoyaltyService: LoyaltyServicePort = {
  getRules: getLoyaltyRulesFromSqlite,
  lookupCustomer: lookupLoyaltyCustomerInSqlite,
  createCustomer: createLoyaltyCustomerInSqlite,
  attachCustomer: attachLoyaltyCustomerToOrder,
  setRedeem: setOrderLoyaltyRedeemPoints,
  getMemberCard: getLoyaltyMemberCardFromSqlite,
  refreshCustomer: refreshLoyaltyCustomerFromCloud,
  getSyncStatus: getLoyaltySyncStatusFromSqlite,
};

/**
 * Fake-data loyalty service used solely for local browser UI preview & screenshot QA.
 * Never active when running inside Tauri Desktop Runtime.
 */
export function createDemoLoyaltyService(
  preset: 'standard' | 'no-rules' | 'offline' = 'standard',
): LoyaltyServicePort {
  const activeRule: LoyaltyRuleDto | null =
    preset === 'no-rules'
      ? null
      : {
          rule_version: 1,
          earn_unit_vnd: 10000,
          point_value_vnd: 500,
          min_redeem_points: 20,
          max_redeem_percent: 100,
          expiry_months: 12,
        };

  const customers = new Map<string, LoyaltyCustomerDto>([
    [
      '0900000123',
      {
        customer_id: 'demo-cust-a',
        display_name: 'Khách mẫu A',
        phone_masked: '09•• ••• 123',
        balance: 120,
        cloud_confirmed: preset !== 'offline',
      },
    ],
    [
      '0900000456',
      {
        customer_id: 'demo-cust-b',
        display_name: 'Khách mẫu B',
        phone_masked: '09•• ••• 456',
        balance: 10,
        cloud_confirmed: true,
      },
    ],
    [
      '0900000789',
      {
        customer_id: 'demo-cust-c',
        display_name: 'Khách mẫu C',
        phone_masked: '09•• ••• 789',
        balance: 0,
        cloud_confirmed: true,
      },
    ],
  ]);

  const byId = new Map<string, LoyaltyCustomerDto>();
  for (const c of customers.values()) {
    byId.set(c.customer_id, c);
  }

  const currentOrderSubtotal = 30000;
  let currentOrderRevision = 1;
  let attachedCustomerId: string | null = null;
  let redeemedPoints = 0;

  return {
    getRules: async () => ({ rule: activeRule, status: preset === 'offline' ? 'offline' : activeRule ? 'active' : 'not_configured' }),
    lookupCustomer: async (phone: string) => {
      const check = validateVietnamPhoneInput(phone);
      if (!check.valid) {
        throw new LoyaltyStorageError('ValidationFailed', check.error);
      }
      return customers.get(check.normalizedLocal) ?? null;
    },
    createCustomer: async (phone: string, displayName?: string | null) => {
      const check = validateVietnamPhoneInput(phone);
      if (!check.valid) {
        throw new LoyaltyStorageError('ValidationFailed', check.error);
      }
      const existing = customers.get(check.normalizedLocal);
      if (existing) return existing;
      const local = check.normalizedLocal;
      const created: LoyaltyCustomerDto = {
        customer_id: `demo-cust-${customers.size + 1}`,
        display_name: displayName?.trim() || null,
        phone_masked: `0${local.slice(1, 2)}•• ••• ${local.slice(-3)}`,
        balance: 0,
        cloud_confirmed: false,
      };
      customers.set(local, created);
      byId.set(created.customer_id, created);
      return created;
    },
    attachCustomer: async (orderId: string, customerId: string | null) => {
      if (redeemedPoints > 0) {
        throw new LoyaltyStorageError(
          'ValidationFailed',
          'Hãy bỏ điểm đã đổi trước khi đổi khách',
        );
      }
      attachedCustomerId = customerId;
      return {
        order_id: orderId,
        customer_id: customerId,
        redeem_points: 0,
        redeem_value_vnd: 0,
        discount_label: null,
        order_revision: currentOrderRevision,
        total_vnd: currentOrderSubtotal,
      };
    },
    setRedeem: async (orderId: string, points: number) => {
      if (!activeRule) {
        throw new LoyaltyStorageError(
          'ValidationFailed',
          'Chưa cấu hình quy tắc tích điểm',
        );
      }
      if (!attachedCustomerId) {
        throw new LoyaltyStorageError('ValidationFailed', 'Chưa gắn khách tích điểm');
      }
      const cust = byId.get(attachedCustomerId);
      if (!cust) {
        throw new LoyaltyStorageError('NotFound', 'Khách tích điểm');
      }
      if (points > 0 && points < activeRule.min_redeem_points) {
        throw new LoyaltyStorageError(
          'ValidationFailed',
          'Chưa đủ số điểm đổi tối thiểu',
        );
      }
      if (points > cust.balance) {
        throw new LoyaltyStorageError('ValidationFailed', 'Số điểm không đủ');
      }
      const value = points * activeRule.point_value_vnd;
      const maxVal = Math.floor((currentOrderSubtotal * activeRule.max_redeem_percent) / 100);
      if (value > maxVal || value > currentOrderSubtotal) {
        throw new LoyaltyStorageError(
          'ValidationFailed',
          'Điểm vượt giới hạn giảm giá',
        );
      }
      redeemedPoints = points;
      currentOrderRevision += 1;
      return {
        order_id: orderId,
        customer_id: attachedCustomerId,
        redeem_points: points,
        redeem_value_vnd: value,
        discount_label: points > 0 ? 'Đổi điểm' : null,
        order_revision: currentOrderRevision,
        total_vnd: currentOrderSubtotal - value,
      };
    },
    getMemberCard: async (customerId: string) => {
      const cust = byId.get(customerId) ?? customers.get('0900000123')!;
      const nowEpoch = Math.floor(Date.now() / 1000);
      return {
        customer: cust,
        entries: [
          {
            kind: 'EARN',
            points: 15,
            order_id: 'ORD-DEMO-012',
            occurred_at_epoch: nowEpoch - 86400,
            sync_status: preset === 'offline' ? 'PENDING' : 'ACKNOWLEDGED',
          },
          {
            kind: 'REDEEM',
            points: -20,
            order_id: 'ORD-DEMO-009',
            occurred_at_epoch: nowEpoch - 172800,
            sync_status: 'ACKNOWLEDGED',
          },
          {
            kind: 'EARN',
            points: 125,
            order_id: 'ORD-DEMO-003',
            occurred_at_epoch: nowEpoch - 604800,
            sync_status: 'ACKNOWLEDGED',
          },
        ],
      };
    },
    getSyncStatus: async () => ({
      pending: preset === 'offline' ? 2 : 0,
      acknowledged: 3,
      rejected: 0,
      needs_reconciliation: 0,
      rules_configured: activeRule !== null,
    }),
  };
}
