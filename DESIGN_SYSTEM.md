# BrewPOS Design System

> **Phiên bản:** 1.0.0  
> **Nguồn chân lý kỹ thuật (Design Tokens):** [`design-system/tokens.json`](design-system/tokens.json) (chuẩn W3C DTCG) và [`design-system/tokens.css`](design-system/tokens.css) (CSS Custom Properties).  
> **Phạm vi áp dụng:** Toàn bộ giao diện bán hàng tại quầy (POS Terminal) và trang quản trị vận hành (Admin Dashboard) của dự án **BrewPOS**.

---

## 1. Định hướng thẩm mỹ & Triết lý thiết kế

BrewPOS được thiết kế theo chế độ **Operate** — nơi nhân viên pha chế, thu ngân và quản lý cửa hàng thực hiện giao dịch liên tục với tốc độ cao. Thẩm mỹ phải phục vụ trực tiếp cho hiệu quả thao tác, độ chính xác tài chính và sự ổn định vận hành:

- **Desktop-first, tối ưu Windows:** Thiết kế ưu tiên màn hình máy tính/POS chạy Windows (từ `1280×720` trở lên, hỗ trợ DPI scaling `100%`, `125%`, `150%`), đảm bảo độ nét chữ ClearType/DirectWrite và hỗ trợ mượt cả chuột, bàn phím lẫn màn hình cảm ứng tại quầy.
- **Tham chiếu chuẩn mực:**
  - **Square POS:** Chia cột mạch lạc giữa khu vực chọn món và thanh đơn hàng/thanh toán cố định; vùng chạm lớn, phản hồi bấm tức thì; trạng thái offline/thanh toán hiển thị rõ ràng.
  - **Linear:** Đường viền cấu trúc `1px` sắc nét, phân lớp nền trung tính nhẹ nhàng, mật độ thông tin chặt chẽ nhưng thoáng mắt, ưu tiên phím tắt và focus ring chuẩn xác.
  - **Stripe Dashboard:** Phân cấp dữ liệu tài chính rõ ràng, dùng `tabular-nums` cho mọi cột số tiền, badge trạng thái kết hợp đủ **icon + nhãn chữ + màu sắc**.
- **Modern Minimal, Professional, Premium:** Loại bỏ trang trí dư thừa. Không sử dụng gradient màu mè, không dùng glassmorphism (`backdrop-filter: blur`) làm trang trí thẻ, không bo góc quá lớn kiểu "bong bóng", không hiệu ứng bay nhảy làm chậm tốc độ thao tác.

---

## 2. Hệ thống Màu sắc & Tương phản (WCAG 2.2 AA Verified)

Tất cả cặp màu chữ và viền tương tác dưới đây đã được kiểm tra đạt chuẩn WCAG AA (`>= 4.5:1` cho chữ thường/placeholder, `>= 3.0:1` cho viền control và chữ lớn). **Chế độ sáng (Light Mode)** là mặc định cho quầy pha chế có ánh sáng mạnh.

### 2.1. Bề mặt (Surfaces) & Đường viền (Borders)

| Token CSS | Giá trị Hex | Vai trò & Quy tắc sử dụng |
|---|---|---|
| `--color-bg-canvas` | `#F6F7F9` | Nền tổng thể của ứng dụng, tạo độ tách nhẹ với thẻ trắng mà không chói mắt |
| `--color-bg-surface` | `#FFFFFF` | Nền thẻ món POS, bảng dữ liệu, khung Order Rail, hộp thoại |
| `--color-bg-subtle` | `#EEF1F5` | Nền thanh điều hướng trái, header bảng, nhóm filter, chip chưa chọn |
| `--color-bg-hover` | `#E5E9F0` | Trạng thái di chuột trên các thành phần trung tính |
| `--color-bg-active` | `#DCE2EC` | Trạng thái nhấn giữ trên các thành phần trung tính |
| `--color-bg-disabled` | `#EEF1F5` | Nền vùng điều khiển bị vô hiệu hóa |
| `--color-border-subtle` | `#E2E8F0` | Viền cấu trúc `1px` cho thẻ, dòng bảng, vách ngăn pane |
| `--color-border-default` | `#7E8C9E` | Viền mặc định cho input, select, checkbox (tỷ lệ `3.42:1` trên `#FFFFFF`) |
| `--color-border-strong` | `#64748B` | Viền khi di chuột vào input/select |

### 2.2. Chữ viết (Ink / Typography Colors)

| Token CSS | Giá trị Hex | Tỷ lệ tương phản | Quy tắc sử dụng |
|---|---|---|---|
| `--color-text-primary` | `#111827` | `17.74:1` (trên `#FFFFFF`) | Tiêu đề, tên món, số tiền tổng, dữ liệu chính |
| `--color-text-secondary` | `#475569` | `7.58:1` (trên `#FFFFFF`) | Mô tả món, topping/modifier, nhãn form |
| `--color-text-muted` | `#526071` | `6.42:1` (trên `#FFFFFF`), `5.67:1` (trên `#EEF1F5`) | Timestamp, mã SKU, placeholder input, gợi ý phím tắt |
| `--color-text-disabled` | `#526071` | Giảm độ nhấn bằng ngữ cảnh `disabled` + `opacity: 0.6` | Văn bản trong nút/input không khả dụng |

### 2.3. Màu Tác vụ chính & Nhận diện BrewPOS

| Token CSS | Giá trị Hex | Tỷ lệ tương phản | Quy tắc sử dụng |
|---|---|---|---|
| `--color-primary` | `#1D4ED8` | `6.70:1` (với chữ `#FFFFFF`) | Nút tác vụ chính ("Thanh toán", "Lưu"), focus ring, tab đang chọn |
| `--color-primary-hover` | `#1E40AF` | `8.72:1` (với chữ `#FFFFFF`) | Hover của nút chính |
| `--color-primary-active` | `#1E3A8A` | `10.36:1` (với chữ `#FFFFFF`) | Active/nhấn giữ của nút chính |
| `--color-primary-subtle` | `#EFF6FF` | — | Nền thẻ món đang chọn, item menu đang active |
| `--color-primary-border` | `#93C5FD` | — | Viền làm nổi bật thẻ đang chọn |
| `--color-brand-accent` | `#6D3B1A` | `9.17:1` (trên `#FFFFFF`) | Chỉ dùng cho logo/nhận diện thương hiệu BrewPOS, không dùng làm màu CTA cạnh tranh với `--color-primary` |

### 2.4. Màu Trạng thái Vận hành & An toàn Dữ liệu

> **Nguyên tắc bắt buộc:** Không bao giờ chỉ dùng màu sắc để biểu đạt trạng thái. Mọi badge/banner trạng thái phải đi kèm **icon SVG rõ nghĩa + nhãn văn bản chính xác**.

| Ngữ cảnh BrewPOS | Text/Icon Token | Background Token | Border Token | Tỷ lệ tương phản |
|---|---|---|---|---|
| **Đã thanh toán / Online / Đã đồng bộ Cloudflare** | `--color-success` (`#15803D`) | `--color-success-bg` (`#F0FDF4`) | `--color-success-border` (`#86EFAC`) | `4.79:1` |
| **Chế độ Offline (SQLite) / Chờ đồng bộ** | `--color-warning` (`#92400E`) | `--color-warning-bg` (`#FFFBEB`) | `--color-warning-border` (`#FCD34D`) | `6.84:1` |
| **Đang đồng bộ / Đang xử lý** | `--color-info` (`#0369A1`) | `--color-info-bg` (`#F0F9FF`) | `--color-info-border` (`#7DD3FC`) | `5.57:1` |
| **Lỗi đồng bộ / Thanh toán thất bại / Hủy món (Void)** | `--color-danger` (`#B91C1C`) / Solid `#DC2626` | `--color-danger-bg` (`#FEF2F2`) | `--color-danger-border` (`#FCA5A5`) | `5.91:1` / `4.83:1` |

---

## 3. Hệ thống Chữ viết (Typography) & Tiền tệ VND

### 3.1. Họ font (Tối ưu tiếng Việt & Offline-first)

- **UI Sans (`--font-sans`):** `'Be Vietnam Pro', 'Segoe UI', system-ui, -apple-system, sans-serif`
  - `Be Vietnam Pro` hỗ trợ đầy đủ bảng dấu tiếng Việt (`Ă, Â, Đ, Ê, Ô, Ơ, Ư` và dấu thanh ghép), tránh lỗi rớt glyph hoặc lệch chiều cao dòng trên Windows.
  - Phải **tự lưu trữ (self-host)** file font `.woff2` nội bộ trong ứng dụng để khi mất mạng (offline POS) font không bị mất, với `'Segoe UI'` làm fallback đồng bộ chuẩn Windows.
- **Monospace (`--font-mono`):** `'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace`
  - Chỉ dùng cho mã đơn hàng (`#BP-0412`), mã SKU, mã tra cứu giao dịch, thời lượng kỹ thuật và nhãn phím tắt (`F9`, `Ctrl+K`). Không dùng monospace để trang trí nhãn thông thường.

### 3.2. Thang kích thước cố định (`rem`)

Giao diện POS/Admin dùng thang `rem` cố định (không dùng `clamp()` tự co giãn) để đảm bảo ổn định thị giác qua các màn hình Windows từ `1280px` đến `2560px`:

| Token | Kích thước | Line Height | Weight chuẩn | Mục đích |
|---|---|---|---|---|
| `--font-size-xs` | `0.75rem` (`12px`) | `1.4` | `500` | Kbd shortcut, timestamp phụ, badge phụ (không nhỏ hơn 12px) |
| `--font-size-sm` | `0.8125rem` (`13px`) | `1.4` | `400`–`500` | Ô bảng admin, ghi chú topping, breadcrumb |
| `--font-size-base` | `0.875rem` (`14px`) | `1.4` / `1.5` | `400`–`600` | Văn bản chuẩn, nút bấm, input, tên món POS |
| `--font-size-md` | `1rem` (`16px`) | `1.4` | `600` | Tiêu đề card, tiêu đề panel đơn hàng |
| `--font-size-lg` | `1.125rem` (`18px`) | `1.4` | `600` | Tiêu đề nhóm mục, tiêu đề modal |
| `--font-size-xl` | `1.375rem` (`22px`) | `1.25` | `700` | Tiêu đề trang, tổng tiền cần thanh toán |
| `--font-size-2xl` | `1.75rem` (`28px`) | `1.25` | `700` | Chỉ số KPI doanh thu/đơn hàng trên Dashboard |

### 3.3. Quy tắc hiển thị số & tiền VND

- **Bắt buộc `font-variant-numeric: tabular-nums`** (class `.tabular-nums`) cho mọi giá tiền, số lượng, tổng cộng, tiền thừa trả khách, phần trăm giảm giá và cột số trong bảng.
- **Định dạng VND chuẩn:** Sử dụng `Intl.NumberFormat('vi-VN')` kèm ký hiệu `\u00A0₫` (non-breaking space + `₫`), không số thập phân:
  - Đúng: `45.000 ₫`, `1.250.000 ₫`, `-15.000 ₫`
  - Sai: `45,000đ`, `45000 VND`, `45.000.00`
- **Chiều cao dòng tiếng Việt:** Tối thiểu `1.4` cho button/label có dấu tiếng Việt để không bao giờ bị cắt ngọn dấu mũ/dấu sắc ở nút gọn.

---

## 4. Hệ thống Icon

- **Thư viện chuẩn:** **Lucide Icons** (SVG inline hoặc `lucide-react`), độ dày nét đồng nhất **`strokeWidth={1.75}`** trên toàn bộ hệ thống.
- **Kích thước token:**
  - `--size-icon-sm` (`16px`): icon trong nút nhỏ, badge trạng thái, input prefix, hàng bảng.
  - `--size-icon-md` (`20px`): icon điều hướng sidebar, nút tiêu chuẩn, header POS.
  - `--size-icon-lg` (`24px`): trạng thái rỗng (empty state), cảnh báo lớn, kết quả thanh toán.
- **Cấm tuyệt đối emoji:** Không dùng emoji (`☕`, `🧾`, `✅`, `⚠️`, `⚙️`, `🔄`) làm icon điều hướng, nút chức năng, hoặc chỉ báo trạng thái.
- **Ngữ nghĩa A11y:** Icon trang trí đi kèm chữ bắt buộc có `aria-hidden="true"`; nút chỉ có icon bắt buộc có `aria-label` tiếng Việt rõ nghĩa.

---

## 5. Spacing, Border, Radius, Shadow & Motion

### 5.1. Spacing (Lưới `4px`)

Sử dụng chuẩn `--space-1` (`4px`) đến `--space-12` (`48px`):
- Khoảng cách nội bộ nhóm chặt (icon–text, badge padding): `4px`–`8px` (`--space-1`, `--space-2`).
- Padding nút và input tiêu chuẩn: ngang `12px`–`16px` (`--space-3`, `--space-4`).
- Padding thẻ / panel POS: `16px` (`--space-4`); panel modal / dashboard section: `20px`–`24px` (`--space-5`, `--space-6`).
- Khoảng cách giữa các vùng chạm nguy hiểm hoặc nút cộng/trừ: tối thiểu `8px` (`--space-2`).

### 5.2. Border & Radius

- Phân cấp thẻ bằng nền tương phản nhẹ + đường viền `1px solid var(--color-border-subtle)`.
- **Bo góc tiết chế (không bo quá lớn):**
  - `--radius-xs` (`4px`): badge vuông nhẹ, keycap phím tắt `<kbd>`.
  - `--radius-sm` (`6px`): button, input, select, item dropdown.
  - `--radius-md` (`8px`): POS menu card, bảng dữ liệu, panel nội dung.
  - `--radius-lg` (`10px`): modal/dialog, drawer xác nhận thanh toán.
  - `--radius-full` (`9999px`): chỉ dùng cho chấm tròn trạng thái (`8px`) hoặc pill đếm số nhỏ.

### 5.3. Shadow & Hiệu ứng

- Mặc định thẻ phẳng (`--shadow-none`) kết hợp viền `1px`.
- `--shadow-sm`: chỉ dùng cho nút chính hoặc thẻ nổi nhẹ khi hover/drag.
- `--shadow-md`: dropdown menu, popover chọn topping, tooltip.
- `--shadow-lg`: modal thanh toán, dialog xác nhận hành động quan trọng.
- **Hạn chế/Cấm:** Không dùng glassmorphism trang trí (`backdrop-filter`), không dùng gradient nhiều màu trên nền nút/card, không dùng box-shadow phát sáng neon.

### 5.4. Motion & Transitions

- Chỉ animate các thuộc tính thân thiện GPU hoặc chuyển màu trực tiếp (`transform`, `opacity`, `background-color`, `border-color`, `box-shadow`). **Cấm tuyệt đối `transition: all`.**
- Thời lượng chuẩn chế độ Operate:
  - `--duration-instant` (`100ms`): nhấn nút, chọn món trên POS.
  - `--duration-fast` (`150ms`): hover, mở menu, đổi tab.
  - `--duration-normal` (`220ms`): đóng/mở drawer, modal.
- Tôn trọng `@media (prefers-reduced-motion: reduce)` qua token `--duration-*` về `0ms` mà không ẩn thay đổi trạng thái.

---

## 6. Component Tái sử dụng & Bắt buộc đủ Trạng thái

Mọi component dùng chung (Button, MenuItemCard, OrderLineItem, Input, Select, DataTable, Modal/Dialog, StatusBanner, Toast) phải thiết kế và cài đặt **đầy đủ 7 trạng thái cốt lõi** (cộng thêm `selected` khi là phần tử có chọn):

| Trạng thái | Quy cách hiển thị chuẩn |
|---|---|
| **Default** | Màu bề mặt và viền theo token ngữ nghĩa; chữ đạt tối thiểu `4.5:1`. |
| **Hover** | Tăng tương phản nền (`--color-bg-hover` hoặc `--color-primary-hover`) trong `150ms`, con trỏ `pointer` nếu có thể bấm. Không làm xê dịch kích thước phần tử. |
| **Focus (`:focus-visible`)** | Đường viền kép `--color-focus-ring` (`outline: 2px solid #1D4ED8; outline-offset: 2px`), không bị che bởi sticky header/footer. |
| **Active (Pressed)** | Nền đậm hơn (`--color-bg-active` hoặc `--color-primary-active`) trong `100ms`; có thể dùng `scale(0.99)` nhẹ cho nút chạm POS. |
| **Disabled** | Giảm nhấn thị giác rõ rệt, `cursor: not-allowed`, thuộc tính HTML `disabled` thật (hoặc `aria-disabled="true"`), chặn mọi sự kiện click/submit. |
| **Loading** | Giữ nguyên kích thước nút/khung (tránh layout shift); hiển thị spinner Lucide `Loader2` xoay hoặc **skeleton ổn định** cho bảng/lưới; dùng `aria-busy="true"` và nhãn kết thúc bằng `…` (vd: `"Đang lưu…"`, `"Đang đồng bộ…"`). |
| **Empty** | Không để màn hình trắng hoặc câu cụt lủn. Hiển thị icon `24px`, tiêu đề giải thích lý do trống, và 1 nút hành động tiếp theo (vd: `"Chưa có món nào phù hợp"` + `"Xóa bộ lọc"`). |
| **Error** | Viền `--color-danger`, nền thông báo `--color-danger-bg`, icon cảnh báo rõ ràng, giải thích **chuyện gì đã xảy ra + cách khắc phục** ngay cạnh trường lỗi hoặc banner thao tác; **không** tự xóa dữ liệu người dùng vừa nhập. |
| **Selected** *(nếu có)* | Nền `--color-primary-subtle`, viền `--color-primary-border` (`#93C5FD`) hoặc indicator rõ ràng + `aria-pressed` / `aria-selected="true"`. |

---

## 7. Danh sách Cấm (Anti-Patterns)

1. Không viết mã màu hex, pixel spacing/radius/shadow trực tiếp trong component UI khi đã có token trong [`design-system/tokens.css`](design-system/tokens.css).
2. Không dùng emoji thay thế icon chức năng.
3. Không bỏ `outline: none` mà thiếu `:focus-visible` thay thế.
4. Không dùng `<div>` hoặc `<span>` gắn `onClick` thay cho `<button>` hoặc `<a>`.
5. Không dùng `transition: all`.
6. Không dùng card lồng card nhiều lớp viền/bóng, không thêm kicker/eyebrow chữ in hoa trên mọi tiêu đề, không dùng số thứ tự trang trí (`01 / 02 / 03`) khi không phải quy trình tuần tự.
