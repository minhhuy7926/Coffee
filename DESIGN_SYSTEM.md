# BrewPOS Design System

> **Phiên bản:** 3.0.0 (Đen trắng đồng thau — phương án B, chủ dự án duyệt 16/12/2026)  
> **Nguồn chân lý kỹ thuật (Design Tokens):** [`design-system/tokens.json`](design-system/tokens.json) (chuẩn W3C DTCG) và [`design-system/tokens.css`](design-system/tokens.css) (CSS Custom Properties).  
> **Phạm vi áp dụng:** Toàn bộ giao diện bán hàng tại quầy (STAFF Desktop), quản trị máy trạm (ADMIN Desktop) và quản trị từ xa (ADMIN Mobile iOS-first) của dự án **BrewPOS**.

---

## 1. Định hướng thẩm mỹ & Triết lý thiết kế

BrewPOS dùng ngôn ngữ **Đen trắng đồng thau**: nền trắng để làm việc, chữ và nút chính màu đen, đường kẻ `1px` thay cho bóng đổ, đồng thau chỉ làm điểm nhấn.

- **POS tại quầy (Windows, desktop-first):** lưới món nền trắng bên trái, **Order Rail màu đen** cố định bên phải (`--color-rail-*`), nút Thanh toán đồng thau trên nền đen — nhìn từ xa vẫn thấy tổng tiền và nút chốt.
- **Admin (web + iPhone):** nền xám đá rất nhạt, thẻ trắng viền mảnh, số liệu đen đậm `tabular-nums`; đồng thau dùng cho tab đang chọn, focus ring và nhãn nhấn.
- **Tiết chế:** không gradient, không glassmorphism, bo góc nhỏ (`4–10px`), một họ font Be Vietnam Pro.
- **Không bao giờ dùng màu thay cho ý nghĩa:** trạng thái tiền/đồng bộ luôn có icon + chữ.

---

## 2. Hệ thống Màu sắc & Tương phản (WCAG 2.2 AA)

Tỷ lệ tương phản tính trên nền `#FFFFFF` trừ khi ghi khác.

### 2.1. Bề mặt & Đường viền

| Token CSS | Giá trị | Vai trò |
|---|---|---|
| `--color-bg-canvas` | `#F5F5F4` | Nền ứng dụng |
| `--color-bg-surface` | `#FFFFFF` | Thẻ món, card, hộp thoại |
| `--color-bg-surface-muted` | `#F0EFEE` | Nền phụ |
| `--color-bg-subtle` | `#F5F5F4` | Header bảng, chip chưa chọn |
| `--color-bg-hover` / `-active` | `#EDEDEC` / `#E2E0DE` | Hover / nhấn trên phần tử trung tính |
| `--color-border-subtle` | `#E7E5E4` | Viền cấu trúc 1px |
| `--color-border-default` | `#8F8A85` (3.4:1) | Viền input/checkbox (đạt WCAG 1.4.11) |
| `--color-border-strong` | `#44403C` | Viền khi hover input |

### 2.2. Chữ

| Token CSS | Giá trị | Tương phản | Dùng cho |
|---|---|---|---|
| `--color-text-primary` | `#111111` | 18.9:1 | Tiêu đề, tên món, số tiền |
| `--color-text-secondary` | `#44403C` | 10.4:1 | Mô tả, nhãn form |
| `--color-text-muted` | `#6B6560` | 5.7:1 | Metadata, placeholder |

### 2.3. Tác vụ chính, Đồng thau & Order Rail tối

| Token CSS | Giá trị | Vai trò |
|---|---|---|
| `--color-primary` | `#111111` | Nút chính (chữ trắng 18.9:1); hover `#2A2A2A`, active `#000000` |
| `--color-primary-subtle` / `-border` | `#F6F0E4` / `#C9A46A` | Thẻ/tab đang chọn |
| `--color-brand-accent` | `#8A6A35` (4.9:1) | Chữ nhấn đồng thau trên nền trắng |
| `--color-focus-ring` | `#8A6A35` | Focus ring `2px` |
| `--color-rail-bg` / `-surface` / `-border` | `#111111` / `#1D1C1B` / `#34312E` | Order Rail, thẻ thành viên |
| `--color-rail-text` / `-muted` | `#FAFAF9` / `#B8B2AA` (8.9:1) | Chữ trên rail |
| `--color-rail-accent` + `--color-on-rail-accent` | `#C9A46A` + `#111111` | Nút Thanh toán trên rail (8.4:1) |
| `--color-rail-success` / `-warning` / `-danger` | `#7BD38F` / `#E9B872` / `#F19A9A` | Trạng thái trên nền đen (luôn kèm icon + chữ) |

Các token `--color-pastel-*` được giữ tên để tương thích nhưng nay trỏ về dải đồng thau/xám đá cho biểu đồ.

### 2.4. Màu Trạng thái Vận hành & An toàn Dữ liệu

> **Nguyên tắc bắt buộc:** Không bao giờ chỉ dùng màu sắc để biểu đạt trạng thái. Mọi badge/banner trạng thái phải đi kèm **icon SVG rõ nghĩa + nhãn văn bản chính xác**.

| Ngữ cảnh BrewPOS | Text/Icon Token | Background Token | Border Token |
|---|---|---|---|
| **Đã thanh toán / Online / Đã đồng bộ** | `--color-success` (`#2E6E46`, solid `#398456`) | `--color-success-bg` (`#ECF7F0`) | `--color-success-border` (`#B5DEC3`) |
| **Chế độ Offline / Chờ đồng bộ / Cảnh báo** | `--color-warning` (`#8A5300`, solid `#D99A3D`) | `--color-warning-bg` (`#FDF6E7`) | `--color-warning-border` (`#F0D59B`) |
| **Đang đồng bộ / Thông tin** | `--color-info` (`#266978`) | `--color-info-bg` (`#EDF6F8`) | `--color-info-border` (`#B6DCE3`) |
| **Lỗi / Thất bại / Hủy** | `--color-danger` (`#B53E3E`, solid `#D65B5B`) | `--color-danger-bg` (`#FDF0F0`) | `--color-danger-border` (`#F1C1C1`) |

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
- **Bo góc tiết chế:** `--radius-xs` `4px` (badge, `<kbd>`), `--radius-sm` `6px` (button, input), `--radius-md` `8px` (thẻ món, bảng, panel), `--radius-lg` `10px` (modal, drawer), `--radius-xl` `12px` (bottom sheet iPhone), `--radius-full` chỉ cho chấm trạng thái/pill đếm.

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
| **Focus (`:focus-visible`)** | Đường viền kép `--color-focus-ring` (`outline: 2px solid var(--color-focus-ring); outline-offset: 2px`), không bị che bởi sticky header/footer. |
| **Active (Pressed)** | Nền đậm hơn (`--color-bg-active` hoặc `--color-primary-active`) trong `100ms`; có thể dùng `scale(0.99)` nhẹ cho nút chạm POS. |
| **Disabled** | Giảm nhấn thị giác rõ rệt, `cursor: not-allowed`, thuộc tính HTML `disabled` thật (hoặc `aria-disabled="true"`), chặn mọi sự kiện click/submit. |
| **Loading** | Giữ nguyên kích thước nút/khung (tránh layout shift); hiển thị spinner Lucide `Loader2` xoay hoặc **skeleton ổn định** cho bảng/lưới; dùng `aria-busy="true"` và nhãn kết thúc bằng `…` (vd: `"Đang lưu…"`, `"Đang đồng bộ…"`). |
| **Empty** | Không để màn hình trắng hoặc câu cụt lủn. Hiển thị icon `24px`, tiêu đề giải thích lý do trống, và 1 nút hành động tiếp theo (vd: `"Chưa có món nào phù hợp"` + `"Xóa bộ lọc"`). |
| **Error** | Viền `--color-danger`, nền thông báo `--color-danger-bg`, icon cảnh báo rõ ràng, giải thích **chuyện gì đã xảy ra + cách khắc phục** ngay cạnh trường lỗi hoặc banner thao tác; **không** tự xóa dữ liệu người dùng vừa nhập. |
| **Selected** *(nếu có)* | Nền `--color-primary-subtle`, viền `--color-primary-border` (`#C9A46A`) hoặc indicator rõ ràng + `aria-pressed` / `aria-selected="true"`. |

---

## 7. Danh sách Cấm (Anti-Patterns)

1. Không viết mã màu hex, pixel spacing/radius/shadow trực tiếp trong component UI khi đã có token trong [`design-system/tokens.css`](design-system/tokens.css).
2. Không dùng emoji thay thế icon chức năng.
3. Không bỏ `outline: none` mà thiếu `:focus-visible` thay thế.
4. Không dùng `<div>` hoặc `<span>` gắn `onClick` thay cho `<button>` hoặc `<a>`.
5. Không dùng `transition: all`.
6. Không dùng card lồng card nhiều lớp viền/bóng, không thêm kicker/eyebrow chữ in hoa trên mọi tiêu đề, không dùng số thứ tự trang trí (`01 / 02 / 03`) khi không phải quy trình tuần tự.
