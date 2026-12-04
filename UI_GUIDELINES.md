# BrewPOS UI & UX Guidelines

> **Tài liệu liên quan:** [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) · [`AGENTS.md`](AGENTS.md) · [`design-system/tokens.css`](design-system/tokens.css)  
> **Mục tiêu:** Quy chuẩn trải nghiệm người dùng, quy trình thiết kế/kiểm thử đa độ phân giải, hỗ trợ Windows/Chuột/Bàn phím/Cảm ứng và bảo vệ tuyệt đối tính toàn vẹn nghiệp vụ của BrewPOS.

---

## 1. Kiến trúc Giao diện & Bố cục theo Ngữ cảnh

### 1.1. Giao diện POS Bán hàng tại Quầy (Desktop-First)

- **Bố cục chia vùng cố định (Split-Pane):**
  - **Top Status Bar (`48px–52px`):** Tên ca/quầy, thanh tìm kiếm nhanh (`Ctrl+K`), trạng thái mạng & đồng bộ Cloudflare, nút thao tác nhanh (giữ đơn, cài đặt, khóa màn hình).
  - **Khu vực Danh mục & Lưới món (Trái, linh hoạt):** Tabs/pills danh mục chạm nhanh (`min-height: 44px`), lưới món tối ưu số cột tự động theo chiều rộng (`3–4` cột ở `1280px–1366px`, `4–5` cột ở `1920px`, `5–6` cột ở `2560px`), hiển thị tên món tiếng Việt không bị cắt nghĩa và giá VND căn phải/dưới bằng `tabular-nums`.
  - **Order Rail / Hóa đơn hiện tại (Phải, `340px–380px`):** Ghim cố định cạnh phải để thu ngân luôn thấy danh sách món, modifier/topping, ghi chú, giảm giá, tạm tính, tổng tiền và nút **Thanh toán (`F9`)** cao `48px–52px` mà không phải cuộn tìm.
- **Vận hành một tầm nhìn:** Ở độ phân giải chuẩn Windows laptop `1280×720` và `1366×768` (kể cả khi Windows scale `125%`), thanh trạng thái, bộ lọc danh mục, lưới món và nút Thanh toán phải vừa khít chiều cao màn hình mà không làm mất nút thanh toán xuống dưới nếp gấp.

### 1.2. Trang Quản trị (Admin Dashboard — Desktop & Responsive Mobile)

- **Desktop (`>= 1024px`):** Sidebar điều hướng trái (`224px`, có thể thu gọn xuống icon-rail ở `1280px` nếu bảng nhiều cột) + vùng nội dung chính có `max-width` hợp lý cho biểu mẫu/văn bản và mở rộng hết cỡ cho bảng báo cáo/đơn hàng.
- **Mobile Responsive (`375px–430px`, kiểm chuẩn tại `390×844`):**
  - Chỉ áp dụng cho **trang quản trị** (xem doanh thu ca, tồn kho, lịch sử đơn, trạng thái đồng bộ từ xa).
  - Sidebar chuyển thành drawer trượt hoặc menu điều hướng gọn; bảng dữ liệu rộng chuyển sang dạng **danh sách thẻ tóm tắt có cấu trúc** hoặc bảng cuộn ngang có cột đầu cố định — tuyệt đối không để vỡ trang gây thanh cuộn ngang toàn viewport.
  - Mọi nút/link trên mobile admin phải đạt tối thiểu `44×44px` với khoảng cách tối thiểu `8px`.

---

## 2. Hỗ trợ Đa Phương thức Nhập liệu (Chuột · Bàn phím · Cảm ứng)

### 2.1. Chuột (Pointer: Fine)

- Mọi nút bấm và thẻ chọn được phải có `cursor: pointer` và phản hồi hover tức thì (`150ms`).
- Không giấu hành động quan trọng (xóa dòng đơn, sửa số lượng, retry sync) chỉ hiện khi `hover`, vì người dùng cảm ứng và bàn phím sẽ không thấy.
- Hạn chế `overflow` lồng nhau gây khó cuộn bằng con lăn chuột; thanh cuộn trên Windows gọn gàng, rõ độ tương phản.

### 2.2. Bàn phím & Tối ưu Bộ gõ Tiếng Việt (IME)

- **Điều hướng chuẩn:** Toàn bộ tác vụ bán hàng, chọn topping, nhập tiền khách đưa, lọc báo cáo và đóng mở modal phải thao tác được 100% bằng bàn phím (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Arrow keys`, `Esc`) với focus ring `:focus-visible` rõ nét.
- **Phím tắt POS gợi ý (nhất quán & có badge `<kbd>` gợi ý):**
  - `Ctrl + K` hoặc `/`: Focus vào ô tìm kiếm món/mã SKU.
  - `F2`: Mở ghi chú đơn / chọn khách hàng.
  - `F8`: Lưu tạm đơn hàng (Hold order).
  - `F9`: Mở màn hình thanh toán (khi giỏ hàng có ít nhất 1 món).
  - `Esc`: Đóng popover/modal đang mở hoặc xóa từ khóa tìm kiếm đang focus.
- **An toàn IME tiếng Việt (Telex / VNI):** Khi thu ngân đang gõ tiếng Việt trong ô tìm kiếm hoặc ghi chú (`event.isComposing === true` hoặc `event.keyCode === 229`), **tuyệt đối không** kích hoạt hành động gửi/thanh toán bằng phím `Enter` cho đến khi kết thúc tổ hợp gõ dấu.
- **Không chặn Paste:** Không được dùng `preventDefault()` trên sự kiện `onPaste` ở bất kỳ ô nhập liệu nào (mã voucher, số tham chiếu chuyển khoản, ghi chú).

### 2.3. Màn hình Cảm ứng (Touchscreen POS & Mobile)

- Vùng chạm tối thiểu **`44×44px`** cho mọi món trong menu, nút tăng/giảm số lượng (`-` / `+`), tab danh mục và nút bàn/khu vực.
- Áp dụng `touch-action: manipulation` để loại bỏ độ trễ double-tap zoom trên Windows touchscreen.
- Khi có hộp thoại/drawer mở, đặt `overscroll-behavior: contain` để tránh cuộn lan ra nền phía sau.
- Các hành động hủy đơn, xóa món hoặc hoàn tiền phải tách biệt khỏi nút thường tối thiểu `8px–12px` và yêu cầu bước xác nhận hoặc hoàn tác (undo) ngắn gọn — không xóa ngay chỉ với 1 cú chạm nhầm.

---

## 3. Quy chuẩn Tiếng Việt & Định dạng Tiền tệ VND

- **Định dạng VND thống nhất:** Dùng hàm helper tập trung sử dụng `Intl.NumberFormat('vi-VN')` (không cộng trừ hay làm tròn sai khác logic backend):
  ```ts
  const vndFormatter = new Intl.NumberFormat('vi-VN');
  export const formatVND = (amount: number): string => `${vndFormatter.format(amount)}\u00A0₫`;
  ```
- **Căn lề tài chính:** Tất cả giá đơn vị, thành tiền, giảm giá, tổng cộng, tiền khách đưa, tiền thối lại trong Order Rail và bảng báo cáo phải căn phải (right-aligned) và bật `font-variant-numeric: tabular-nums`.
- **Chống tràn và cắt chữ (Truncation Resilience):**
  - Thẻ flex chứa tên món tiếng Việt dài bắt buộc có `min-w-0` để xuống dòng tự nhiên tối đa 2 dòng (`line-clamp-2`) hoặc cho phép xem đầy đủ khi chọn/hover, **không** cắt cụt tên size/topping làm pha chế nhầm món (vd: *"Trà sữa Ô Long Nướng (L) - Ít đá - Trân châu trắng"*).
- **Văn phong giao diện (UX Copywriting):**
  - Ngắn gọn, chủ động, đúng ngữ cảnh quán cà phê Việt Nam.
  - Nút hành động phải nói rõ kết quả: `"Thanh toán 85.000 ₫"`, `"Lưu thực đơn"`, `"Đồng bộ ngay"` (tránh nhãn chung chung như `"Tiếp tục"`, `"Gửi"`, `"OK"`).
  - Thông báo lỗi phải chỉ rõ **vấn đề + hướng xử lý**: `"Không thể đồng bộ lên Cloudflare do mất kết nối mạng. Đơn hàng vẫn được lưu an toàn trên máy — bấm Thử lại khi có mạng."`

---

## 4. Nguyên tắc An toàn & Tính Toàn vẹn Dữ liệu (CRITICAL)

### 4.1. Ranh giới Không Được Phép Thay Đổi khi Chỉnh sửa UI

Khi thực hiện bất kỳ tác vụ thiết kế, refactor hay làm đẹp giao diện nào, **tuyệt đối không tự ý thay đổi**:
1. **Nghiệp vụ bán hàng:** Luồng tạo đơn, tách/gộp bàn, hủy/trả món, quy trình tính ca, in bill.
2. **Công thức doanh thu & tài chính:** Cách tính tạm tính, chiết khấu, phụ thu, VAT, doanh thu thuần, tiền thối, làm tròn VND. Giao diện chỉ **hiển thị** kết quả từ domain/backend, không tự tính lại bằng công thức khác.
3. **Dữ liệu SQLite:** Schema bảng, migration, câu lệnh SQL, transaction, cơ chế khóa ghi/đọc cục bộ.
4. **Cơ chế đồng bộ Cloudflare:** Hàng đợi sync, xung đột phiên bản, endpoint API, tần suất push/pull, retry policy.
5. **Backup & Khôi phục:** Lịch backup, định dạng snapshot, đường dẫn lưu trữ.
6. **Phân quyền (RBAC):** Quyền hạn của Thu ngân / Pha chế / Quản lý / Chủ quán. UI chỉ được ẩn/vô hiệu hóa điều khiển tương ứng với quyền đã xác định ở tầng nghiệp vụ, không tự nới lỏng hoặc bỏ qua kiểm tra quyền.

### 4.2. Yêu cầu Hiển thị Trung thực Trạng thái Hệ thống

| Trạng thái thực tế | Yêu cầu hiển thị UI bắt buộc | Nghiêm cấm |
|---|---|---|
| **Offline (Mất mạng / Không nối được Cloudflare)** | Hiển thị badge/banner màu cảnh báo (`--color-warning`) ghi rõ **"Đang chạy Offline · Lưu trên SQLite cục bộ"** kèm số bản ghi đang chờ đồng bộ (`N đơn chờ đồng bộ`). | Giả lập trạng thái online, ẩn dấu hiệu offline, hoặc báo "Đã đồng bộ" khi hàng đợi vẫn còn bản ghi chưa gửi. |
| **Đang đồng bộ Cloudflare** | Hiển thị trạng thái `--color-info` (`"Đang đồng bộ…"`), tiến độ rõ ràng, không khóa thao tác bán hàng offline nếu hệ thống cho phép bán song song. | Chặn màn hình POS bằng modal loading toàn trang gây gián đoạn bán hàng. |
| **Đồng bộ thành công / Lỗi đồng bộ** | Thành công: hiển thị mốc giờ đồng bộ gần nhất (`"Đã đồng bộ lúc 14:32"`). Lỗi: hiển thị `--color-danger` + lý do ngắn gọn + nút `"Thử lại đồng bộ"`. | Nuốt lỗi âm thầm (silent failure). |
| **Kết quả thanh toán** | Chỉ hiện màn hình/toast **"Thanh toán thành công"** sau khi giao dịch SQLite/payment đã commit thực sự; hiển thị mã hóa đơn, số tiền đã thu, tiền thối lại (`tabular-nums`). Nếu lỗi/timeout: giữ nguyên đơn hàng, hiện rõ lý do và cho phép thử lại hoặc đổi phương thức. | Dùng optimistic UI đánh dấu "Đã thanh toán" trước khi transaction cục bộ xác nhận thành công. |

---

## 5. Quy trình Thiết kế, Triển khai & Kiểm tra Giao diện (4 Skills + Visual QA)

Mỗi tính năng hoặc màn hình UI mới/sửa đổi của BrewPOS phải đi qua **đủ 4 bước chuyên nghiệp** dựa trên các skill đã cài đặt trong `.agents/skills/`:

1. **Bước 1 — Xác định Design System (`ui-ux-pro-max`):**
   - Tham chiếu [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) và `design-system/tokens.*` làm chuẩn gốc.
   - Nếu có thành phần mới (biểu đồ, lịch ca, bảng tồn kho), tra cứu thêm guideline/dữ liệu trong `.agents/skills/ui-ux-pro-max/data/` (hoặc chạy `search.py` nếu môi trường đã cài Python 3).
2. **Bước 2 — Triển khai Giao diện (`frontend-design`):**
   - Đọc `.agents/skills/frontend-design/SKILL.md`. Lên kế hoạch bố cục, phân cấp thị giác và tái sử dụng component từ hệ thống token tập trung trước khi viết code.
   - Giữ sự tiết chế, không đưa hoa văn/hiệu ứng AI cliché vào sản phẩm vận hành POS.
3. **Bước 3 — Đánh giá & Tinh chỉnh (`impeccable`):**
   - Đọc `.agents/skills/impeccable/SKILL.md`, `reference/operate.md` và `reference/craft-floor.md` (chú ý đang ở chế độ **Operate**).
   - Thực hiện rà soát theo tinh thần `critique` (trải nghiệm thao tác thu ngân/quản lý), `audit` (tương phản, kích thước chạm, responsive, token integrity), `harden` (tiếng Việt dài, offline, lỗi thanh toán, trạng thái rỗng/loading) và `polish`.
4. **Bước 4 — Kiểm tra Chuẩn Web (`web-design-guidelines`):**
   - Đọc `.agents/skills/web-design-guidelines/SKILL.md` và `references/command.md`.
   - Rà soát từng file UI sửa đổi theo danh sách kiểm tra Accessibility, Focus States, Forms, Animation, Typography, Content Handling, Performance, Touch & Interaction, Locale & i18n, xuất báo cáo dạng `file:line`.

### 5.1. Kiểm tra Trực quan Bắt buộc (Screenshots & Đa Độ phân giải)

Sau khi triển khai hoặc chỉnh sửa UI, **bắt buộc chạy ứng dụng thực tế và chụp ảnh màn hình** (qua trình duyệt DevTools/browser subagent, Playwright, hoặc `impeccable shot` khi engine sẵn sàng) để kiểm tra trực quan ở các kích thước sau:

| Nhóm kiểm tra | Độ phân giải | Trọng tâm kiểm tra |
|---|---|---|
| **Windows Laptop nhỏ** | `1280×720` | Toàn bộ màn hình POS + nút Thanh toán nằm gọn trong viewport, không bị tràn dọc/ngang, chữ tiếng Việt rõ |
| **Windows Laptop phổ thông** | `1366×768` | Mật độ lưới món, Order Rail `340–380px`, bảng Admin không bị bóp cột số tiền VND |
| **Desktop Full HD** | `1920×1080` | Phân bố khoảng trắng cân đối, không bị kéo giãn quá mức gây mỏi mắt |
| **Desktop QHD / Màn hình lớn** | `2560×1440` | Container trang Admin có độ rộng tối ưu cho khả năng đọc, lưới món POS giãn đều hợp lý |
| **Mobile (Trang Quản trị)** | `390×844` (hoặc `375×812`) | Điều hướng thu gọn mượt, không thanh cuộn ngang, thẻ báo cáo/đơn hàng đọc rõ, nút `>= 44×44px` |

> **Lưu ý kiểm thử:** Luôn chụp đủ cả các trạng thái **mặc định, đang chọn món, offline/chờ đồng bộ, lỗi, loading và empty** thay vì chỉ chụp màn hình hạnh phúc (happy path).
