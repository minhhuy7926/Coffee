import { invoke } from '@tauri-apps/api/core';
import type { StorageErrorDto } from '../menu';

export interface StaffSessionDto {
  readonly session_token: string;
  readonly staff_id: string;
  readonly display_name: string;
  readonly role: 'STAFF' | 'ADMIN';
}

export interface StaffAccountSummaryDto {
  readonly staff_id: string;
  readonly display_name: string;
  readonly role: 'STAFF' | 'ADMIN';
  readonly is_active: boolean;
  readonly is_locked: boolean;
}

interface AuthResponse {
  readonly available: boolean;
  readonly needs_bootstrap: boolean | null;
  readonly session: StaffSessionDto | null;
  readonly error: StorageErrorDto | null;
}

interface StaffAccountsListResponse {
  readonly available: boolean;
  readonly accounts: StaffAccountSummaryDto[];
  readonly error: StorageErrorDto | null;
}

let activeToken = '';

export function setActiveSession(session: StaffSessionDto | null): void {
  activeToken = session?.session_token ?? '';
}

export function getActiveSessionToken(): string {
  return activeToken;
}

export const STRONG_PASSWORD_HINT =
  'Mật khẩu 6–64 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt (ví dụ: @, #, !).';

export function isStrongPassword(value: string): boolean {
  if (value.length < 6 || value.length > 64) return false;
  if (/\s/.test(value)) return false;
  return (
    /[A-Z]/.test(value) &&
    /[a-z]/.test(value) &&
    /\d/.test(value) &&
    /[^A-Za-z0-9\s]/.test(value)
  );
}

export function localizeAuthError(detail: unknown): string {
  if (typeof detail !== 'string' || !detail.trim()) {
    return 'Không thể xác thực tài khoản. Vui lòng thử lại.';
  }
  const normalized = detail.trim();
  if (normalized === 'Invalid staff ID or PIN') {
    return 'Tên đăng nhập hoặc mật khẩu không đúng. Kiểm tra lại thông tin và thử lại.';
  }
  if (
    normalized === 'Account temporarily locked for 15 minutes after 5 failed PIN attempts' ||
    normalized === 'Account temporarily locked for 15 minutes after 5 failed password attempts'
  ) {
    return 'Tài khoản đã bị tạm khóa 15 phút do nhập sai mật khẩu 5 lần liên tiếp. Vui lòng chờ hết thời gian khóa hoặc nhờ Quản trị viên đặt lại mật khẩu.';
  }
  if (normalized === 'Staff account is inactive or temporarily locked') {
    return 'Tài khoản đang bị khóa hoặc tạm khóa 15 phút do nhập sai mật khẩu quá 5 lần. Chờ hết thời gian khóa hoặc nhờ Quản trị viên đặt lại mật khẩu.';
  }
  if (normalized === 'Session expired; sign in again') {
    return 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.';
  }
  if (normalized === 'Sign in is required') {
    return 'Chưa có phiên đăng nhập hợp lệ. Vui lòng đăng nhập lại.';
  }
  if (normalized === 'Admin role required') {
    return 'Thao tác này chỉ dành cho Quản trị viên.';
  }
  if (normalized === 'Admin bootstrap is already complete') {
    return 'Tài khoản Quản trị viên đã được thiết lập trước đó. Vui lòng đăng nhập.';
  }
  if (normalized === 'Invalid staff ID') {
    return 'Tên đăng nhập phải gồm 3–32 ký tự chữ thường, số, _ hoặc -.';
  }
  if (
    normalized === 'PIN must contain 6 to 12 digits' ||
    normalized.startsWith('Password must be 6-64 characters')
  ) {
    return STRONG_PASSWORD_HINT;
  }
  if (normalized.includes('UNIQUE constraint failed: staff_accounts.staff_id')) {
    return 'Tên đăng nhập này đã tồn tại. Vui lòng chọn tên đăng nhập khác.';
  }
  return normalized;
}

export function handleAuthError(error: StorageErrorDto | null): void {
  if (error?.code !== 'Unauthorized') return;
  const detail = typeof error.detail === 'string' ? error.detail : '';
  const isSessionLost =
    detail === 'Session expired; sign in again' || detail === 'Sign in is required';
  if (activeToken && isSessionLost) {
    activeToken = '';
    window.dispatchEvent(
      new CustomEvent('brewpos-session-expired', {
        detail: { reason: localizeAuthError(detail) },
      }),
    );
  }
}

function requireSuccess<T extends { available: boolean; error: StorageErrorDto | null }>(response: T): T {
  if (!response.available) {
    handleAuthError(response.error);
    throw new Error(localizeAuthError(response.error?.detail));
  }
  return response;
}

export async function needsAdminBootstrap(): Promise<boolean> {
  const response = requireSuccess(await invoke<AuthResponse>('auth_status'));
  return response.needs_bootstrap === true;
}

export async function listLoginAccounts(): Promise<StaffAccountSummaryDto[]> {
  const response = requireSuccess(await invoke<StaffAccountsListResponse>('list_login_accounts'));
  return response.accounts;
}

export async function listStaffAccounts(): Promise<StaffAccountSummaryDto[]> {
  const response = requireSuccess(await invoke<StaffAccountsListResponse>('list_staff_accounts', {
    sessionToken: getActiveSessionToken(),
  }));
  return response.accounts;
}

export async function bootstrapAdmin(
  displayName: string,
  pin: string,
  staffId?: string,
): Promise<void> {
  requireSuccess(
    await invoke<AuthResponse>('bootstrap_admin', {
      input: {
        ...(staffId ? { staff_id: staffId } : {}),
        display_name: displayName,
        pin,
      },
    }),
  );
}

export async function loginStaff(staffId: string, pin: string): Promise<StaffSessionDto> {
  const response = requireSuccess(await invoke<AuthResponse>('login_staff', { input: { staff_id: staffId, pin } }));
  if (!response.session) throw new Error('Không nhận được phiên đăng nhập.');
  setActiveSession(response.session);
  return response.session;
}

export async function loginCloudAdmin(username: string, password: string): Promise<StaffSessionDto> {
  let session: StaffSessionDto;
  try {
    session = await invoke<StaffSessionDto>('login_cloud_admin', { username, password });
  } catch (error) {
    if (error && typeof error === 'object' && 'message' in error) {
      throw new Error(String(error.message));
    }
    throw error;
  }
  setActiveSession(session);
  return session;
}

export async function logoutStaff(): Promise<void> {
  const token = activeToken;
  setActiveSession(null);
  if (token) await invoke<AuthResponse>('logout_staff', { sessionToken: token });
}

export async function createStaffAccount(input: {
  staff_id: string;
  display_name: string;
  role: 'STAFF' | 'ADMIN';
  pin: string;
}): Promise<void> {
  requireSuccess(await invoke<AuthResponse>('create_staff_account', {
    sessionToken: getActiveSessionToken(), input,
  }));
}

export async function resetStaffPin(staffId: string, newPin: string): Promise<void> {
  requireSuccess(await invoke<AuthResponse>('reset_staff_pin', {
    sessionToken: getActiveSessionToken(),
    input: { staff_id: staffId, new_pin: newPin },
  }));
}

export async function setStaffActive(staffId: string, isActive: boolean): Promise<void> {
  requireSuccess(await invoke<AuthResponse>('set_staff_active', {
    sessionToken: getActiveSessionToken(),
    input: { staff_id: staffId, is_active: isActive },
  }));
}

export async function deleteStaffAccount(staffId: string): Promise<void> {
  requireSuccess(await invoke<AuthResponse>('delete_staff_account', {
    sessionToken: getActiveSessionToken(),
    input: { staff_id: staffId },
  }));
}
