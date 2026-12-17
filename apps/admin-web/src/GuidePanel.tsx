import { BookOpen, Clock, FileSpreadsheet, Package, RefreshCw, ShieldCheck, Star } from 'lucide-react';

export function GuidePanel() {
  const sections = [
    {
      icon: ShieldCheck,
      title: '1. Đăng nhập Admin Cloud duy nhất',
      body: 'Dùng một tài khoản Admin Cloud trên Web và iPhone để chuyển qua lại mọi mục quản trị mà không cần đăng nhập lại. Khi phiên hết hạn, app sẽ thông báo rõ và đưa về màn đăng nhập. Nhân viên tại quầy Windows vẫn dùng tài khoản và phân quyền riêng.',
    },
    {
      icon: Clock,
      title: '2. Kết ca & duyệt chênh lệch tiền mặt',
      body: 'Trên quầy Windows, bấm Kết ca, nhập tiền thực đếm, số rút bàn giao và ghi chú bàn giao (nếu có). Trên Web/iPhone, vào Ca làm để xem mã ca, người trực, đầu ca, cuối ca, chênh lệch, người bàn giao, ghi chú và bấm Duyệt ca.',
    },
    {
      icon: Star,
      title: '3. Khách tích điểm (sửa & cộng/trừ điểm)',
      body: 'Vào Khách hàng để thiết lập quy tắc, tìm khách theo SĐT/tên, xem lịch sử điểm, sửa tên hoặc số điện thoại và điều chỉnh điểm có hộp xác nhận. Mọi thay đổi được lưu trên Cloud để máy quầy, Web và iPhone dùng chung.',
    },
    {
      icon: FileSpreadsheet,
      title: '4. Ghi nhanh khoản mua vào Google Sheet',
      body: 'Vào Chi phí & Báo cáo, nhập nhanh như “Mua sữa 3 hộp giá 200k” và chọn Nguyên liệu hoặc Đồ dùng. Worker Cloudflare sẽ ghi vào đúng bảng thử nghiệm demochitieu; hệ thống chỉ báo thành công khi Google Sheets xác nhận đã ghi và tự chống ghi trùng khi thử lại.',
    },
    {
      icon: Package,
      title: '5. Kho nguyên liệu & cảnh báo dưới 20%',
      body: 'Vào Kho nguyên liệu để thêm mặt hàng, Nhập kho hoặc Xuất dùng. Nhãn “Sắp hết” chỉ hiện khi lượng tồn còn lại dưới 20% mức tối đa (đúng 20% không cảnh báo). Phiếu nhập kho có đơn giá sẽ ghi lên Sheet demochitieu trước khi cộng tồn kho.',
    },
    {
      icon: RefreshCw,
      title: '6. Đồng bộ đa nền tảng Windows ↔ Cloud ↔ iPhone',
      body: 'Máy quầy Windows ghi giao dịch vào SQLite cục bộ trước rồi đồng bộ lên Cloud theo hàng đợi chống trùng để không mất dữ liệu khi rớt mạng. Web và iPhone đọc/ghi trực tiếp cùng dữ liệu qua Worker và D1.',
    },
  ] as const;

  return (
    <div className="admin-stack">
      <div className="admin-notice" role="note">
        <BookOpen size={18} strokeWidth={1.75} aria-hidden="true" />
        <div>
          <strong>Hướng dẫn nhanh BrewPOS (Web &amp; iPhone)</strong>
          <p>
            Các thao tác dưới đây dùng chung dữ liệu Cloud với máy quầy Windows. Khóa Google Sheet luôn được giữ an toàn trên Cloudflare Worker.
          </p>
        </div>
      </div>

      <div className="admin-guide-grid">
        {sections.map(({ icon: Icon, title, body }) => (
          <section key={title} className="admin-section admin-guide-card">
            <div className="admin-section-heading">
              <h2>
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" /> {title}
              </h2>
            </div>
            <p className="admin-guide-card__body">{body}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
