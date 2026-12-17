import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ChefHat,
  Banknote,
  BookOpen,
  CheckCircle2,
  Clock,
  DatabaseBackup,
  FileSpreadsheet,
  HelpCircle,
  LayoutDashboard,
  ContactRound,
  Gift,
  LogOut,
  Menu,
  Package,
  Printer,
  ReceiptText,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  Store,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { StaffSessionDto } from '../../data/auth/authService';
import { sqliteBackupService, type BackupHealthDto } from '../../data/backup/backupService';
import {
  loadDemoExpenses,
  loadDemoInventory,
  loadDemoRecipes,
  loadDemoStockMovements,
  loadWorkspaceOpsFromSqlite,
  saveWorkspaceOpsToSqlite,
  type DemoExpenseRecord,
  type DemoInventoryItem,
  type DemoStockMovement,
} from '../../data/demoWorkspaceStore';
import { loadCatalogFromSqlite, normalizeVietnameseForSearch, photodataMenu, type LoadedCatalog } from '../../data/menu';
import { AdminExpensesPanel } from './AdminExpensesPanel';
import { WorkspaceSamplesPanel } from './WorkspaceSamplesPanel';
import { AdminInventoryPanel } from './AdminInventoryPanel';
import { AdminRecipesPanel } from './AdminRecipesPanel';
import { applyRecipeStockConsumption } from '../../data/inventory/recipeStockService';
import type { ProductRecipe } from '../../domain/inventory/recipes';
import { AdminLoyaltyCustomersPanel } from './AdminLoyaltyCustomersPanel';
import { AdminLoyaltyRulesPanel } from './AdminLoyaltyRulesPanel';
import { CloudSyncPanel } from './CloudSyncPanel';
import {
  getOrderDetailFromSqlite,
  getSalesHistoryFromSqlite,
  type OrderDetailDto,
  type PaidOrderRecordDto,
  type SalesHistorySummaryDto,
} from '../../data/orders';
import {
  formatShiftTypeLabel,
  sqliteCashShiftService,
  type ShiftOpeningContextDto,
} from '../../data/shifts';
import { approveShiftReview } from '../../data/shifts/shiftService';
import { formatVnd } from '../../utils/formatMoney';
import { isLowStock } from '../../data/inventoryStock';
import {
  BestSellersCard,
  HourlySalesBarChart,
  PaymentDonutChart,
  RevenueAreaChart,
} from './AdminCharts';
import { CashShiftDialog } from '../pos/CashShiftDialog';
import { LaunchAtStartupCard } from '../pos/LaunchAtStartupCard';
import { MenuManagerDialog } from '../pos/MenuManagerDialog';
import { PrintQueueDialog } from '../pos/PrintQueueDialog';
import { SalesHistoryDialog } from '../pos/SalesHistoryDialog';
import { StoreSettingsDialog } from '../pos/StoreSettingsDialog';
import { ADMIN_TOUR_STEPS, ProductTour } from '../tour/ProductTour';
import { Alert, Badge, BrewPosLogo, Button } from '../ui';
import './desktopAdmin.css';

export type DesktopAdminSection =
  | 'dashboard'
  | 'orders'
  | 'shifts'
  | 'menu'
  | 'loyalty'
  | 'loyalty-customers'
  | 'inventory'
  | 'recipes'
  | 'costs'
  | 'settings';

export interface DesktopAdminShellProps {
  readonly session: StaffSessionDto;
  readonly onSwitchToPos: () => void;
  readonly onManageStaff: () => void;
  readonly onOpenBackup: () => void;
  readonly onLogout: () => void;
  readonly demoSection?: DesktopAdminSection;
}

const NAV_ITEMS: readonly {
  readonly id: DesktopAdminSection;
  readonly label: string;
  readonly icon: typeof LayoutDashboard;
}[] = [
  { id: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard },
  { id: 'orders', label: 'Đơn hàng', icon: ReceiptText },
  { id: 'shifts', label: 'Ca & nhân viên', icon: Users },
  { id: 'menu', label: 'Thực đơn', icon: BookOpen },
  { id: 'loyalty', label: 'Tích điểm', icon: Gift },
  { id: 'loyalty-customers', label: 'Khách tích điểm', icon: ContactRound },
  { id: 'inventory', label: 'Kho nguyên liệu', icon: Package },
  { id: 'recipes', label: 'Công thức món', icon: ChefHat },
  { id: 'costs', label: 'Chi phí & Lợi nhuận', icon: Wallet },
  { id: 'settings', label: 'Cài đặt & Sao lưu', icon: Settings },
];

const DEMO_SALES: SalesHistorySummaryDto = {
  today_gross_sales_vnd: 2_680_000,
  today_refunds_vnd: 40_000,
  today_net_sales_vnd: 2_640_000,
  today_order_count: 54,
  all_time_net_sales_vnd: 28_450_000,
  recent_orders: [
    {
      order_id: 'demo-ord-1',
      order_code: 'ORD-0054',
      status: 'PAID',
      total_quantity: 2,
      total_vnd: 80_000,
      refunded_vnd: 0,
      payment_method: 'BANK_TRANSFER_QR',
      paid_at: '2026-12-02T07:45:00Z',
    },
    {
      order_id: 'demo-ord-2',
      order_code: 'ORD-0053',
      status: 'PAID',
      total_quantity: 3,
      total_vnd: 115_000,
      refunded_vnd: 0,
      payment_method: 'CASH',
      paid_at: '2026-12-02T07:20:00Z',
    },
    {
      order_id: 'demo-ord-3',
      order_code: 'ORD-0052',
      status: 'PAID',
      total_quantity: 1,
      total_vnd: 40_000,
      refunded_vnd: 40_000,
      payment_method: 'CASH',
      paid_at: '2026-12-01T08:10:00Z',
    },
    {
      order_id: 'demo-ord-4',
      order_code: 'ORD-0051',
      status: 'PAID',
      total_quantity: 4,
      total_vnd: 160_000,
      refunded_vnd: 0,
      payment_method: 'BANK_TRANSFER_QR',
      paid_at: '2026-11-30T06:30:00Z',
    },
    {
      order_id: 'demo-ord-5',
      order_code: 'ORD-0050',
      status: 'PAID',
      total_quantity: 2,
      total_vnd: 75_000,
      refunded_vnd: 0,
      payment_method: 'CASH',
      paid_at: '2026-11-29T09:15:00Z',
    },
  ],
};

const DEMO_SHIFT_CONTEXT: ShiftOpeningContextDto = {
  current_staff: { staff_id: 'admin123', display_name: 'Quản trị viên', role: 'ADMIN' },
  active_shift: {
    shift: {
      shift_id: 'demo-shift-open',
      shift_code: 'CA-0005',
      status: 'SHIFT_OPEN',
      shift_type: 'CHIEU',
      planned_start_hm: '14:00',
      planned_end_hm: '21:30',
      crosses_midnight: false,
      opened_by_staff_id: 'nhanvien',
      opened_by_name_snapshot: 'Thu ngân ca chiều',
      current_staff_id: 'nhanvien',
      current_staff_name_snapshot: 'Thu ngân ca chiều',
      opening_float_vnd: 500_000,
      reference_handover_vnd: 500_000,
      opening_variance_vnd: 0,
      opening_note: 'Đủ tiền lẻ 10k, 20k',
      needs_admin_review: false,
      expected_cash_vnd: 1_240_000,
      counted_cash_vnd: null,
      variance_vnd: null,
      close_note: '',
      opened_at: '2026-12-02T07:02:00Z',
      closed_at: null,
    },
    cash_sales_vnd: 740_000,
    cash_in_vnd: 0,
    cash_out_vnd: 0,
    cash_refunds_vnd: 0,
    confirmed_qr_vnd: 520_000,
    expected_cash_vnd: 1_240_000,
    handovers: [],
  },
  last_closed_shift: {
    shift_id: 'demo-shift-closed',
    shift_code: 'CA-0004',
    shift_type: 'SANG',
    counted_cash_vnd: 500_000,
    closed_by_name_snapshot: 'Quản trị viên',
    closed_at: '2026-12-02T06:55:00Z',
  },
  recent_shifts: [],
};

function getGreetingVn(): string {
  const hour = new Date().getHours();
  if (hour < 11) return 'Chào buổi sáng';
  if (hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

function formatDateTimeVn(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  }).format(dt);
}

function formatDayShortVn(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(5, 10);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
  }).format(dt);
}

interface TrendPoint {
  readonly label: string;
  readonly netVnd: number;
  readonly orders: number;
}

function buildDailyTrend(orders: readonly PaidOrderRecordDto[]): TrendPoint[] {
  const byDay = new Map<string, { label: string; netVnd: number; orders: number }>();
  for (const order of orders) {
    const dt = new Date(order.paid_at);
    const key = Number.isNaN(dt.getTime())
      ? order.paid_at.slice(0, 10)
      : new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Ho_Chi_Minh',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(dt);
    const net = Math.max(0, order.total_vnd - order.refunded_vnd);
    const existing = byDay.get(key);
    if (!existing) {
      byDay.set(key, { label: formatDayShortVn(order.paid_at), netVnd: net, orders: 1 });
    } else {
      existing.netVnd += net;
      existing.orders += 1;
    }
  }
  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-7)
    .map(([, v]) => v);
}

export function DesktopAdminShell({
  session,
  onSwitchToPos,
  onManageStaff,
  onOpenBackup,
  onLogout,
  demoSection,
}: DesktopAdminShellProps) {
  const isDemo = Boolean(demoSection);
  const [section, setSection] = useState<DesktopAdminSection>(demoSection ?? 'dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState<string | null>(null);
  const [sales, setSales] = useState<SalesHistorySummaryDto | null>(isDemo ? DEMO_SALES : null);
  const [shiftCtx, setShiftCtx] = useState<ShiftOpeningContextDto | null>(
    isDemo ? DEMO_SHIFT_CONTEXT : null,
  );
  const [catalog, setCatalog] = useState<LoadedCatalog | null>(null);
  const [backupHealth, setBackupHealth] = useState<BackupHealthDto | null>(null);
  const [inventoryItems, setInventoryItems] = useState<DemoInventoryItem[]>(loadDemoInventory);
  const [stockMovements, setStockMovements] =
    useState<DemoStockMovement[]>(loadDemoStockMovements);
  const [expenses, setExpenses] = useState<DemoExpenseRecord[]>(loadDemoExpenses);
  const [recipes, setRecipes] = useState<ProductRecipe[]>(loadDemoRecipes);
  const [menuSearch, setMenuSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState('all');
  const [menuCategoryFilter, setMenuCategoryFilter] = useState('ALL');

  // Filters for recent orders / orders tab
  const [orderSearch, setOrderSearch] = useState('');
  const [orderMethodFilter, setOrderMethodFilter] = useState<'ALL' | 'CASH' | 'BANK_TRANSFER_QR'>(
    'ALL',
  );
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<OrderDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Embedded modal triggers (reuse all proven SQLite dialogs!)
  const [shiftDialogOpen, setShiftDialogOpen] = useState(false);
  const [menuDialogOpen, setMenuDialogOpen] = useState(false);
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  const [approvingShiftId, setApprovingShiftId] = useState<string | null>(null);
  const [shiftReviewError, setShiftReviewError] = useState<string | null>(null);
  const [tourOpen, setTourOpen] = useState(() => {
    if (!import.meta.env.DEV || typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('demoTour') === 'admin';
  });

  const refreshAll = useCallback(async () => {
    if (isDemo) {
      setSales(DEMO_SALES);
      setShiftCtx(DEMO_SHIFT_CONTEXT);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    // Trừ kho theo công thức cho các đơn đã bán trước khi đọc số tồn (không trừ trùng).
    await applyRecipeStockConsumption().catch(() => null);
    const [salesRes, shiftRes, catalogRes, backupRes, opsRes] = await Promise.allSettled([
      getSalesHistoryFromSqlite(),
      sqliteCashShiftService.getOpeningContext
        ? sqliteCashShiftService.getOpeningContext()
        : Promise.resolve(null),
      loadCatalogFromSqlite(),
      sqliteBackupService.getHealth(),
      loadWorkspaceOpsFromSqlite(),
    ]);

    if (salesRes.status === 'fulfilled') setSales(salesRes.value);
    else setError(salesRes.reason instanceof Error ? salesRes.reason.message : 'Không thể đọc doanh thu trên máy.');

    if (shiftRes.status === 'fulfilled') setShiftCtx(shiftRes.value);
    if (catalogRes.status === 'fulfilled') setCatalog(catalogRes.value);
    if (backupRes.status === 'fulfilled') setBackupHealth(backupRes.value);
    if (opsRes.status === 'fulfilled') {
      setInventoryItems(opsRes.value.inventory);
      setStockMovements(opsRes.value.movements);
      setExpenses(opsRes.value.expenses);
      setRecipes(opsRes.value.recipes);
    }
    setLoading(false);
  }, [isDemo]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileNavOpen]);

  const handleSelectSection = useCallback((next: DesktopAdminSection) => {
    setSection(next);
    setMobileNavOpen(false);
  }, []);

  const currentSectionLabel = useMemo(
    () => NAV_ITEMS.find((item) => item.id === section)?.label ?? 'Tổng quan',
    [section],
  );

  const recentOrders = useMemo(() => sales?.recent_orders ?? [], [sales]);
  const trendPoints = useMemo(() => buildDailyTrend(recentOrders), [recentOrders]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return recentOrders.filter((o) => {
      if (orderMethodFilter !== 'ALL' && o.payment_method !== orderMethodFilter) return false;
      if (!q) return true;
      return [o.display_code, o.order_code, o.order_id].some((value) => value?.toLowerCase().includes(q));
    });
  }, [orderMethodFilter, orderSearch, recentOrders]);

  const paymentSplit = useMemo(() => {
    let cash = 0;
    let qr = 0;
    for (const o of recentOrders) {
      const net = Math.max(0, o.total_vnd - o.refunded_vnd);
      if (o.payment_method === 'CASH') cash += net;
      else qr += net;
    }
    return { cash, qr };
  }, [recentOrders]);

  const openOrderDetail = async (orderId: string) => {
    if (isDemo) return;
    setDetailLoading(true);
    try {
      setSelectedOrderDetail(await getOrderDetailFromSqlite(orderId));
    } catch {
      setSelectedOrderDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleApproveShift = async (shiftId: string) => {
    setApprovingShiftId(shiftId);
    setShiftReviewError(null);
    try {
      const reviewed = await approveShiftReview(shiftId);
      setShiftCtx((prev) =>
        prev
          ? {
              ...prev,
              recent_shifts: prev.recent_shifts.map((s) =>
                s.shift_id === reviewed.shift_id ? reviewed : s,
              ),
            }
          : prev,
      );
    } catch (err) {
      setShiftReviewError(err instanceof Error ? err.message : 'Không duyệt được ca.');
    } finally {
      setApprovingShiftId(null);
    }
  };

  const activeShift = shiftCtx?.active_shift ?? null;
  const shiftsNeedingReview = (shiftCtx?.recent_shifts ?? []).filter(
    (s) => s.needs_admin_review,
  ).length;
  const backupNeedsAttention =
    backupHealth !== null && !backupHealth.status.startsWith('BACKUP_OK');
  const lowStockCount = inventoryItems.filter(isLowStock).length;

  const menuItemsSource = useMemo(
    () => catalog?.items ?? (isDemo ? photodataMenu.items : []),
    [catalog?.items, isDemo],
  );
  const menuCategoriesSource = useMemo(
    () => catalog?.categories ?? (isDemo ? photodataMenu.categories : []),
    [catalog?.categories, isDemo],
  );
  const filteredMenuItems = useMemo(() => {
    const q = normalizeVietnameseForSearch(menuSearch);
    return menuItemsSource.filter((item) => {
      if (activeFilter !== 'all' && (item.isActive !== false) !== (activeFilter === 'active')) return false;
      if (menuCategoryFilter !== 'ALL' && item.categoryId !== menuCategoryFilter) return false;
      if (!q) return true;
      return normalizeVietnameseForSearch(item.name + ' ' + item.categoryName).includes(q);
    });
  }, [activeFilter, menuCategoryFilter, menuItemsSource, menuSearch]);

  const handleAppendPurchaseExpense = useCallback(
    (title: string, amountVnd: number, category: 'INGREDIENT' | 'CONSUMABLE') => {
      const created: DemoExpenseRecord = {
        id: `exp-inv-${Date.now()}`,
        date: new Date().toISOString().slice(0, 10),
        category,
        title,
        amountVnd,
        note: 'Tự động ghi từ phiếu nhập kho',
      };
      setExpenses((prev) => {
        const next = [created, ...prev];
        void saveWorkspaceOpsToSqlite({ expenses: next });
        return next;
      });
    },
    [],
  );

  return (
    <div className="dadmin-shell">
      <button
        type="button"
        className={`dadmin-drawer-backdrop ${mobileNavOpen ? 'is-open' : ''}`}
        aria-label="Đóng menu điều hướng"
        onClick={() => setMobileNavOpen(false)}
        tabIndex={mobileNavOpen ? 0 : -1}
      />

      <aside
        id="dadmin-sidebar-nav"
        className={`dadmin-sidebar ${mobileNavOpen ? 'is-open' : ''}`}
        aria-label="Điều hướng quản trị BrewPOS"
      >
        <div className="dadmin-brand">
          <span className="dadmin-brand__mark" aria-hidden="true">
            <BrewPosLogo size={40} />
          </span>
          <div className="dadmin-brand__text">
            <strong translate="no">BrewPOS</strong>
            <span>Quản trị cửa hàng</span>
          </div>
          <button
            type="button"
            className="dadmin-drawer-close"
            aria-label="Đóng menu điều hướng"
            onClick={() => setMobileNavOpen(false)}
          >
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="dadmin-pos-cta" data-tour="admin-pos-cta">
          <Button
            variant="primary"
            size="md"
            leadingIcon={<Store size={17} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => {
              setMobileNavOpen(false);
              onSwitchToPos();
            }}
            className="dadmin-pos-cta__btn"
          >
            Mở quầy bán hàng (POS)
          </Button>
        </div>

        <nav className="dadmin-nav" aria-label="Các khu vực quản trị">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-tour={`admin-nav-${id}`}
              className={`dadmin-nav__item ${section === id ? 'is-active' : ''}`}
              aria-current={section === id ? 'page' : undefined}
              onClick={() => handleSelectSection(id)}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="dadmin-sidebar-footer">
          <div className="dadmin-sys-card">
            <div className="dadmin-sys-card__head">
              <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>Dữ liệu trên máy</span>
            </div>
            <p>
              {activeShift
                ? `Đang mở ${activeShift.shift.shift_code || 'ca'} · ${activeShift.shift.current_staff_name_snapshot || 'Nhân viên'}`
                : 'Chưa có ca tiền mặt đang mở'}
            </p>
          </div>
          {activeShift && (
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<Banknote size={15} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => {
                setMobileNavOpen(false);
                setShiftDialogOpen(true);
              }}
              className="dadmin-logout-btn"
            >
              Kết ca
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<LogOut size={15} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => {
              setMobileNavOpen(false);
              onLogout();
            }}
            className="dadmin-logout-btn"
          >
            Khóa phiên / Đăng xuất
          </Button>
        </div>
      </aside>

      <div className="dadmin-workspace">
        <header className="dadmin-topbar">
          <div className="dadmin-topbar__mobile-row">
            <button
              type="button"
              className="dadmin-menu-toggle"
              aria-label="Mở menu điều hướng"
              aria-expanded={mobileNavOpen}
              aria-controls="dadmin-sidebar-nav"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu size={20} strokeWidth={1.75} aria-hidden="true" />
              <span>Menu</span>
            </button>
            <span className="dadmin-topbar__section">{currentSectionLabel}</span>
          </div>

          <div className="dadmin-topbar__left">
            <div className="dadmin-search-box">
              <Search size={16} strokeWidth={1.75} aria-hidden="true" />
              <input
                type="search"
                aria-label="Tìm mã đơn hàng"
                placeholder="Tìm mã đơn hàng…"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                onFocus={() => {
                  if (section !== 'dashboard' && section !== 'orders') setSection('orders');
                }}
              />
            </div>
          </div>

          <div className="dadmin-topbar__right">
            {!activeShift && (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<Banknote size={15} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => setShiftDialogOpen(true)}
              >
                Mở ca tiền mặt
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              leadingIcon={<HelpCircle size={15} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => setTourOpen(true)}
            >
              Hướng dẫn
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={loading}
              leadingIcon={<RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => void refreshAll()}
            >
              Làm mới
            </Button>
            <div className="dadmin-user-pill">
              <span className="dadmin-user-pill__avatar" aria-hidden="true">
                {session.display_name.slice(0, 1).toUpperCase()}
              </span>
              <div>
                <strong>{session.display_name}</strong>
                <span>Quản trị viên</span>
              </div>
            </div>
          </div>
        </header>

        <main className="dadmin-content">
          {error && <Alert variant="error" title="Lỗi đọc dữ liệu bán hàng" message={error} />}

          {section === 'dashboard' && (
            <div className="dadmin-stack">
              <div className="dadmin-hero">
                <div>
                  <h1>
                    {getGreetingVn()}, {session.display_name}
                  </h1>
                </div>
                <Badge variant="neutral">Dữ liệu trên máy</Badge>
              </div>

              {/* 4 KPI CARDS */}
              <div className="dadmin-kpi-grid">
                <button
                  type="button"
                  className="dadmin-kpi-card"
                  onClick={() => setSection('orders')}
                >
                  <div className="dadmin-kpi-card__top">
                    <span className="dadmin-kpi-icon dadmin-kpi-icon--sage">
                      <Wallet size={20} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
                  </div>
                  <strong className="tabular-nums">
                    {formatVnd(sales?.today_net_sales_vnd ?? 0)}
                  </strong>
                  <span className="dadmin-kpi-card__title">Doanh thu thuần hôm nay</span>
                  <small>
                    Gộp {formatVnd(sales?.today_gross_sales_vnd ?? 0)} − Hoàn{' '}
                    {formatVnd(sales?.today_refunds_vnd ?? 0)}
                  </small>
                </button>

                <button
                  type="button"
                  className="dadmin-kpi-card"
                  onClick={() => setSection('orders')}
                >
                  <div className="dadmin-kpi-card__top">
                    <span className="dadmin-kpi-icon dadmin-kpi-icon--butter">
                      <ShoppingBag size={20} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
                  </div>
                  <strong className="tabular-nums">{sales?.today_order_count ?? 0} đơn</strong>
                  <span className="dadmin-kpi-card__title">
                    Đơn hoàn thành · TB{' '}
                    {formatVnd(
                      sales && sales.today_order_count > 0
                        ? Math.round(sales.today_net_sales_vnd / sales.today_order_count)
                        : 0,
                    )}
                    /đơn
                  </span>
                  <small>
                    Tổng doanh thu tích lũy: {formatVnd(sales?.all_time_net_sales_vnd ?? 0)}
                  </small>
                </button>

                <button
                  type="button"
                  className="dadmin-kpi-card"
                  onClick={() => setSection('shifts')}
                >
                  <div className="dadmin-kpi-card__top">
                    <span className="dadmin-kpi-icon dadmin-kpi-icon--lavender">
                      <Clock size={20} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <Badge variant={activeShift ? 'success' : 'warning'}>
                      {activeShift ? 'Đang mở' : 'Chưa mở'}
                    </Badge>
                  </div>
                  <strong>
                    {activeShift
                      ? `${activeShift.shift.shift_code || 'CA'} · ${
                          activeShift.shift.current_staff_name_snapshot || 'Đang trực'
                        }`
                      : 'Chưa mở ca'}
                  </strong>
                  <span className="dadmin-kpi-card__title">Ca bán hàng hiện tại</span>
                  <small>
                    {activeShift
                      ? `Kỳ vọng két ${formatVnd(activeShift.expected_cash_vnd)} · QR ${formatVnd(activeShift.confirmed_qr_vnd)}`
                      : 'Bấm Mở ca tiền mặt để bắt đầu theo dõi két'}
                  </small>
                </button>

                <button
                  type="button"
                  className="dadmin-kpi-card"
                  onClick={() => setSection('costs')}
                >
                  <div className="dadmin-kpi-card__top">
                    <span className="dadmin-kpi-icon dadmin-kpi-icon--coffee">
                      <FileSpreadsheet size={20} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                  </div>
                  <strong className="tabular-nums">
                    {formatVnd(paymentSplit.cash)} / {formatVnd(paymentSplit.qr)}
                  </strong>
                  <span className="dadmin-kpi-card__title">Tiền mặt / Chuyển khoản QR</span>
                  <small>Trên {recentOrders.length} đơn gần nhất</small>
                </button>
              </div>

              {/* COFFEE CRUSH BENTO ROW 1: TREND + PAYMENT DONUT */}
              <div className="dadmin-two-col">
                <section className="dadmin-card" aria-labelledby="trend-heading">
                  <div className="dadmin-card__head">
                    <div>
                      <h2 id="trend-heading">Xu hướng doanh thu (7 ngày gần nhất)</h2>
                      <p>Tính từ đơn đã thanh toán đã trừ hoàn tiền</p>
                    </div>
                  </div>
                  <RevenueAreaChart points={trendPoints} />
                </section>

                <section className="dadmin-card" aria-labelledby="payment-split-heading">
                  <div className="dadmin-card__head">
                    <div>
                      <h2 id="payment-split-heading">Tỷ trọng thanh toán</h2>
                      <p>Tiền mặt và Chuyển khoản QR từ dữ liệu thật</p>
                    </div>
                  </div>
                  <PaymentDonutChart cashVnd={paymentSplit.cash} qrVnd={paymentSplit.qr} />
                </section>
              </div>

              {/* COFFEE CRUSH BENTO ROW 2: HOURLY SALES + CATEGORY MIX + ALERTS */}
              <div className="dadmin-two-col">
                <section className="dadmin-card" aria-labelledby="hourly-heading">
                  <div className="dadmin-card__head">
                    <div>
                      <h2 id="hourly-heading">Doanh thu theo khung giờ</h2>
                      <p>Phân bổ khung giờ cao điểm (07:00 – 22:00)</p>
                    </div>
                  </div>
                  <HourlySalesBarChart orders={recentOrders} />
                </section>

                <section className="dadmin-card" aria-labelledby="best-sellers-heading">
                  <div className="dadmin-card__head">
                    <div>
                      <h2 id="best-sellers-heading">Món bán chạy hôm nay</h2>
                      <p>5 món có số lượng bán cao nhất trong ngày, trước hoàn tiền.</p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setSection('menu')}>
                      Xem thực đơn
                    </Button>
                  </div>
                  <BestSellersCard
                    products={sales?.today_best_sellers ?? []}
                    items={catalog?.items ?? []}
                  />
                </section>
              </div>

              {/* OPERATIONAL ALERTS ROW */}
              <section className="dadmin-card" aria-labelledby="alerts-heading">
                <div className="dadmin-card__head">
                  <div>
                    <h2 id="alerts-heading">Cảnh báo vận hành</h2>
                    <p>Kiểm tra nhanh ca két, sao lưu và nguyên liệu</p>
                  </div>
                </div>

                <div className="dadmin-alert-list">
                  <div className="dadmin-alert-item">
                    <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
                    <div>
                      <strong>
                        {shiftsNeedingReview > 0
                          ? `${shiftsNeedingReview} ca có chênh lệch chờ duyệt`
                          : activeShift
                            ? `Ca ${activeShift.shift.shift_code || 'hiện tại'} đang hoạt động`
                            : 'Chưa mở ca bán hàng'}
                      </strong>
                      <p>
                        {activeShift
                          ? `Quỹ đầu ca ${formatVnd(activeShift.shift.opening_float_vnd)} · Bấm Đóng ca để kiểm đếm 9 mệnh giá VND.`
                          : 'Mở ca tiền mặt trước khi thu tiền tại quầy.'}
                      </p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setShiftDialogOpen(true)}>
                      {activeShift ? 'Đóng ca' : 'Mở ca'}
                    </Button>
                  </div>

                  <div className="dadmin-alert-item">
                    <DatabaseBackup size={18} strokeWidth={1.75} aria-hidden="true" />
                    <div>
                      <strong>
                        {backupNeedsAttention ? 'Cần kiểm tra sao lưu dữ liệu' : 'Sao lưu dữ liệu trên máy'}
                      </strong>
                      <p>
                        {backupHealth?.destination
                          ? `Đích: ${backupHealth.destination}`
                          : 'Nên cấu hình thư mục sao lưu sang ổ đĩa/USB riêng để an toàn.'}
                      </p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={onOpenBackup}>
                      Sao lưu
                    </Button>
                  </div>

                  <div className="dadmin-alert-item">
                    <Package size={18} strokeWidth={1.75} aria-hidden="true" />
                    <div>
                      <strong>
                        {lowStockCount > 0
                          ? `${lowStockCount} nguyên liệu sắp hết tồn kho`
                          : 'Kho nguyên liệu đang đủ tồn'}
                      </strong>
                      <p>
                        Theo dõi tồn tối thiểu, lập phiếu nhập/xuất dùng và tự ghi sang sổ chi phí.
                      </p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => setSection('inventory')}>
                      Nhập kho
                    </Button>
                  </div>
                </div>
              </section>

              {/* RECENT ORDERS ROW */}
              <section className="dadmin-card" aria-labelledby="recent-orders-heading">
                <div className="dadmin-card__head">
                  <div>
                    <h2 id="recent-orders-heading">Đơn hàng gần đây</h2>
                    <p>Hiển thị {filteredOrders.length} đơn đã thanh toán gần nhất</p>
                  </div>
                  <div className="dadmin-inline-actions">
                    <select
                      aria-label="Lọc phương thức thanh toán"
                      className="dadmin-select"
                      value={orderMethodFilter}
                      onChange={(e) =>
                        setOrderMethodFilter(
                          e.target.value as 'ALL' | 'CASH' | 'BANK_TRANSFER_QR',
                        )
                      }
                    >
                      <option value="ALL">Tất cả thanh toán</option>
                      <option value="CASH">Tiền mặt</option>
                      <option value="BANK_TRANSFER_QR">Chuyển khoản QR</option>
                    </select>
                    <Button variant="secondary" size="sm" onClick={() => setRefundDialogOpen(true)}>
                      Quản lý hoàn tiền
                    </Button>
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <p className="dadmin-empty-text">Chưa có đơn hàng phù hợp.</p>
                ) : (
                  <>
                    {shiftReviewError && (
                      <Alert variant="error" title="Chưa duyệt được ca" message={shiftReviewError} />
                    )}
                    <p className="dadmin-table-hint">Kéo ngang để xem đầy đủ các cột</p>
                    <div
                      className="dadmin-table-wrap"
                      role="region"
                      aria-label="Bảng đơn hàng gần đây"
                      tabIndex={0}
                    >
                      <table className="dadmin-table">
                      <thead>
                        <tr>
                          <th scope="col">Mã đơn</th>
                          <th scope="col">Thời gian</th>
                          <th scope="col">Phương thức</th>
                          <th scope="col" className="is-num">SL món</th>
                          <th scope="col" className="is-num">Tổng tiền</th>
                          <th scope="col">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredOrders.slice(0, 8).map((order) => (
                          <tr key={order.order_id}>
                            <td>
                              <strong>{order.display_code ?? order.order_code}</strong>
                            </td>
                            <td className="tabular-nums">{formatDateTimeVn(order.paid_at)}</td>
                            <td>
                              {order.payment_method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản QR'}
                            </td>
                            <td className="is-num tabular-nums">{order.total_quantity}</td>
                            <td className="is-num tabular-nums">{formatVnd(order.total_vnd)}</td>
                            <td>
                              <Badge variant={order.refunded_vnd > 0 ? 'warning' : 'success'}>
                                {order.refunded_vnd > 0 ? 'Có hoàn tiền' : 'Đã thanh toán'}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}

          {section === 'orders' && (
            <div className="dadmin-stack">
              <div className="dadmin-hero">
                <div>
                  <h1>Đơn hàng & Hoàn tiền</h1>
                  <p>Tra cứu hóa đơn trên máy, xem chi tiết món và xử lý hoàn tiền bù trừ.</p>
                </div>
                <Button variant="primary" size="md" onClick={() => setRefundDialogOpen(true)}>
                  Mở hộp thoại Hoàn tiền
                </Button>
              </div>

              <div className="dadmin-two-col">
                <section className="dadmin-card">
                  <div className="dadmin-card__head">
                    <h2>Danh sách đơn ({filteredOrders.length})</h2>
                    <select
                      aria-label="Lọc phương thức"
                      className="dadmin-select"
                      value={orderMethodFilter}
                      onChange={(e) =>
                        setOrderMethodFilter(
                          e.target.value as 'ALL' | 'CASH' | 'BANK_TRANSFER_QR',
                        )
                      }
                    >
                      <option value="ALL">Tất cả phương thức</option>
                      <option value="CASH">Tiền mặt</option>
                      <option value="BANK_TRANSFER_QR">Chuyển khoản QR</option>
                    </select>
                  </div>
                  {filteredOrders.length === 0 ? (
                    <p className="dadmin-empty-text">Không có đơn hàng nào phù hợp.</p>
                  ) : (
                    <>
                      <p className="dadmin-table-hint">Kéo ngang để xem đầy đủ các cột</p>
                      <div
                        className="dadmin-table-wrap"
                        role="region"
                        aria-label="Bảng danh sách đơn hàng"
                        tabIndex={0}
                      >
                        <table className="dadmin-table">
                        <thead>
                          <tr>
                            <th scope="col">Mã đơn</th>
                            <th scope="col">Giờ thanh toán</th>
                            <th scope="col">Phương thức</th>
                            <th scope="col" className="is-num">Tổng tiền</th>
                            <th scope="col">Chi tiết</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredOrders.map((order, index) => (
                            <Fragment key={order.order_id}>
                              {order.order_day && order.order_day !== filteredOrders[index - 1]?.order_day && (
                                <tr><th colSpan={5}>{order.order_day}</th></tr>
                              )}
                            <tr>
                              <td>
                                <strong>{order.display_code ?? order.order_code}</strong>
                              </td>
                              <td className="tabular-nums">{formatDateTimeVn(order.paid_at)}</td>
                              <td>{order.payment_method === 'CASH' ? 'Tiền mặt' : 'QR xác nhận'}</td>
                              <td className="is-num tabular-nums">{formatVnd(order.total_vnd)}</td>
                              <td>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void openOrderDetail(order.order_id)}
                                >
                                  Xem bill
                                </Button>
                              </td>
                            </tr>
                            </Fragment>
                          ))}
                        </tbody>
                      </table>
                      </div>
                    </>
                  )}
                </section>

                <section className="dadmin-card">
                  <div className="dadmin-card__head">
                    <h2>Chi tiết hóa đơn</h2>
                  </div>
                  {detailLoading ? (
                    <p className="dadmin-empty-text">Đang tải chi tiết hóa đơn…</p>
                  ) : !selectedOrderDetail ? (
                    <p className="dadmin-empty-text">
                      Chọn "Xem bill" ở một đơn bên trái để kiểm tra danh sách món, topping và giá tại thời điểm bán.
                    </p>
                  ) : (
                    <div className="dadmin-stack">
                      <p>
                        <strong>{selectedOrderDetail.display_code ?? selectedOrderDetail.order_code}</strong> · Tổng{' '}
                        <strong className="tabular-nums">
                          {formatVnd(selectedOrderDetail.total_vnd)}
                        </strong>
                      </p>
                      <ul className="dadmin-bill-lines">
                        {selectedOrderDetail.lines.map((line) => (
                          <li key={line.order_line_id}>
                            <span>
                              {line.quantity}× {line.product_name_snapshot}
                              {line.size_label_snapshot ? ` (${line.size_label_snapshot})` : ''}
                            </span>
                            <strong className="tabular-nums">
                              {formatVnd(line.line_total_vnd)}
                            </strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {section === 'shifts' && (
            <div className="dadmin-stack">
              <div className="dadmin-hero">
                <div>
                  <h1>Ca làm việc & Nhân viên</h1>
                  <p>Theo dõi ca tiền mặt, đóng ca đếm mệnh giá và quản lý tài khoản nhân viên POS.</p>
                </div>
                <div className="dadmin-inline-actions">
                  <Button
                    variant="secondary"
                    size="md"
                    leadingIcon={<Users size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={onManageStaff}
                  >
                    Quản lý nhân viên POS
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    leadingIcon={<Banknote size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={() => setShiftDialogOpen(true)}
                  >
                    {activeShift ? 'Đóng ca / Kiểm đếm 3 cột' : 'Mở ca tiền mặt'}
                  </Button>
                </div>
              </div>

              <section className="dadmin-card">
                <div className="dadmin-card__head">
                  <h2>Lịch sử ca gần nhất</h2>
                </div>
                {(shiftCtx?.recent_shifts?.length ?? 0) === 0 ? (
                  <p className="dadmin-empty-text">
                    {activeShift
                      ? `Đang mở ca ${activeShift.shift.shift_code || ''} (${formatShiftTypeLabel(
                          activeShift.shift.shift_type ?? 'KHAC',
                        )}) · Người trực: ${
                          activeShift.shift.current_staff_name_snapshot || 'Quản trị viên'
                        }. Bấm "Đóng ca / Kiểm đếm 3 cột" để đối soát két.`
                      : 'Chưa có lịch sử ca nào.'}
                  </p>
                ) : (
                  <>
                    <p className="dadmin-table-hint">Kéo ngang để xem đầy đủ các cột</p>
                    <div
                      className="dadmin-table-wrap"
                      role="region"
                      aria-label="Bảng lịch sử ca làm việc"
                      tabIndex={0}
                    >
                      <table className="dadmin-table dadmin-shift-table">
                      <thead>
                        <tr>
                          <th scope="col">Mã ca</th>
                          <th scope="col">Người trực ca</th>
                          <th scope="col" className="is-num">Đầu ca</th>
                          <th scope="col" className="is-num">Cuối ca</th>
                          <th scope="col" className="is-num">Tiền chênh lệch</th>
                          <th scope="col">Ghi chú</th>
                          <th scope="col">Người bàn giao</th>
                          <th scope="col">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shiftCtx!.recent_shifts.map((s) => (
                          <tr key={s.shift_id}>
                            <td>
                              <strong>
                                {s.shift_code || s.shift_id.slice(0, 8)} ·{' '}
                                {formatShiftTypeLabel(s.shift_type ?? 'KHAC')}
                              </strong>
                            </td>
                            <td>{s.current_staff_name_snapshot || s.opened_by_name_snapshot || 'Ca cũ'}</td>
                            <td className="is-num tabular-nums">{formatVnd(s.opening_float_vnd)}</td>
                            <td className="is-num tabular-nums">
                              {s.counted_cash_vnd == null ? '—' : formatVnd(s.counted_cash_vnd)}
                            </td>
                            <td className="is-num tabular-nums">
                              {s.variance_vnd == null ? '—' : formatVnd(s.variance_vnd)}
                            </td>
                            <td>
                              {s.close_note?.trim() || s.opening_note?.trim() || '—'}
                            </td>
                            <td>
                              {s.closed_by_name_snapshot || '—'}
                            </td>
                            <td>
                              <div className="dadmin-shift-status">
                              <Badge
                                variant={
                                  s.needs_admin_review
                                    ? 'warning'
                                    : s.status === 'SHIFT_OPEN'
                                      ? 'success'
                                      : 'neutral'
                                }
                              >
                                {s.needs_admin_review
                                  ? 'Cần Admin duyệt'
                                  : s.reviewed_at
                                    ? 'Đã duyệt'
                                    : s.status === 'SHIFT_OPEN'
                                      ? 'Đang mở'
                                      : 'Đã chốt'}
                              </Badge>
                              {s.needs_admin_review && (
                                <Button
                                  size="sm"
                                  variant="primary"
                                  loading={approvingShiftId === s.shift_id}
                                  disabled={approvingShiftId !== null}
                                  onClick={() => void handleApproveShift(s.shift_id)}
                                  aria-label={`Duyệt chênh lệch ca ${s.shift_code || s.shift_id.slice(0, 8)}`}
                                  leadingIcon={<CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />}
                                >
                                  Duyệt
                                </Button>
                              )}
                              {s.reviewed_by_name && (
                                <span className="dadmin-shift-status__by">bởi {s.reviewed_by_name}</span>
                              )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}

          {section === 'menu' && (
            <div className="dadmin-stack">
              <div className="dadmin-hero">
                <div>
                  <h1>Quản lý Thực đơn</h1>
                  <p>
                    Hiện có {menuItemsSource.length} món thuộc{' '}
                    {menuCategoriesSource.length} nhóm trên máy.
                  </p>
                </div>
                <Button
                  variant="primary"
                  size="md"
                  leadingIcon={<BookOpen size={16} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={() => setMenuDialogOpen(true)}
                >
                  Thêm / Chỉnh sửa món
                </Button>
              </div>
              <section className="dadmin-card">
                <div className="dadmin-card__head">
                  <h2>Danh sách món ({filteredMenuItems.length})</h2>
                  <div className="dadmin-inline-actions">
                    <div className="dadmin-search-box dadmin-search-box--sm">
                      <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                      <input
                        type="search"
                        aria-label="Tìm tên món"
                        placeholder="Tìm tên món…"
                        value={menuSearch}
                        onChange={(e) => setMenuSearch(e.target.value)}
                      />
                    </div>
                    <select
                      aria-label="Lọc trạng thái kinh doanh"
                      className="dadmin-select"
                      value={activeFilter}
                      onChange={(e) => setActiveFilter(e.target.value)}
                    >
                      <option value="all">Tất cả trạng thái</option>
                      <option value="active">Đang kinh doanh</option>
                      <option value="inactive">Ngừng bán</option>
                    </select>
                    <select
                      aria-label="Lọc nhóm món"
                      className="dadmin-select"
                      value={menuCategoryFilter}
                      onChange={(e) => setMenuCategoryFilter(e.target.value)}
                    >
                      <option value="ALL">Tất cả nhóm</option>
                      {menuCategoriesSource.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name} ({cat.count})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <p className="dadmin-table-hint">Kéo ngang để xem đầy đủ các cột</p>
                <div
                  className="dadmin-table-wrap"
                  role="region"
                  aria-label="Bảng danh sách món"
                  tabIndex={0}
                >
                  <table className="dadmin-table">
                    <thead>
                      <tr>
                        <th scope="col">Món</th>
                        <th scope="col">Nhóm</th>
                        <th scope="col" className="is-num">Giá gốc (Size M)</th>
                        <th scope="col">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMenuItems.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <div className="dadmin-menu-cell">
                              <img
                                src={item.imageSrc}
                                alt=""
                                className="dadmin-menu-thumb"
                                loading="lazy"
                              />
                              <strong>{item.name}</strong>
                            </div>
                          </td>
                          <td>{item.categoryName}</td>
                          <td className="is-num tabular-nums">{formatVnd(item.priceVnd)}</td>
                          <td>
                            <Badge variant={item.isActive === false || item.isAvailable === false ? 'warning' : 'success'}>
                              {item.isActive === false ? 'Ngừng bán' : item.isAvailable === false ? 'Hết hàng' : 'Đang bán'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {section === 'loyalty' && <AdminLoyaltyRulesPanel />}
          {section === 'loyalty-customers' && <AdminLoyaltyCustomersPanel key={session.staff_id} />}

          {section === 'inventory' && (
            <AdminInventoryPanel
              items={inventoryItems}
              movements={stockMovements}
              onChange={(nextItems, nextMovements) => {
                setInventoryItems(nextItems);
                setStockMovements(nextMovements);
                void saveWorkspaceOpsToSqlite({
                  inventory: nextItems,
                  movements: nextMovements,
                });
              }}
              onCreatePurchaseExpense={handleAppendPurchaseExpense}
              recipes={recipes}
              products={catalog?.items ?? photodataMenu.items}
            />
          )}

          {section === 'recipes' && (
            <AdminRecipesPanel
              products={catalog?.items ?? photodataMenu.items}
              items={inventoryItems}
              recipes={recipes}
              onChange={(nextRecipes, nextItems) => {
                setRecipes(nextRecipes);
                if (nextItems) setInventoryItems(nextItems);
                void saveWorkspaceOpsToSqlite({
                  recipes: nextRecipes,
                  ...(nextItems ? { inventory: nextItems } : {}),
                });
              }}
            />
          )}

          {section === 'costs' && (
            <AdminExpensesPanel
              netSalesVnd={sales?.all_time_net_sales_vnd ?? 0}
              todayNetSalesVnd={sales?.today_net_sales_vnd ?? 0}
              expenses={expenses}
              onChange={(nextExpenses) => {
                setExpenses(nextExpenses);
                void saveWorkspaceOpsToSqlite({ expenses: nextExpenses });
              }}
            />
          )}

          {section === 'settings' && (
            <div className="dadmin-stack">
              <div className="dadmin-hero">
                <div>
                  <h1>Cài đặt & Sao lưu</h1>
                </div>
              </div>
              <LaunchAtStartupCard variant="admin" idPrefix="admin" />
              <CloudSyncPanel />
              {!isDemo && <WorkspaceSamplesPanel rows={{ inventory: inventoryItems, movements: stockMovements, expenses }} onRefresh={refreshAll} />}
              <div className="dadmin-settings-grid">
                <section className="dadmin-card">
                  <h2>Cửa hàng & Ngân hàng</h2>
                  <Button
                    variant="primary"
                    size="md"
                    leadingIcon={<Settings size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={() => setSettingsDialogOpen(true)}
                  >
                    Mở Cài đặt cửa hàng
                  </Button>
                </section>

                <section className="dadmin-card">
                  <h2>Máy in hóa đơn</h2>
                  <Button
                    variant="secondary"
                    size="md"
                    leadingIcon={<Printer size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={() => setPrintDialogOpen(true)}
                  >
                    Mở Hàng đợi in bill
                  </Button>
                </section>

                <section className="dadmin-card">
                  <h2>Sao lưu & Phục hồi</h2>
                  <Button
                    variant="secondary"
                    size="md"
                    leadingIcon={<DatabaseBackup size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={onOpenBackup}
                  >
                    Mở Sao lưu & Phục hồi
                  </Button>
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      <CashShiftDialog
        open={shiftDialogOpen}
        onClose={() => {
          setShiftDialogOpen(false);
          void refreshAll();
        }}
        canManageCash
        demoSummary={isDemo ? DEMO_SHIFT_CONTEXT.active_shift : null}
      />
      <MenuManagerDialog
        open={menuDialogOpen}
        categories={catalog?.categories ?? []}
        items={catalog?.items ?? []}
        onClose={() => {
          setMenuDialogOpen(false);
          void refreshAll();
        }}
        onCatalogChanged={() => void refreshAll()}
      />
      <StoreSettingsDialog
        open={settingsDialogOpen}
        onClose={() => setSettingsDialogOpen(false)}
      />
      <PrintQueueDialog open={printDialogOpen} onClose={() => setPrintDialogOpen(false)} />
      <SalesHistoryDialog
        open={refundDialogOpen}
        isAdmin
        onClose={() => {
          setRefundDialogOpen(false);
          void refreshAll();
        }}
      />
      <ProductTour
        open={tourOpen}
        steps={ADMIN_TOUR_STEPS}
        tourTitle="Hướng dẫn Quản trị"
        onClose={() => setTourOpen(false)}
      />
    </div>
  );
}
