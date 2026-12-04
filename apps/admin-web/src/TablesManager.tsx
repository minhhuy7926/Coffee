import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, LayoutGrid, Plus, RefreshCw } from 'lucide-react';
import { createAdminTable, loadAdminTables, updateAdminTable, type AdminDiningTable } from './api';

type TableFilter = 'all' | 'active' | 'inactive';

interface TableDraft {
  tableId: string | null;
  tableCode: string;
  name: string;
  sortOrder: string;
  isActive: boolean;
}

const CODE_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

function emptyDraft(nextSortOrder: number): TableDraft {
  return {
    tableId: null,
    tableCode: '',
    name: '',
    sortOrder: String(nextSortOrder),
    isActive: true,
  };
}

export function TablesManager() {
  const [tables, setTables] = useState<readonly AdminDiningTable[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<TableFilter>('all');
  const [draft, setDraft] = useState<TableDraft | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setTables(await loadAdminTables());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể tải danh sách bàn.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi-VN');
    return tables.filter((item) => {
      const matchesText =
        q.length === 0 ||
        `${item.table_code} ${item.name}`.toLocaleLowerCase('vi-VN').includes(q);
      const matchesStatus =
        filter === 'all' || (filter === 'active' ? item.is_active : !item.is_active);
      return matchesText && matchesStatus;
    });
  }, [tables, query, filter]);

  function openNew() {
    const maxSort = tables.reduce((acc, t) => Math.max(acc, t.sort_order), 0);
    setError('');
    setNotice('');
    setDraft(emptyDraft(maxSort + 1));
  }

  function openEdit(table: AdminDiningTable) {
    setError('');
    setNotice('');
    setDraft({
      tableId: table.table_id,
      tableCode: table.table_code,
      name: table.name,
      sortOrder: String(table.sort_order),
      isActive: table.is_active,
    });
  }

  async function toggleActive(table: AdminDiningTable) {
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await updateAdminTable(table.table_id, {
        table_code: table.table_code,
        name: table.name,
        sort_order: table.sort_order,
        is_active: !table.is_active,
      });
      await refresh();
      setNotice(
        updated.is_active
          ? `Đã bật bàn ${updated.name}. POS sẽ nhận khi đồng bộ.`
          : `Đã tắt bàn ${updated.name}. Đơn cũ vẫn giữ nguyên tên bàn, đơn mới không chọn được.`,
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể đổi trạng thái bàn.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    setError('');
    setNotice('');

    const code = draft.tableCode.trim().toUpperCase();
    const name = draft.name.trim();
    const sortOrder = Number(draft.sortOrder);

    if (!CODE_PATTERN.test(code)) {
      setError('Mã bàn chỉ gồm 1–32 ký tự chữ, số, gạch ngang hoặc gạch dưới (ví dụ: B01).');
      return;
    }
    if (name.length === 0 || name.length > 60) {
      setError('Tên bàn phải từ 1 đến 60 ký tự.');
      return;
    }
    if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) {
      setError('Thứ tự hiển thị phải là số nguyên từ 0 đến 10.000.');
      return;
    }

    setSaving(true);
    try {
      if (draft.tableId === null) {
        const created = await createAdminTable({
          table_code: code,
          name,
          sort_order: sortOrder,
          is_active: draft.isActive,
        });
        setNotice(`Đã thêm bàn ${created.name} (${created.table_code}). POS sẽ tự đồng bộ.`);
      } else {
        const updated = await updateAdminTable(draft.tableId, {
          table_code: code,
          name,
          sort_order: sortOrder,
          is_active: draft.isActive,
        });
        setNotice(`Đã cập nhật bàn ${updated.name} (${updated.table_code}). POS sẽ tự đồng bộ.`);
      }
      setDraft(null);
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể lưu bàn.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="admin-menu-manager">
      <div className="admin-menu-toolbar">
        <p className="admin-revenue-caption">
          Chỉ tài khoản Quản trị mới thêm/sửa/bật/tắt bàn. Máy POS đồng bộ danh sách này để phục vụ bán khi mất mạng và giữ tên bàn trên đơn cũ.
        </p>
        <button
          className="admin-secondary-button"
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />
          Tải lại
        </button>
      </div>

      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          {error}
        </div>
      )}
      {notice && (
        <p className="admin-inline-success" role="status">
          {notice}
        </p>
      )}

      <section className="admin-section" aria-label="Danh sách bàn phục vụ">
        <div className="admin-menu-list-head">
          <div>
            <h2>Danh sách bàn phục vụ</h2>
            <p className="tabular-nums">
              {loading ? 'Đang tải dữ liệu Cloud…' : `${rows.length} bàn đang hiển thị (${tables.filter((t) => t.is_active).length} đang bật)`}
            </p>
          </div>
          <button
            className="admin-primary-button admin-menu-add"
            type="button"
            onClick={openNew}
            disabled={loading}
          >
            <Plus size={17} strokeWidth={1.75} aria-hidden="true" />
            Thêm bàn
          </button>
        </div>

        <div className="admin-menu-filters">
          <div>
            <label htmlFor="table-search">Tìm theo mã hoặc tên bàn</label>
            <input
              id="table-search"
              name="tableSearch"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ví dụ: B01, Sân vườn…"
              autoComplete="off"
            />
          </div>
          <div>
            <label htmlFor="table-status">Trạng thái</label>
            <select
              id="table-status"
              name="tableStatus"
              value={filter}
              onChange={(event) => setFilter(event.target.value as TableFilter)}
            >
              <option value="all">Tất cả</option>
              <option value="active">Đang bật</option>
              <option value="inactive">Đã tắt</option>
            </select>
          </div>
        </div>

        {loading ? (
          <p className="admin-table-state" role="status" aria-busy="true">
            Đang tải danh sách bàn…
          </p>
        ) : rows.length === 0 ? (
          <div className="admin-empty">
            <LayoutGrid size={22} strokeWidth={1.75} aria-hidden="true" />
            <p>Chưa có bàn phù hợp. Nhấn “Thêm bàn” để tạo sơ đồ bàn cho POS.</p>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-menu-table">
              <thead>
                <tr>
                  <th scope="col">Tên và mã bàn</th>
                  <th scope="col">Thứ tự</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((table) => (
                  <tr key={table.table_id}>
                    <td data-label="Tên và mã bàn">
                      <strong>{table.name}</strong>
                      <code>{table.table_code}</code>
                    </td>
                    <td data-label="Thứ tự" className="tabular-nums">
                      #{table.sort_order}
                    </td>
                    <td data-label="Trạng thái">
                      <span className={table.is_active ? 'admin-state-active' : 'admin-state-hidden'}>
                        {table.is_active ? 'Đang bật' : 'Đã tắt'}
                      </span>
                    </td>
                    <td data-label="Thao tác">
                      <div className="admin-toolbar-actions">
                        <button
                          type="button"
                          className="admin-table-action"
                          onClick={() => openEdit(table)}
                        >
                          Sửa
                        </button>
                        <button
                          type="button"
                          className="admin-table-action"
                          disabled={saving}
                          onClick={() => void toggleActive(table)}
                        >
                          {table.is_active ? 'Tắt bàn' : 'Bật bàn'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {draft && (
        <section className="admin-section admin-menu-editor" aria-labelledby="table-editor-heading">
          <h2 id="table-editor-heading">{draft.tableId ? 'Chỉnh sửa bàn' : 'Thêm bàn mới'}</h2>
          <form onSubmit={(event) => void handleSubmit(event)}>
            <div className="admin-form-grid">
              <div>
                <label htmlFor="table-code">Mã bàn</label>
                <input
                  id="table-code"
                  name="tableCode"
                  value={draft.tableCode}
                  onChange={(event) => setDraft({ ...draft, tableCode: event.target.value })}
                  placeholder="Ví dụ: B01"
                  required
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div>
                <label htmlFor="table-name">Tên hiển thị</label>
                <input
                  id="table-name"
                  name="tableName"
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  placeholder="Ví dụ: Bàn 01 - Tầng 1"
                  required
                  autoComplete="off"
                />
              </div>
              <div>
                <label htmlFor="table-sort">Thứ tự sắp xếp</label>
                <input
                  id="table-sort"
                  name="sortOrder"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="100000"
                  step="1"
                  value={draft.sortOrder}
                  onChange={(event) => setDraft({ ...draft, sortOrder: event.target.value })}
                  required
                />
              </div>
            </div>
            <div className="admin-checks">
              <label>
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })}
                />
                Cho phép nhân viên chọn bàn này cho đơn mới
              </label>
            </div>
            <div className="admin-form-actions">
              <button
                type="button"
                className="admin-secondary-button"
                onClick={() => setDraft(null)}
              >
                Hủy
              </button>
              <button className="admin-primary-button" type="submit" disabled={saving}>
                {saving ? 'Đang lưu…' : 'Lưu cấu hình bàn'}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
