// "Quản lý bàn" inside the POS "Quản trị" screen (Claude, 2026-12-16).
// Tables are stored in the Cloud and only an Admin Web account may change them, so the owner signs in to
// the Cloud once here. The Cloud session lives in memory in the Rust layer and ends when the app closes.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CloudOff, LayoutGrid, LogOut, Pencil, Plus, Power, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  CloudAdminTablesError,
  tauriCloudAdminTablesService,
  type CloudAdminStatusDto,
  type CloudAdminTablesService,
  type CloudTableDto,
} from '../../data/tables/cloudAdminTablesService';
import { Alert, Badge, Button, EmptyState, Input } from '../ui';
import './adminTables.css';

export interface AdminTablesPanelProps {
  readonly service?: CloudAdminTablesService;
}

type Phase = 'checking' | 'signed-out' | 'signed-in';

interface Draft {
  readonly tableId: string | null;
  readonly code: string;
  readonly name: string;
  readonly sortOrder: string;
  readonly isActive: boolean;
}

const SIGNED_OUT: CloudAdminStatusDto = { signed_in: false, username: null, expires_in_seconds: null };

function message(err: unknown): string {
  return err instanceof CloudAdminTablesError ? err.message : 'Có lỗi không mong muốn. Vui lòng thử lại.';
}

function needsLogin(err: unknown): boolean {
  return err instanceof CloudAdminTablesError && (err.kind === 'LOGIN_REQUIRED' || err.kind === 'INVALID_CREDENTIALS');
}

export function AdminTablesPanel({ service = tauriCloudAdminTablesService }: AdminTablesPanelProps) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [status, setStatus] = useState<CloudAdminStatusDto>(SIGNED_OUT);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [tables, setTables] = useState<CloudTableDto[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);

  const toSignedOut = useCallback((reason: string | null) => {
    setStatus(SIGNED_OUT);
    setPhase('signed-out');
    setTables([]);
    setDraft(null);
    setLoginError(reason);
  }, []);

  const loadTables = useCallback(async () => {
    setLoadingTables(true);
    setListError(null);
    try {
      setTables(await service.listTables());
    } catch (err) {
      if (needsLogin(err)) toSignedOut(message(err));
      else setListError(message(err));
    } finally {
      setLoadingTables(false);
    }
  }, [service, toSignedOut]);

  useEffect(() => {
    if (!service.available) {
      setPhase('signed-out');
      return;
    }
    let cancelled = false;
    void service
      .status()
      .then((next) => {
        if (cancelled) return;
        setStatus(next);
        setPhase(next.signed_in ? 'signed-in' : 'signed-out');
        if (next.signed_in) void loadTables();
      })
      .catch((err) => {
        if (!cancelled) toSignedOut(message(err));
      });
    return () => {
      cancelled = true;
    };
  }, [service, loadTables, toSignedOut]);

  useEffect(() => {
    if (draft) codeInputRef.current?.focus();
  }, [draft?.tableId, draft === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeCount = useMemo(() => tables.filter((t) => t.is_active).length, [tables]);

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setLoginError('Nhập tên đăng nhập và mật khẩu Admin Web.');
      return;
    }
    setSigningIn(true);
    setLoginError(null);
    try {
      const next = await service.login(username, password);
      setPassword('');
      setStatus(next);
      setPhase('signed-in');
      await loadTables();
    } catch (err) {
      setPassword('');
      setLoginError(message(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await service.logout();
    } catch {
      // The in-memory session is dropped by the Rust side even when the Cloud cannot be reached.
    }
    setNotice(null);
    toSignedOut(null);
  };

  const openNew = () => {
    const nextOrder = tables.reduce((max, t) => Math.max(max, t.sort_order), 0) + 1;
    setFormError(null);
    setNotice(null);
    setDraft({ tableId: null, code: '', name: '', sortOrder: String(nextOrder), isActive: true });
  };

  const openEdit = (table: CloudTableDto) => {
    setFormError(null);
    setNotice(null);
    setDraft({
      tableId: table.table_id,
      code: table.table_code,
      name: table.name,
      sortOrder: String(table.sort_order),
      isActive: table.is_active,
    });
  };

  const save = async (tableId: string | null, input: { table_code: string; name: string; sort_order: number; is_active: boolean }) => {
    const saved = await service.saveTable(tableId, input);
    setTables((current) => {
      const rest = current.filter((t) => t.table_id !== saved.table_id);
      return [...rest, saved].sort((a, b) => a.sort_order - b.sort_order || a.table_code.localeCompare(b.table_code));
    });
    return saved;
  };

  const handleSubmitDraft = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const sortOrder = Number(draft.sortOrder);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) {
      setFormError('Thứ tự hiển thị phải là số nguyên từ 0 đến 10.000.');
      return;
    }
    setSaving(draft.tableId ?? 'new');
    setFormError(null);
    try {
      const saved = await save(draft.tableId, {
        table_code: draft.code,
        name: draft.name,
        sort_order: sortOrder,
        is_active: draft.isActive,
      });
      setDraft(null);
      setNotice(
        `Đã lưu ${saved.name}. Màn bán hàng sẽ thấy thay đổi trong vài giây.`,
      );
    } catch (err) {
      if (needsLogin(err)) toSignedOut(message(err));
      else setFormError(message(err));
    } finally {
      setSaving(null);
    }
  };

  const handleToggle = async (table: CloudTableDto) => {
    setSaving(table.table_id);
    setNotice(null);
    setListError(null);
    try {
      const saved = await save(table.table_id, {
        table_code: table.table_code,
        name: table.name,
        sort_order: table.sort_order,
        is_active: !table.is_active,
      });
      setNotice(
        saved.is_active
          ? `Đã bật ${saved.name}. Thu ngân có thể chọn bàn này cho đơn mới.`
          : `Đã tắt ${saved.name}. Đơn đang mở trên bàn này vẫn giữ nguyên; bàn không chọn được cho đơn mới.`,
      );
    } catch (err) {
      if (needsLogin(err)) toSignedOut(message(err));
      else setListError(message(err));
    } finally {
      setSaving(null);
    }
  };

  const hero = (
    <div className="dadmin-hero">
      <div>
        <h1>Quản lý bàn</h1>
        <p>Danh sách bàn lưu trên Cloud, dùng chung cho mọi máy POS và Admin Web.</p>
      </div>
      {phase === 'signed-in' && (
        <div className="dadmin-inline-actions">
          <Badge variant="success">
            <ShieldCheck size={14} aria-hidden="true" /> Cloud: {status.username}
          </Badge>
          <Button variant="secondary" leadingIcon={<RefreshCw size={16} aria-hidden="true" />}
            onClick={() => void loadTables()} loading={loadingTables} loadingText="Đang tải…">
            Tải lại
          </Button>
          <Button variant="ghost" leadingIcon={<LogOut size={16} aria-hidden="true" />} onClick={() => void handleLogout()}>
            Đăng xuất Cloud
          </Button>
        </div>
      )}
    </div>
  );

  if (!service.available) {
    return (
      <div className="dadmin-stack">
        {hero}
        <Alert variant="info" title="Chỉ dùng trong ứng dụng POS"
          message="Quản lý bàn cần ứng dụng BrewPOS trên máy tính để kết nối Cloud. Bản xem thử trên trình duyệt không sửa được bàn." />
      </div>
    );
  }

  if (phase === 'checking') {
    return (
      <div className="dadmin-stack" aria-busy="true">
        {hero}
        <p className="dadmin-empty-text">Đang kiểm tra kết nối Cloud…</p>
      </div>
    );
  }

  if (phase === 'signed-out') {
    return (
      <div className="dadmin-stack">
        {hero}
        <form className="dadmin-card dadmin-inline-form dadmin-tables-login" onSubmit={(e) => void handleLogin(e)} noValidate>
          <h2>Đăng nhập Admin Web để sửa bàn</h2>
          <p className="dadmin-empty-text">
            Dùng <strong>tài khoản Admin Web</strong>, không phải tài khoản Quản trị viên của máy POS. Mật khẩu không được lưu
            trên máy; đóng ứng dụng hoặc đăng xuất là phải đăng nhập lại.
          </p>
          {loginError && <Alert variant="error" title="Chưa đăng nhập được" message={loginError} />}
          <div className="dadmin-form-grid-3">
            <Input label="Tên đăng nhập Admin Web" value={username} autoComplete="username" spellCheck={false}
              autoCapitalize="none" onChange={(e) => setUsername(e.target.value)} disabled={signingIn} required />
            <Input label="Mật khẩu Admin Web" type="password" value={password} autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)} disabled={signingIn} required />
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" loading={signingIn} loadingText="Đang đăng nhập…"
              leadingIcon={<ShieldCheck size={16} aria-hidden="true" />}>
              Đăng nhập Cloud
            </Button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="dadmin-stack">
      {hero}
      {notice && <Alert variant="success" title="Đã lưu lên Cloud" message={notice} />}
      {listError && (
        <Alert variant="error" title="Chưa thực hiện được" message={listError}
          action={<Button variant="secondary" size="sm" onClick={() => void loadTables()}>Thử lại</Button>} />
      )}

      {draft && (
        <form className="dadmin-card dadmin-inline-form" onSubmit={(e) => void handleSubmitDraft(e)} noValidate
          aria-label={draft.tableId ? 'Sửa bàn' : 'Thêm bàn mới'}>
          <h2>{draft.tableId ? 'Sửa bàn' : 'Thêm bàn mới'}</h2>
          {formError && <Alert variant="error" title="Chưa lưu được" message={formError} />}
          <div className="dadmin-form-grid-3">
            <Input inputRef={codeInputRef} label="Mã bàn" value={draft.code} placeholder="Ví dụ: B01" maxLength={32}
              spellCheck={false} autoCapitalize="characters"
              onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} disabled={saving !== null} required />
            <Input label="Tên bàn" value={draft.name} placeholder="Ví dụ: Bàn 01, Bàn sân thượng" maxLength={60}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })} disabled={saving !== null} required />
            <Input label="Thứ tự hiển thị" value={draft.sortOrder} inputMode="numeric"
              onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value.replace(/[^0-9]/g, '') })}
              disabled={saving !== null} />
          </div>
          <label className="dadmin-tables-check">
            <input type="checkbox" checked={draft.isActive} disabled={saving !== null}
              onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />
            <span>Đang bật (thu ngân chọn được bàn này)</span>
          </label>
          <div className="dadmin-inline-actions">
            <Button type="submit" loading={saving !== null} loadingText="Đang lưu…">
              {draft.tableId ? 'Lưu thay đổi' : 'Thêm bàn'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={saving !== null}>
              Hủy
            </Button>
          </div>
        </form>
      )}

      <section className="dadmin-card" aria-labelledby="dadmin-tables-heading">
        <div className="dadmin-card__head">
          <div>
            <h2 id="dadmin-tables-heading">Danh sách bàn ({tables.length})</h2>
            <p>{activeCount} bàn đang bật · bàn đã tắt không chọn được cho đơn mới</p>
          </div>
          {!draft && (
            <Button leadingIcon={<Plus size={16} aria-hidden="true" />} onClick={openNew} disabled={loadingTables}>
              Thêm bàn
            </Button>
          )}
        </div>

        {loadingTables && tables.length === 0 ? (
          <p className="dadmin-empty-text" aria-busy="true">Đang tải danh sách bàn từ Cloud…</p>
        ) : tables.length === 0 && !listError ? (
          <EmptyState icon={<LayoutGrid size={28} aria-hidden="true" />} title="Chưa có bàn nào"
            description="Bấm “Thêm bàn” để tạo bàn đầu tiên. Màn bán hàng sẽ dùng được chế độ Tại quán ngay sau đó."
            action={!draft ? <Button onClick={openNew} leadingIcon={<Plus size={16} aria-hidden="true" />}>Thêm bàn</Button> : undefined} />
        ) : tables.length === 0 ? (
          <EmptyState icon={<CloudOff size={28} aria-hidden="true" />} title="Chưa tải được danh sách"
            description="Kiểm tra mạng rồi bấm Thử lại." />
        ) : (
          <div className="dadmin-table-wrap" role="region" aria-label="Bảng danh sách bàn" tabIndex={0}>
            <table className="dadmin-table">
              <thead>
                <tr>
                  <th scope="col">Mã bàn</th>
                  <th scope="col">Tên bàn</th>
                  <th scope="col" className="is-num">Thứ tự</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col" aria-label="Thao tác" />
                </tr>
              </thead>
              <tbody>
                {tables.map((table) => (
                  <tr key={table.table_id}>
                    <td><strong>{table.table_code}</strong></td>
                    <td>{table.name}</td>
                    <td className="is-num">{table.sort_order}</td>
                    <td>
                      <Badge variant={table.is_active ? 'success' : 'neutral'}>{table.is_active ? 'Đang bật' : 'Đã tắt'}</Badge>
                    </td>
                    <td>
                      <div className="dadmin-inline-actions dadmin-inline-actions--end">
                        <Button variant="secondary" size="sm" leadingIcon={<Pencil size={14} aria-hidden="true" />}
                          onClick={() => openEdit(table)} disabled={saving !== null}
                          aria-label={`Sửa ${table.name}`}>
                          Sửa
                        </Button>
                        <Button variant="ghost" size="sm" leadingIcon={<Power size={14} aria-hidden="true" />}
                          onClick={() => void handleToggle(table)} disabled={saving !== null}
                          loading={saving === table.table_id} loadingText="Đang lưu…"
                          aria-label={`${table.is_active ? 'Tắt' : 'Bật'} ${table.name}`}>
                          {table.is_active ? 'Tắt' : 'Bật'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
