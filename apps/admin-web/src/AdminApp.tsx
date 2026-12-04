import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Coffee,
  Eye,
  EyeOff,
  Gift,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Package,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { clearSessionToken, readSessionToken, saveSessionToken, verifyAdminToken, type AdminConfig } from './api';
import { CostsAndProfitPanel } from './CostsAndProfitPanel';
import { IngredientsPanel } from './IngredientsPanel';
import { MenuManager } from './MenuManager';
import { OrderHistory } from './OrderHistory';
import { OverviewPanel, type AdminNavTarget } from './OverviewPanel';
import { RevenueDashboard } from './RevenueDashboard';
import { ShiftsAndStaffPanel } from './ShiftsAndStaffPanel';
import { TablesManager } from './TablesManager';
import { PromotionDraftsPanel } from './PromotionDraftsPanel';

type Section = AdminNavTarget;

const NAV: readonly { id: Section; label: string; subtitle: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Tổng quan', subtitle: 'Doanh thu, ca mở, chi phí & lợi nhuận tạm tính', icon: LayoutDashboard },
  { id: 'orders', label: 'Đơn hàng', subtitle: 'Tra cứu hóa đơn, hoàn tiền & lịch sử sự kiện', icon: ReceiptText },
  { id: 'shifts', label: 'Ca & nhân viên', subtitle: 'Lịch ca, chênh lệch két, bàn giao & phân quyền', icon: Users },
  { id: 'menu', label: 'Thực đơn', subtitle: 'Danh mục, món, biến thể & phiên bản đồng bộ POS', icon: BookOpen },
  { id: 'tables', label: 'Quản lý bàn', subtitle: 'Mã bàn, tên bàn, thứ tự & bật/tắt chọn bàn trên POS', icon: LayoutGrid },
  { id: 'ingredients', label: 'Nguyên liệu', subtitle: 'Hóa đơn mua từ bảng chi phí mẫu (Bản nháp · chưa tính COGS)', icon: Package },
  { id: 'promotions', label: 'Ưu đãi', subtitle: 'Mã giảm giá nháp và trạng thái tích điểm', icon: Gift },
  { id: 'costs', label: 'Chi phí & lợi nhuận', subtitle: 'Nguyên liệu, tiêu hao, tài sản nhiều kỳ, lương cột J & sổ cái', icon: Wallet },
  { id: 'sync', label: 'Đồng bộ & sao lưu', subtitle: 'Hàng đợi thiết bị, cảnh báo stale & tình trạng sao lưu', icon: RefreshCw },
];

function readDemoAdminSection(): Section | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('demoAdmin');
  if (
    param === 'overview' ||
    param === 'orders' ||
    param === 'shifts' ||
    param === 'menu' ||
    param === 'tables' ||
    param === 'ingredients' ||
    param === 'promotions' ||
    param === 'costs' ||
    param === 'sync'
  ) {
    return param;
  }
  return null;
}

function Login({ onAuthorized }: { onAuthorized: (token: string, config: AdminConfig) => void }) {
  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const token = code.trim();
      const config = await verifyAdminToken(token);
      saveSessionToken(token);
      setCode('');
      setShowCode(false);
      onAuthorized(token, config);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể xác thực. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="admin-login-layout">
      <div className="admin-login-brand" translate="no">
        <Coffee size={24} strokeWidth={1.75} aria-hidden="true" />
        <span>BrewPOS</span>
      </div>
      <section className="admin-login-panel" aria-labelledby="login-heading">
        <div className="admin-login-symbol">
          <ShieldCheck size={24} strokeWidth={1.75} aria-hidden="true" />
        </div>
        <h1 id="login-heading">Đăng nhập quản trị</h1>
        <p>Nhập mã truy cập Admin để vào trang quản lý.</p>
        <form onSubmit={submit}>
          <label htmlFor="admin-code">Mã truy cập Admin</label>
          <div className="admin-secret-row">
            <input
              id="admin-code"
              name="adminAccessCode"
              type={showCode ? 'text' : 'password'}
              value={code}
              placeholder="Nhập mã truy cập Admin…"
              onChange={(event) => setCode(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              required
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'admin-login-error' : undefined}
            />
            <button
              type="button"
              className="admin-secret-toggle"
              aria-label={showCode ? 'Ẩn mã truy cập' : 'Hiện mã truy cập'}
              aria-pressed={showCode}
              disabled={loading}
              onClick={() => setShowCode((v) => !v)}
            >
              {showCode ? (
                <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>
          {error && (
            <p className="admin-form-error" id="admin-login-error" role="alert">
              <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
              {error}
            </p>
          )}
          <button className="admin-primary-button" type="submit" disabled={loading || code.trim().length === 0}>
            {loading ? 'Đang xác thực…' : 'Đăng nhập'}
          </button>
        </form>
        <p className="admin-login-note">
          Phiên hiện tại chỉ phục vụ phát triển và thử nghiệm. Không dùng mã truy cập trên máy công cộng.
        </p>
      </section>
    </main>
  );
}

export function AdminApp() {
  const demoInitial = readDemoAdminSection();
  const isDemoMode = demoInitial !== null;
  const [config, setConfig] = useState<AdminConfig | null>(
    isDemoMode ? { mode: 'development', cloud_sync_enabled: false } : null,
  );
  const [sessionState, setSessionState] = useState<'checking' | 'signed_out' | 'signed_in'>(
    isDemoMode ? 'signed_in' : 'checking',
  );
  const [section, setSection] = useState<Section>(demoInitial ?? 'overview');
  const [navOpen, setNavOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (navOpen) navRef.current?.querySelector('button')?.focus();
  }, [navOpen]);

  function closeNav() {
    setNavOpen(false);
    if (navOpen) menuButtonRef.current?.focus();
  }

  function handleNavKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      closeNav();
      return;
    }
    if (event.key !== 'Tab' || !navOpen) return;
    const buttons = [...(navRef.current?.querySelectorAll('button') ?? [])];
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first && last) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last && first) {
      event.preventDefault();
      first.focus();
    }
  }

  useEffect(() => {
    if (isDemoMode) return;
    const token = readSessionToken();
    if (!token) {
      setSessionState('signed_out');
      return;
    }
    let active = true;
    verifyAdminToken(token)
      .then((loaded) => {
        if (active) {
          setConfig(loaded);
          setSessionState('signed_in');
        }
      })
      .catch(() => {
        if (active) {
          clearSessionToken();
          setSessionState('signed_out');
        }
      });
    return () => {
      active = false;
    };
  }, [isDemoMode]);

  function logout() {
    clearSessionToken();
    setConfig(null);
    setSessionState('signed_out');
    setSection('overview');
    setNavOpen(false);
  }

  if (sessionState === 'checking') {
    return (
      <main className="admin-loading" aria-busy="true">
        Đang kiểm tra phiên…
      </main>
    );
  }
  if (sessionState === 'signed_out') {
    return (
      <Login
        onAuthorized={(_token, loaded) => {
          setConfig(loaded);
          setSessionState('signed_in');
        }}
      />
    );
  }

  const activeNav = NAV.find((item) => item.id === section) ?? {
    id: 'overview' as const,
    label: 'Tổng quan',
    subtitle: 'Doanh thu, ca mở, chi phí & lợi nhuận tạm tính',
    icon: LayoutDashboard,
  };

  return (
    <div className="admin-shell">
      <a className="admin-skip" href="#admin-main">
        Bỏ qua điều hướng
      </a>
      <aside
        ref={navRef}
        onKeyDown={handleNavKeys}
        className={`admin-sidebar ${navOpen ? 'admin-sidebar--open' : ''}`}
        aria-label="Điều hướng quản trị"
      >
        <div className="admin-sidebar-heading">
          <Coffee size={22} strokeWidth={1.75} aria-hidden="true" />
          <strong translate="no">BrewPOS</strong>
          <span>Quản trị</span>
        </div>
        <nav aria-label="Các mục quản trị">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? 'page' : undefined}
              onClick={() => {
                setSection(id);
                closeNav();
              }}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-bottom">
          <ShieldCheck size={17} strokeWidth={1.75} aria-hidden="true" />
          {isDemoMode ? 'Chế độ dữ liệu mẫu UI' : 'Phiên Admin đã xác thực'}
        </div>
      </aside>
      {navOpen && <button type="button" className="admin-nav-scrim" aria-label="Đóng điều hướng" onClick={closeNav} />}
      <div className="admin-workspace">
        <header className="admin-topbar">
          <button
            ref={menuButtonRef}
            type="button"
            className="admin-menu-button"
            aria-label={navOpen ? 'Đóng menu' : 'Mở menu'}
            aria-expanded={navOpen}
            onClick={() => setNavOpen((value) => !value)}
          >
            {navOpen ? <X size={20} strokeWidth={1.75} aria-hidden="true" /> : <Menu size={20} strokeWidth={1.75} aria-hidden="true" />}
          </button>
          <span className="admin-topbar-title">{activeNav.label}</span>
          <span className="admin-session-indicator">
            <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
            {isDemoMode ? 'Dữ liệu mẫu kiểm thử' : 'Đã xác thực'}
          </span>
          <button type="button" className="admin-logout" onClick={logout}>
            <LogOut size={17} strokeWidth={1.75} aria-hidden="true" />
            Đăng xuất
          </button>
        </header>
        <main id="admin-main" className="admin-content" tabIndex={-1}>
          <div className="admin-page-heading">
            <h1>{activeNav.label}</h1>
            <p>{activeNav.subtitle}</p>
          </div>
          {section === 'overview' && (
            <OverviewPanel config={config} onNavigate={setSection} demoMode={isDemoMode} />
          )}
          {section === 'orders' && <OrderHistory />}
          {section === 'shifts' && <ShiftsAndStaffPanel demoMode={isDemoMode} />}
          {section === 'menu' && <MenuManager />}
          {section === 'tables' && <TablesManager />}
          {section === 'ingredients' && <IngredientsPanel demoMode={isDemoMode} />}
          {section === 'promotions' && <PromotionDraftsPanel demoMode={isDemoMode} />}
          {section === 'costs' && <CostsAndProfitPanel demoMode={isDemoMode} />}
          {section === 'sync' && <RevenueDashboard mode="sync" />}
        </main>
      </div>
    </div>
  );
}
