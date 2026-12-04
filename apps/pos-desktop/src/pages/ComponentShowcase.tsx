import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Coffee, Monitor, Plus, Search, Trash2 } from 'lucide-react';
import { APP_METADATA } from '../../../../packages/shared/src/index';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Divider,
  EmptyState,
  Input,
  MoneyDisplay,
  Skeleton,
  StatusIndicator,
} from '../components/ui';
import './ComponentShowcase.css';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function ComponentShowcase() {
  const initialDialogOpen =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('demoDialog') === '1';

  const [runtimeLabel, setRuntimeLabel] = useState<'Tauri 2 Desktop (IPC)' | 'Web Preview'>(
    'Web Preview',
  );
  const [clickCount, setClickCount] = useState(0);
  const [loadingDemo, setLoadingDemo] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [submittedKeywords, setSubmittedKeywords] = useState<string[]>([]);
  const [customerNote, setCustomerNote] = useState('Ít đá, đường 50%');

  const [dialogOpen, setDialogOpen] = useState(initialDialogOpen);
  const [busyDialogOpen, setBusyDialogOpen] = useState(false);
  const [busyLocking, setBusyLocking] = useState(false);

  const openBusyDialogDemo = () => {
    setBusyDialogOpen(true);
    setBusyLocking(true);
    window.setTimeout(() => {
      setBusyLocking(false);
    }, 1500);
  };

  useEffect(() => {
    let active = true;
    if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
      invoke('get_app_info')
        .then(() => {
          if (active) setRuntimeLabel('Tauri 2 Desktop (IPC)');
        })
        .catch(() => {
          // Keep Web Preview fallback when IPC is unavailable.
        });
    }
    return () => {
      active = false;
    };
  }, []);

  const triggerLoadingPreview = () => {
    setLoadingDemo(true);
    window.setTimeout(() => {
      setLoadingDemo(false);
    }, 900);
  };

  return (
    <div className="showcase-page">
      <header className="showcase-topbar">
        <div className="showcase-topbar__inner">
          <div className="showcase-brand">
            <span className="showcase-brand__icon" aria-hidden="true">
              <Coffee size={20} strokeWidth={1.75} />
            </span>
            <div>
              <h1 className="type-app-title">BrewPOS — Thư viện Giao diện Nền tảng (BP-03)</h1>
              <p className="type-secondary">
                {APP_METADATA.applicationName} · <span className="type-code">v{APP_METADATA.version}</span>
              </p>
            </div>
          </div>

          <div className="showcase-topbar__meta">
            <Badge variant="warning">DEVELOPMENT / DEMO — Không có giao dịch thật</Badge>
            <StatusIndicator status="online" label={runtimeLabel} />
          </div>
        </div>
      </header>

      <main className="showcase-container">
        <Alert
          variant="info"
          title="DEVELOPMENT / DEMO — Không có giao dịch thật"
          message="Màn hình này chỉ trình bày Design Tokens, hệ thống chữ Be Vietnam Pro / JetBrains Mono và bộ UI Primitives tái sử dụng cho BrewPOS. Chưa có kết nối SQLite, thanh toán hay máy in."
        />

        <div className="showcase-grid">
          <Card
            title="1. Hệ thống Typography & Tiếng Việt"
            description="Kiểm tra font Be Vietnam Pro self-hosted, dấu tiếng Việt đầy đủ và line-height >= 1.4."
          >
            <div className="showcase-type-list">
              <div className="showcase-type-item">
                <span className="type-app-title">App Title: Cà phê Sữa Đá Sài Gòn</span>
                <span className="type-caption">22px / Bold</span>
              </div>
              <div className="showcase-type-item">
                <span className="type-section-heading">Section Heading: Danh sách đồ uống</span>
                <span className="type-caption">18px / SemiBold</span>
              </div>
              <div className="showcase-type-item">
                <span className="type-card-title">Card Title: Trà Ô Long Nướng (L)</span>
                <span className="type-caption">16px / SemiBold</span>
              </div>
              <div className="showcase-type-item">
                <span className="type-body">
                  Body: Ă Â Đ Ê Ô Ơ Ư · Nguyễn Văn Ánh — Đậm đà hương vị rang xay
                </span>
                <span className="type-caption">14px / Regular</span>
              </div>
              <div className="showcase-type-item">
                <span className="type-secondary">
                  Secondary: Ghi chú pha chế ít đá, nhiều sữa đặc
                </span>
                <span className="type-caption">14px / Secondary</span>
              </div>
              <div className="showcase-type-item">
                <span className="type-code">#BP-20261130-0012 · TXN-9F4A2C</span>
                <span className="type-caption">JetBrains Mono (ID)</span>
              </div>
            </div>
          </Card>

          <Card
            title="2. Hiển thị Tiền tệ (INTEGER VND · Tabular Numerals)"
            description="Định dạng qua Intl.NumberFormat('vi-VN') kèm non-breaking space; chỉ trình bày, không tính sổ cái."
          >
            <table className="showcase-money-table">
              <thead>
                <tr>
                  <th>Mục minh họa (DEMO)</th>
                  <th>Mã tham chiếu</th>
                  <th className="is-right">Số tiền VND</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Cà phê đen đá (M)</td>
                  <td>
                    <span className="type-code">SKU-CF-01</span>
                  </td>
                  <td>
                    <MoneyDisplay amountVnd={25000} size="sm" alignRight />
                  </td>
                </tr>
                <tr>
                  <td>Bạc xỉu kem muối (L)</td>
                  <td>
                    <span className="type-code">SKU-CF-08</span>
                  </td>
                  <td>
                    <MoneyDisplay amountVnd={65000} size="sm" alignRight />
                  </td>
                </tr>
                <tr>
                  <td>Combo 2 ly + Topping</td>
                  <td>
                    <span className="type-code">#BP-0412</span>
                  </td>
                  <td>
                    <MoneyDisplay amountVnd={125000} size="md" alignRight />
                  </td>
                </tr>
                <tr>
                  <td>Tổng doanh thu ca mẫu</td>
                  <td>
                    <span className="type-code">SHIFT-DEMO</span>
                  </td>
                  <td>
                    <MoneyDisplay amountVnd={1250000} size="lg" alignRight />
                  </td>
                </tr>
                <tr>
                  <td>Chênh lệch đối soát mẫu</td>
                  <td>
                    <span className="type-code">VAR-DEMO</span>
                  </td>
                  <td>
                    <MoneyDisplay amountVnd={-15000} size="sm" alignRight />
                  </td>
                </tr>
              </tbody>
            </table>
          </Card>
        </div>

        <Card
          title="3. Buttons — 5 Variants & Toàn bộ Trạng thái Tương tác"
          description="Tối thiểu 44×44px, focus ring :focus-visible rõ nét, trạng thái loading chống bấm trùng."
          headerAction={<Badge variant="info">Số lần bấm hợp lệ: {clickCount}</Badge>}
        >
          <div className="showcase-stack">
            <div className="showcase-row">
              <Button
                variant="primary"
                leadingIcon={<Plus size={16} strokeWidth={1.75} />}
                onClick={() => setClickCount((c) => c + 1)}
              >
                Tác vụ chính (Primary)
              </Button>
              <Button variant="secondary" onClick={() => setClickCount((c) => c + 1)}>
                Thứ cấp (Secondary)
              </Button>
              <Button variant="outline" onClick={() => setClickCount((c) => c + 1)}>
                Viền (Outline)
              </Button>
              <Button variant="ghost" onClick={() => setClickCount((c) => c + 1)}>
                Tối giản (Ghost)
              </Button>
              <Button
                variant="destructive"
                leadingIcon={<Trash2 size={16} strokeWidth={1.75} />}
                onClick={() => setClickCount((c) => c + 1)}
              >
                Hủy / Xóa (Destructive)
              </Button>
            </div>

            <Divider />

            <div className="showcase-row">
              <Button variant="primary" disabled onClick={() => setClickCount((c) => c + 1)}>
                Vô hiệu hóa (Disabled)
              </Button>
              <Button
                variant="primary"
                loading
                loadingText="Đang lưu…"
                onClick={() => setClickCount((c) => c + 1)}
              >
                Lưu dữ liệu
              </Button>
              <Button
                variant="outline"
                loading={loadingDemo}
                loadingText="Đang kiểm tra…"
                onClick={triggerLoadingPreview}
              >
                Thử trạng thái Loading (0.9s)
              </Button>
            </div>
          </div>
        </Card>

        <div className="showcase-grid">
          <Card
            title="4. Inputs — An toàn IME Tiếng Việt & Trạng thái Lỗi"
            description="Luôn gắn label tường minh, không chặn paste, không gửi Enter khi đang gõ dấu Telex/VNI."
          >
            <div className="showcase-stack">
              <Input
                label="Tìm kiếm món (Hỗ trợ IME tiếng Việt)"
                placeholder="Ví dụ: Trà sữa ô long nướng…"
                leadingIcon={<Search size={16} strokeWidth={1.75} />}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onEnterSafe={(val) => {
                  const trimmed = val.trim();
                  if (trimmed) {
                    setSubmittedKeywords((prev) => [trimmed, ...prev.slice(0, 2)]);
                  }
                }}
                helperText={
                  submittedKeywords.length > 0
                    ? `Đã gửi Enter an toàn: ${submittedKeywords.join(', ')}`
                    : 'Nhấn Enter sau khi gõ xong dấu để kiểm tra sự kiện onEnterSafe.'
                }
              />

              <Input
                label="Ghi chú đơn hàng"
                required
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
                helperText="Hiển thị đầy đủ dấu tiếng Việt không cắt ngọn."
              />

              <Input
                label="Số tiền khách đưa (Trạng thái Lỗi)"
                defaultValue="15.000"
                error="Số tiền nhập vào nhỏ hơn tổng thanh toán demo. Vui lòng nhập tối thiểu 25.000 ₫."
              />

              <Input
                label="Mã quầy cố định (Disabled)"
                value="POS-QUAY-01"
                disabled
                helperText="Trường bị khóa chỉ đọc."
              />
            </div>
          </Card>

          <Card
            title="5. Badges, Status Indicators & Inline Alerts"
            description="Mọi trạng thái đều kết hợp Icon Lucide + Nhãn chữ + Màu sắc token."
          >
            <div className="showcase-stack">
              <div className="showcase-row">
                <Badge variant="default">Mặc định</Badge>
                <Badge variant="success">Đã xác nhận</Badge>
                <Badge variant="warning">Chờ đồng bộ</Badge>
                <Badge variant="error">Lỗi kết nối</Badge>
                <Badge variant="info">Đang xử lý</Badge>
                <Badge variant="neutral">Bản nháp</Badge>
              </div>

              <div className="showcase-row">
                <StatusIndicator status="online" label="Online · Cloudflare sẵn sàng" />
                <StatusIndicator status="offline" label="Offline · Lưu trên SQLite cục bộ" />
                <StatusIndicator status="syncing" label="Đang đồng bộ…" />
                <StatusIndicator status="error" label="Đồng bộ lỗi · Thử lại" />
              </div>

              <Divider />

              <Alert
                variant="success"
                title="Lưu cấu hình giao diện mẫu thành công"
                message="Ví dụ thông báo thành công theo semantic token --color-success."
              />
              <Alert
                variant="warning"
                title="Đang chạy Offline · 3 mục chờ đồng bộ"
                message="Hiển thị trung thực trạng thái mất mạng mà không ẩn cảnh báo."
              />
              <Alert
                variant="error"
                title="Không thể kết nối máy in nhiệt"
                message="Vui lòng kiểm tra nguồn điện/cáp USB và bấm Thử in lại."
              />
            </div>
          </Card>
        </div>

        <div className="showcase-grid">
          <Card
            title="6. Dialog & Focus Management"
            description="Trap Tab/Shift+Tab, đóng bằng Esc (nếu cho phép), trả focus về nút mở sau khi đóng."
          >
            <div className="showcase-stack">
              <div className="showcase-row">
                <Button variant="primary" onClick={() => setDialogOpen(true)}>
                  Mở Dialog Chuẩn
                </Button>
                <Button variant="outline" onClick={openBusyDialogDemo}>
                  Mở Dialog Đang Xử lý (Chặn Esc 1.5s)
                </Button>
              </div>
              <p className="type-helper">
                Lưu ý: Đây chỉ là hộp thoại minh họa primitive Dialog ở BP-03, không phải hộp thoại thanh toán thật.
              </p>
            </div>
          </Card>

          <Card
            title="7. Loading Skeleton & Empty State"
            description="Placeholder ổn định không nhảy layout và trạng thái trống có hướng dẫn hành động."
          >
            <div className="showcase-stack">
              <div className="showcase-skeleton-group" aria-label="Đang tải mẫu">
                <Skeleton width="55%" height="18px" />
                <Skeleton width="100%" height="14px" />
                <Skeleton width="80%" height="14px" />
              </div>

              <EmptyState
                icon={<Monitor size={24} strokeWidth={1.75} />}
                title="Chưa có món nào phù hợp"
                description="Không tìm thấy sản phẩm khớp với bộ lọc hiện tại. Hãy xóa bộ lọc để xem lại toàn bộ thực đơn."
                action={
                  <Button variant="outline" size="sm" onClick={() => setSearchText('')}>
                    Xóa bộ lọc
                  </Button>
                }
              />
            </div>
          </Card>
        </div>
      </main>

      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="Hộp thoại xác nhận mẫu (DEMO)"
        description="Kiểm tra điều hướng bàn phím Tab/Shift+Tab, nhấn Esc để đóng và trả focus về nút đã mở hộp thoại."
        secondaryAction={{
          label: 'Đóng lại',
          onClick: () => setDialogOpen(false),
        }}
        primaryAction={{
          label: 'Xác nhận mẫu',
          onClick: () => {
            setClickCount((c) => c + 1);
            setDialogOpen(false);
          },
        }}
      >
        <p className="type-body">
          Nội dung hiển thị bằng <span className="type-code">Be Vietnam Pro</span> với nền{' '}
          <span className="type-code">--modal-bg</span> và bóng đổ{' '}
          <span className="type-code">--modal-shadow</span>. Không có giao dịch tài chính nào được thực hiện.
        </p>
      </Dialog>

      <Dialog
        open={busyDialogOpen}
        onClose={() => setBusyDialogOpen(false)}
        title="Tác vụ không thể hủy giữa chừng (Demo Busy)"
        description="Khi busy=true, phím Esc, nút đóng X và click nền ngoài đều bị vô hiệu hóa trong 1.5 giây theo quy tắc an toàn."
        busy={busyLocking}
        primaryAction={{
          label: busyLocking ? 'Đang lưu…' : 'Hoàn tất mô phỏng',
          loading: busyLocking,
          onClick: () => setBusyDialogOpen(false),
        }}
        secondaryAction={{
          label: 'Đóng lại',
          onClick: () => setBusyDialogOpen(false),
        }}
      >
        <Alert
          variant={busyLocking ? 'warning' : 'success'}
          title={busyLocking ? 'Đang khóa thao tác đóng (1.5s)…' : 'Đã hoàn tất — có thể đóng hộp thoại'}
          message={
            busyLocking
              ? 'Thử nhấn Esc lúc hộp thoại đang bận: hộp thoại sẽ không tự đóng giữa chừng.'
              : 'Thao tác mô phỏng đã xong; bạn có thể nhấn Esc hoặc Đóng lại.'
          }
        />
      </Dialog>
    </div>
  );
}
