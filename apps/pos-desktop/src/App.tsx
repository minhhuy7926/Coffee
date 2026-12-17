import { useCallback, useEffect, useRef, useState } from 'react';
import { DesktopAdminShell, type DesktopAdminSection } from './components/admin/DesktopAdminShell';
import { StaffAccess } from './components/auth/StaffAccess';
import { StaffManagerDialog } from './components/auth/StaffManagerDialog';
import { BackupDialog } from './components/backup/BackupDialog';
import { sqliteBackupService } from './data/backup/backupService';
import { CashShiftDialog } from './components/pos/CashShiftDialog';
import { ShiftOpeningGate } from './components/shifts/ShiftOpeningGate';
import { logoutStaff, type StaffSessionDto } from './data/auth/authService';
import { isTauriRuntime, photodataMenu } from './data/menu';
import type { ShiftSummaryDto } from './data/shifts';
import { POSShellPage, type PosDraftSnapshot } from './pages/POSShellPage';

const DEMO_CLOSE_SHIFT_SUMMARY: ShiftSummaryDto = {
  shift: {
    shift_id: 'demo-close-shift',
    shift_code: 'CA-0006',
    status: 'SHIFT_OPEN',
    shift_type: 'CHIEU',
    planned_start_hm: '14:00',
    planned_end_hm: '21:30',
    crosses_midnight: false,
    opened_by_staff_id: 'nhanvien',
    opened_by_name_snapshot: 'Nguyễn Minh Huy',
    current_staff_id: 'nhanvien',
    current_staff_name_snapshot: 'Nguyễn Minh Huy',
    opening_float_vnd: 500_000,
    reference_handover_vnd: 500_000,
    opening_variance_vnd: 0,
    opening_note: 'Đủ tiền lẻ đầu ca',
    needs_admin_review: false,
    expected_cash_vnd: 1_680_000,
    counted_cash_vnd: null,
    variance_vnd: null,
    close_note: '',
    opened_at: '2026-12-02T07:05:00Z',
    closed_at: null,
  },
  cash_sales_vnd: 1_220_000,
  cash_in_vnd: 0,
  cash_out_vnd: 40_000,
  cash_refunds_vnd: 0,
  confirmed_qr_vnd: 890_000,
  expected_cash_vnd: 1_680_000,
  handovers: [],
};

function readDemoAdminDesktop(): DesktopAdminSection | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('demoAdminDesktop');
  if (
    param === 'dashboard' ||
    param === 'orders' ||
    param === 'shifts' ||
    param === 'menu' ||
    param === 'inventory' ||
    param === 'recipes' ||
    param === 'costs' ||
    param === 'settings'
  ) {
    return param;
  }
  return null;
}

function readDemoCloseShift(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('demoCloseShift') === '1';
}

function readDemoPosOrder(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('demoPosOrder') === '1';
}

function readDemoLoginMode(): 'login' | 'bootstrap' | 'error' | 'locked' | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('demoLogin');
  if (param === 'login' || param === 'bootstrap' || param === 'error' || param === 'locked') {
    return param;
  }
  return null;
}

function readDemoShiftMode(): 'open' | 'owned' | 'handover' | 'error' | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('demoShift');
  if (param === 'open' || param === 'owned' || param === 'handover' || param === 'error') {
    return param;
  }
  return null;
}

export default function App() {
  const [session, setSession] = useState<StaffSessionDto | null>(null);
  const [shiftGateCleared, setShiftGateCleared] = useState(false);
  const [adminView, setAdminView] = useState<'admin' | 'pos'>('admin');
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [staffManagerOpen, setStaffManagerOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [preservedDraft, setPreservedDraft] = useState<PosDraftSnapshot | null>(null);
  const preservedDraftRef = useRef<PosDraftSnapshot | null>(null);
  const [draftRestoredNotice, setDraftRestoredNotice] = useState<string | null>(null);
  const adminViewRef = useRef<'admin' | 'pos'>('admin');
  adminViewRef.current = adminView;
  const resumePosAfterLockRef = useRef(false);

  const handleDraftSnapshotChange = useCallback((next: PosDraftSnapshot | null) => {
    if (next === null && preservedDraftRef.current === null) return;
    preservedDraftRef.current = next;
    setPreservedDraft(next);
    if (next === null) {
      setDraftRestoredNotice(null);
    }
  }, []);

  useEffect(() => {
    if (session?.role !== 'ADMIN') return;
    let active = true;
    void (async () => {
      try {
        const health = await sqliteBackupService.getHealth();
        if (!health.destination || !sqliteBackupService.getEncryptionStatus) return;
        const encryption = await sqliteBackupService.getEncryptionStatus();
        if (active && !encryption.armed_for_this_launch) setBackupOpen(true);
      } catch { /* Backup dialog remains available from Admin settings. */ }
    })();
    return () => { active = false; };
  }, [session]);

  useEffect(() => {
    const expire = (event: Event) => {
      const detail = (event as CustomEvent<{ reason?: string }>).detail;
      const hasDraft = preservedDraftRef.current !== null;
      if (hasDraft) {
        setDraftRestoredNotice('Đã khôi phục đơn đang làm dở trước khi khóa màn hình.');
      }
      resumePosAfterLockRef.current = hasDraft && adminViewRef.current === 'pos';
      setStaffManagerOpen(false);
      setBackupOpen(false);
      setShiftGateCleared(false);
      setAdminView('admin');
      setSession(null);
      setSessionNotice(
        detail?.reason ??
          (hasDraft
            ? 'Phiên làm việc đã hết hạn. Đơn đang làm dở vẫn được giữ tạm — vui lòng đăng nhập lại để tiếp tục.'
            : 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.'),
      );
    };
    window.addEventListener('brewpos-session-expired', expire);
    return () => window.removeEventListener('brewpos-session-expired', expire);
  }, []);

  useEffect(() => {
    if (!session) return;
    let timer: ReturnType<typeof setTimeout>;
    const lock = () => {
      const hasDraft = preservedDraftRef.current !== null;
      if (hasDraft) {
        setDraftRestoredNotice('Đã khôi phục đơn đang làm dở trước khi khóa màn hình.');
      }
      resumePosAfterLockRef.current =
        hasDraft && session.role === 'ADMIN' && adminViewRef.current === 'pos';
      setStaffManagerOpen(false);
      setBackupOpen(false);
      setShiftGateCleared(false);
      setAdminView('admin');
      void logoutStaff().catch(() => {});
      setSession(null);
      setSessionNotice(
        hasDraft
          ? 'Phiên làm việc đã tự khóa sau 15 phút không thao tác. Đơn đang làm dở vẫn được giữ tạm — vui lòng đăng nhập lại để tiếp tục.'
          : 'Phiên làm việc đã tự khóa sau 15 phút không thao tác. Vui lòng đăng nhập lại.',
      );
    };
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(lock, 15 * 60 * 1000);
    };
    window.addEventListener('pointerdown', reset);
    window.addEventListener('keydown', reset);
    reset();
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [session]);

  if (!isTauriRuntime()) {
    const demoLogin = readDemoLoginMode();
    if (demoLogin) {
      return <StaffAccess demoMode={demoLogin} onAuthenticated={() => {}} />;
    }
    const demoShift = readDemoShiftMode();
    if (demoShift) {
      return <ShiftOpeningGate demoState={demoShift} onReadyForPos={() => {}} onLogout={() => {}} />;
    }
    const demoAdminDesktop = readDemoAdminDesktop();
    if (demoAdminDesktop) {
      return (
        <DesktopAdminShell
          session={{
            session_token: 'demo-token',
            staff_id: 'admin123',
            display_name: 'Quản trị viên',
            role: 'ADMIN',
          }}
          demoSection={demoAdminDesktop}
          onSwitchToPos={() => {}}
          onManageStaff={() => {}}
          onOpenBackup={() => {}}
          onLogout={() => {}}
        />
      );
    }
    if (readDemoCloseShift()) {
      return (
        <>
          <POSShellPage />
          <CashShiftDialog
            open
            onClose={() => {}}
            canManageCash
            demoSummary={DEMO_CLOSE_SHIFT_SUMMARY}
          />
        </>
      );
    }
    if (readDemoPosOrder()) {
      return (
        <POSShellPage
          categoriesOverride={photodataMenu.categories}
          itemsOverride={photodataMenu.items}
          demoCartSeed="many"
          operatorName="Nguyễn Minh Huy · Thu ngân"
          operatorRole="ADMIN"
          onOpenAdminHome={() => {}}
          onLock={() => {}}
        />
      );
    }
    return <POSShellPage />;
  }

  const handleLogout = () => {
    const hasDraft = preservedDraftRef.current !== null;
    if (hasDraft) {
      setDraftRestoredNotice('Đã khôi phục đơn đang làm dở trước khi khóa màn hình.');
    }
    resumePosAfterLockRef.current = hasDraft && adminViewRef.current === 'pos';
    setStaffManagerOpen(false);
    setBackupOpen(false);
    setShiftGateCleared(false);
    setAdminView('admin');
    setSessionNotice(null);
    void logoutStaff().catch(() => {});
    setSession(null);
  };

  const handleShiftClosedLogout = () => {
    preservedDraftRef.current = null;
    resumePosAfterLockRef.current = false;
    setPreservedDraft(null);
    setDraftRestoredNotice(null);
    setStaffManagerOpen(false);
    setBackupOpen(false);
    setShiftGateCleared(false);
    setAdminView('admin');
    setSessionNotice(null);
    void logoutStaff().catch(() => {});
    setSession(null);
  };

  if (!session) {
    return (
      <StaffAccess
        sessionNotice={sessionNotice}
        onAuthenticated={(nextSession) => {
          setSessionNotice(null);
          // Staff must pass the Shift Opening / Handover gate before selling;
          // Admin enters the dedicated Admin Workspace directly and can switch to POS in 1 click,
          // or resumes POS directly if an unsaved draft was preserved before auto-lock.
          setShiftGateCleared(nextSession.role === 'ADMIN');
          const resumePos =
            nextSession.role === 'ADMIN' &&
            resumePosAfterLockRef.current &&
            preservedDraftRef.current !== null;
          resumePosAfterLockRef.current = false;
          setAdminView(resumePos ? 'pos' : 'admin');
          setSession(nextSession);
        }}
      />
    );
  }

  if (!shiftGateCleared) {
    return (
      <ShiftOpeningGate
        onReadyForPos={() => setShiftGateCleared(true)}
        onLogout={handleLogout}
      />
    );
  }

  const roleLabel = session.role === 'ADMIN' ? 'Quản trị viên' : 'Nhân viên';

  return (
    <>
      {session.role === 'ADMIN' && adminView === 'admin' ? (
        <DesktopAdminShell
          session={session}
          onSwitchToPos={() => setAdminView('pos')}
          onManageStaff={() => setStaffManagerOpen(true)}
          onOpenBackup={() => setBackupOpen(true)}
          onLogout={handleLogout}
        />
      ) : (
        <POSShellPage
          operatorName={`${session.display_name} · ${roleLabel}`}
          operatorRole={session.role}
          initialDraftSnapshot={preservedDraft}
          draftRestoredNotice={draftRestoredNotice}
          onDraftSnapshotChange={handleDraftSnapshotChange}
          onShiftClosedLogout={handleShiftClosedLogout}
          onOpenAdminHome={session.role === 'ADMIN' ? () => setAdminView('admin') : undefined}
          onManageStaff={session.role === 'ADMIN' ? () => setStaffManagerOpen(true) : undefined}
          onOpenBackup={session.role === 'ADMIN' ? () => setBackupOpen(true) : undefined}
          onLock={handleLogout}
        />
      )}
      {session.role === 'ADMIN' && (
        <StaffManagerDialog open={staffManagerOpen} onClose={() => setStaffManagerOpen(false)} />
      )}
      {session.role === 'ADMIN' && (
        <BackupDialog open={backupOpen} onClose={() => setBackupOpen(false)} />
      )}
    </>
  );
}
