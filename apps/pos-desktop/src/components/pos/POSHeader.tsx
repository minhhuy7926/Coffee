import { useRef, type CompositionEvent, type KeyboardEvent } from 'react';
import {
  Banknote,
  BarChart3,
  DatabaseBackup,
  HelpCircle,
  LayoutDashboard,
  LockKeyhole,
  Printer,
  Search,
  Settings,
  Tag,
  UserRound,
  UsersRound,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { BrewPosLogo } from '../ui';
import { SystemStatus } from './SystemStatus';
import type { LoyaltySyncStatusDto } from '../../data/loyalty';
import type { CloudSyncIndicatorDto } from '../../data/sync/cloudSyncService';

export interface POSHeaderProps {
  readonly itemCount: number;
  readonly categoryCount: number;
  readonly cloudSync?: CloudSyncIndicatorDto | null;
  readonly loyaltySync?: LoyaltySyncStatusDto | null;
  readonly searchValue: string;
  readonly onSearchValueChange: (nextValue: string) => void;
  readonly onSearchCommit: (committedValue: string) => void;
  readonly onClearSearch: () => void;
  readonly onOpenCashShift?: () => void;
  readonly onCloseShift?: () => void;
  readonly onOpenAdminHome?: () => void;
  readonly operatorName?: string;
  readonly staffLogout?: boolean;
  readonly onLock?: () => void;
  readonly onManageStaff?: () => void;
  readonly onOpenBackup?: () => void;
  readonly onOpenPrintQueue?: () => void;
  readonly onOpenLabelQueue?: () => void;
  readonly onOpenMenuManager?: () => void;
  readonly onOpenSalesHistory?: () => void;
  readonly onOpenStoreSettings?: () => void;
  readonly onOpenTour?: () => void;
}

export function POSHeader({
  itemCount,
  categoryCount,
  cloudSync,
  loyaltySync,
  searchValue,
  onSearchValueChange,
  onSearchCommit,
  onClearSearch,
  onOpenCashShift,
  onCloseShift,
  onOpenAdminHome,
  operatorName,
  staffLogout,
  onLock,
  onManageStaff,
  onOpenBackup,
  onOpenPrintQueue,
  onOpenLabelQueue,
  onOpenMenuManager,
  onOpenSalesHistory,
  onOpenStoreSettings,
  onOpenTour,
}: POSHeaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);

  const handleCompositionStart = () => {
    isComposingRef.current = true;
  };

  const handleCompositionEnd = (event: CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = false;
    const finalized = event.currentTarget.value;
    onSearchValueChange(finalized);
    onSearchCommit(finalized);
  };

  const handleChange = (nextValue: string) => {
    onSearchValueChange(nextValue);
    if (!isComposingRef.current) {
      onSearchCommit(nextValue);
    }
  };

  const handleClearClick = () => {
    isComposingRef.current = false;
    onClearSearch();
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && !isComposingRef.current && searchValue.length > 0) {
      event.preventDefault();
      handleClearClick();
    }
  };

  return (
    <header className="pos-header">
      <div className="pos-header__brand">
        <span className="pos-header__logo" aria-hidden="true">
          <BrewPosLogo size={40} />
        </span>
        <div className="pos-header__title-group">
          <h1 className="pos-header__brand-name">BrewPOS Terminal</h1>
        </div>
      </div>

      <div className="pos-header__search-wrap">
        <div className="pos-header__search-box" data-tour="pos-search">
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="searchbox"
            className="pos-header__search-input"
            aria-label="Tìm tên món"
            placeholder="Tìm tên món…"
            value={searchValue}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => handleChange(event.target.value)}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            onKeyDown={handleKeyDown}
          />
          {searchValue.length > 0 && (
            <button
              type="button"
              className="pos-header__search-clear"
              aria-label="Xóa từ khóa tìm kiếm"
              title="Xóa từ khóa (Esc)"
              onClick={handleClearClick}
            >
              <X size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="pos-header__actions">
        <SystemStatus
          itemCount={itemCount}
          categoryCount={categoryCount}
          cloudSync={cloudSync}
          loyaltySync={loyaltySync}
        />
        {onOpenAdminHome && (
          <button
            type="button"
            className="pos-header__shift-button pos-header__admin-home"
            onClick={onOpenAdminHome}
            aria-label="Về trang Quản trị"
          >
            <LayoutDashboard size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Quản trị</span>
          </button>
        )}
        {onOpenCashShift && (
          <button
            type="button"
            className="pos-header__shift-button"
            data-tour="pos-cash-shift"
            onClick={onOpenCashShift}
          >
            <Banknote size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Ca tiền mặt</span>
          </button>
        )}
        {onOpenTour && (
          <button
            type="button"
            className="pos-header__shift-button pos-header__utility"
            data-tour="pos-help-btn"
            onClick={onOpenTour}
            aria-label="Hướng dẫn sử dụng"
            title="Xem hướng dẫn thao tác nhanh (Product Tour)"
          >
            <HelpCircle size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Hướng dẫn</span>
          </button>
        )}
        {onOpenPrintQueue && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onOpenPrintQueue} aria-label="Hàng đợi in bill"><Printer size={16} strokeWidth={1.75} aria-hidden="true" /><span>In bill</span></button>}
        {onOpenLabelQueue && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onOpenLabelQueue} aria-label="Xem trước tem ly 50×30 mm"><Tag size={16} strokeWidth={1.75} aria-hidden="true" /><span>Tem ly (50×30)</span></button>}
        {!onOpenAdminHome && onOpenSalesHistory && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onOpenSalesHistory} aria-label="Lịch sử đơn và doanh thu"><BarChart3 size={16} strokeWidth={1.75} aria-hidden="true" /><span>Doanh thu</span></button>}
        {!onOpenAdminHome && onOpenMenuManager && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onOpenMenuManager} aria-label="Quản lý thực đơn"><UtensilsCrossed size={16} strokeWidth={1.75} aria-hidden="true" /><span>Thực đơn</span></button>}
        {!onOpenAdminHome && onOpenStoreSettings && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onOpenStoreSettings} aria-label="Cài đặt quán và VietQR"><Settings size={16} strokeWidth={1.75} aria-hidden="true" /><span>Cài đặt</span></button>}
        <span className="pos-operator-chip" title={operatorName ? 'Nhân viên đang đăng nhập' : 'Thu ngân'}>
          <UserRound size={15} strokeWidth={1.75} aria-hidden="true" />
          <span>{operatorName ?? 'Thu ngân'}</span>
        </span>
        {onCloseShift && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onCloseShift} aria-label="Kết ca"><Banknote size={16} strokeWidth={1.75} aria-hidden="true" /><span>Kết ca</span></button>}
        {onLock && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onLock} aria-label={staffLogout ? 'Đăng xuất' : 'Khóa phiên làm việc'}><LockKeyhole size={16} strokeWidth={1.75} aria-hidden="true" /><span>{staffLogout ? 'Đăng xuất' : 'Khóa phiên'}</span></button>}
        {!onOpenAdminHome && onManageStaff && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onManageStaff} aria-label="Quản lý nhân viên"><UsersRound size={16} strokeWidth={1.75} aria-hidden="true" /><span>Nhân viên</span></button>}
        {!onOpenAdminHome && onOpenBackup && <button type="button" className="pos-header__shift-button pos-header__utility" onClick={onOpenBackup} aria-label="Sao lưu và phục hồi"><DatabaseBackup size={16} strokeWidth={1.75} aria-hidden="true" /><span>Sao lưu</span></button>}
      </div>
    </header>
  );
}
