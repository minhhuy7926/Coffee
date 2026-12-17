// Table management from the POS "Quản trị" screen (Claude, 2026-12-16).
// Tables live in the Cloud; changing them needs the Admin Web account. The Rust side keeps the Cloud admin
// session in memory only (see src-tauri/src/cloud_admin_tables.rs). Nothing here stores the password or token.
import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken } from '../auth/authService';
import { isTauriRuntime } from '../menu';

export type CloudAdminErrorKind =
  | 'LOCAL_ADMIN_REQUIRED'
  | 'CLOUD_NOT_CONFIGURED'
  | 'LOGIN_REQUIRED'
  | 'INVALID_CREDENTIALS'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'INVALID_INPUT'
  | 'DUPLICATE_CODE'
  | 'NOT_FOUND'
  | 'SERVER';

export interface CloudAdminStatusDto {
  readonly signed_in: boolean;
  readonly username: string | null;
  readonly expires_in_seconds: number | null;
}

export interface CloudTableDto {
  readonly table_id: string;
  readonly table_code: string;
  readonly name: string;
  readonly sort_order: number;
  readonly is_active: boolean;
  readonly updated_at_epoch: number;
}

export interface CloudTableInput {
  readonly table_code: string;
  readonly name: string;
  readonly sort_order: number;
  readonly is_active: boolean;
}

export class CloudAdminTablesError extends Error {
  readonly kind: CloudAdminErrorKind;

  constructor(kind: CloudAdminErrorKind, message: string) {
    super(message);
    this.name = 'CloudAdminTablesError';
    this.kind = kind;
  }
}

export interface CloudAdminTablesService {
  readonly available: boolean;
  status(): Promise<CloudAdminStatusDto>;
  login(username: string, password: string): Promise<CloudAdminStatusDto>;
  logout(): Promise<CloudAdminStatusDto>;
  listTables(): Promise<CloudTableDto[]>;
  saveTable(tableId: string | null, input: CloudTableInput): Promise<CloudTableDto>;
}

export interface QuickPurchaseInput {
  tab: 'INGREDIENTS' | 'SUPPLIES';
  item_name: string;
  quantity: number;
  unit: string;
  amount_vnd: number;
  note: string;
  idempotency_key?: string;
}

/** Loyalty rule on the Cloud (same fields and ranges as the Worker's admin rules API). */
export interface CloudLoyaltyRuleInput {
  readonly earn_unit_vnd: number;
  readonly point_value_vnd: number;
  readonly min_redeem_points: number;
  readonly max_redeem_percent: number;
  readonly expiry_months: number;
}

export interface CloudLoyaltyRuleDto extends CloudLoyaltyRuleInput {
  readonly rule_version: number;
}

/** Uses the same in-memory Cloud admin session as table management. */
export interface CloudAdminLoyaltyService {
  readonly available: boolean;
  status(): Promise<CloudAdminStatusDto>;
  login(username: string, password: string): Promise<CloudAdminStatusDto>;
  logout(): Promise<CloudAdminStatusDto>;
  getLoyaltyRule(): Promise<CloudLoyaltyRuleDto | null>;
  saveLoyaltyRule(input: CloudLoyaltyRuleInput): Promise<CloudLoyaltyRuleDto>;
}

export interface LoyaltyMember {
  customer_id: string;
  display_name: string | null;
  phone_masked: string;
}

export interface LoyaltyCustomerRow extends LoyaltyMember {
  balance: number;
  entry_count: number;
}

export interface LoyaltyCustomerDetail {
  customer: LoyaltyMember;
  balance: number;
  ledger: {
    entry_id: string;
    kind: 'EARN' | 'REVERSE' | 'REDEEM' | 'REDEEM_REVERSE' | 'ADJUST' | 'EXPIRE';
    points: number;
    reason: string | null;
    order_id: string | null;
    occurred_at_epoch: number;
  }[];
}

export interface LoyaltyAdjustment {
  customer_id: string;
  points: number;
  reason: string;
  idempotency_key: string;
}

export interface CloudCustomerService extends Pick<CloudAdminTablesService, 'available' | 'login' | 'logout' | 'status'> {
  listCustomers(query: string): Promise<LoyaltyCustomerRow[]>;
  getCustomer(customerId: string): Promise<LoyaltyCustomerDetail>;
  revealPhone(customerId: string): Promise<string>;
  updateCustomer(customerId: string, displayName: string, phone: string): Promise<LoyaltyMember>;
  adjustPoints(input: LoyaltyAdjustment): Promise<{ status: 'adjusted' | 'duplicate'; balance: number }>;
}

function toError(err: unknown): CloudAdminTablesError {
  if (err instanceof CloudAdminTablesError) return err;
  if (err && typeof err === 'object' && 'kind' in err && 'message' in err) {
    const { kind, message } = err as { kind: unknown; message: unknown };
    if (typeof kind === 'string' && typeof message === 'string') {
      return new CloudAdminTablesError(kind as CloudAdminErrorKind, message);
    }
  }
  return new CloudAdminTablesError('SERVER', 'Có lỗi không mong muốn. Vui lòng thử lại.');
}

async function call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return await invoke<T>(command, { sessionToken: getActiveSessionToken(), ...args });
  } catch (err) {
    throw toError(err);
  }
}

export const tauriCloudAdminTablesService: CloudAdminTablesService & CloudCustomerService & CloudAdminLoyaltyService & {
  quickPurchase(input: QuickPurchaseInput): Promise<{ status: string; range: string | null }>;
} = {
  get available() {
    return isTauriRuntime();
  },
  status: () => call<CloudAdminStatusDto>('cloud_admin_status'),
  login: (username, password) => call<CloudAdminStatusDto>('cloud_admin_login', { username, password }),
  logout: () => call<CloudAdminStatusDto>('cloud_admin_logout'),
  listTables: () => call<CloudTableDto[]>('cloud_admin_list_tables'),
  saveTable: (tableId, input) => call<CloudTableDto>('cloud_admin_save_table', { tableId, input }),
  listCustomers: (query) => call<LoyaltyCustomerRow[]>('cloud_admin_list_loyalty_customers', { query }),
  getCustomer: (customerId) => call<LoyaltyCustomerDetail>('cloud_admin_get_loyalty_customer', { customerId }),
  revealPhone: (customerId) => call<string>('cloud_admin_reveal_loyalty_phone', { customerId }),
  updateCustomer: (customerId, displayName, phone) => call<LoyaltyMember>('cloud_admin_update_loyalty_customer', { customerId, displayName, phone }),
  quickPurchase: (input) => call<{ status: string; range: string | null }>('cloud_admin_quick_purchase', { input }),
  adjustPoints: (input) => call<{ status: 'adjusted' | 'duplicate'; balance: number }>('cloud_admin_adjust_loyalty_points', { input }),
  getLoyaltyRule: () => call<CloudLoyaltyRuleDto | null>('cloud_admin_get_loyalty_rule'),
  saveLoyaltyRule: (input) => call<CloudLoyaltyRuleDto>('cloud_admin_save_loyalty_rule', { input }),
};
