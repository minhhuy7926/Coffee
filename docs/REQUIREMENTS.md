# BrewPOS V1 — Đặc tả Yêu cầu Hệ thống (`REQUIREMENTS.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Tham chiếu liên kết:** [`BUSINESS_RULES.md`](BUSINESS_RULES.md) · [`DOMAIN_RULES.md`](DOMAIN_RULES.md) · [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`SECURITY_MODEL.md`](SECURITY_MODEL.md) · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) · [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md) · [`DECISIONS.md`](DECISIONS.md) · [`PAYMENT_TEST_PROPOSAL.md`](PAYMENT_TEST_PROPOSAL.md)
- **Chuẩn UI bắt buộc (Authoritative):** [`AGENTS.md`](../AGENTS.md) · [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md) · [`UI_GUIDELINES.md`](../UI_GUIDELINES.md) · [`design-system/tokens.json`](../design-system/tokens.json) · [`design-system/tokens.css`](../design-system/tokens.css)

> **Quy ước đánh dấu:** Các quy tắc được gắn nhãn **`[PROPOSED]`** là đề xuất mặc định hợp lý ở bước `BP-01`, cần chủ dự án phê duyệt hoặc điều chỉnh trước khi khóa implementation ở các phase sau.

---

## 1. Tổng quan Sản phẩm & Phạm vi V1

### 1.1. Mục tiêu sản phẩm
**BrewPOS V1** là hệ thống quản lý bán hàng offline-first dành cho **một quán cà phê cá nhân**, tối ưu tốc độ thao tác tại quầy, tính toàn vẹn dữ liệu tài chính bằng **INTEGER VND**, tự động in phiếu thanh toán khi giao dịch đã lưu an toàn, và đồng bộ lên Cloud để chủ quán theo dõi từ xa.

Hệ thống gồm 2 ứng dụng chính:
1. **BrewPOS Terminal (POS Desktop App):** Ứng dụng desktop Tauri 2 + React + TypeScript + Rust + SQLite cài trên máy Windows 10/11 x64 tại quầy thu ngân/pha chế; dùng cho order, thanh toán (`CASH` & `BANK_TRANSFER_QR`), tự động in hóa đơn nhiệt `58mm/80mm`, in lại hóa đơn, mở/chốt ca và lưu dữ liệu offline bền vững.
2. **BrewPOS Manager (Admin Web Dashboard):** Ứng dụng React responsive chạy trên trình duyệt máy tính hoặc điện thoại của chủ quán, kết nối Cloudflare Workers + D1 Free để quản lý thực đơn, theo dõi đơn hàng, xem doanh thu từ sổ cái (ledger), xuất báo cáo và giám sát tình trạng đồng bộ/backup/POS.

### 1.2. Vai trò người dùng (2 Roles)
| Vai trò | Mô tả | Nơi sử dụng | Nguyên tắc phân quyền |
|---|---|---|---|
| `STAFF` | Nhân viên bán hàng / thu ngân / pha chế | BrewPOS Terminal | Tạo/sửa đơn chưa thanh toán, thu tiền mặt, tạo yêu cầu QR, xem/in lại hóa đơn, mở/chốt ca; **không** sửa giá bán, **không** xóa/hoàn tiền đơn đã thanh toán, **không** xác nhận thủ công chuyển khoản, **không** đổi cấu hình hệ thống. |
| `ADMIN` | Chủ quán | BrewPOS Terminal + BrewPOS Manager | Toàn quyền vận hành của `STAFF` + quản lý menu/giá, quản lý tài khoản nhân viên, hủy/hoàn tiền có kiểm soát, xác nhận thủ công QR ngoại lệ (có audit log), cấu hình máy in/cửa hàng, xem báo cáo tài chính và thực hiện/kiểm tra backup/restore. |

### 1.3. Trong phạm vi (`IN-SCOPE V1`)
- Một cửa hàng duy nhất, một thiết bị POS chính tại quầy (`device_id` định danh duy nhất), múi giờ chuẩn `Asia/Ho_Chi_Minh` (`UTC+07:00`).
- Bán hàng tại quầy: danh mục, tìm kiếm món (hỗ trợ bộ gõ tiếng Việt IME), size/topping/ghi chú, bàn hoặc mang đi, lưu tạm đơn (`DRAFT`/`OPEN`), giảm giá đơn giản, hủy đơn chưa thanh toán.
- Hai phương thức thanh toán chính: **Tiền mặt (`CASH`)** (hoạt động offline 100%) và **Chuyển khoản QR (`BANK_TRANSFER_QR`)** qua Payment Provider Adapter (chờ xác nhận webhook từ provider qua Cloudflare Workers + D1).
- **Tự động in phiếu thanh toán** qua hàng đợi in bền vững SQLite (`PrintQueue`) ngay sau khi giao dịch thanh toán được xác nhận và `COMMIT` an toàn; hỗ trợ in lại có nhãn `"BẢN SAO"`.
- Quản lý ca làm việc (mở ca, thu/chi tiền mặt trong ca, chốt ca, đối soát tiền mặt kỳ vọng vs thực đếm).
- Đồng bộ bất đồng bộ qua `sync_outbox` lên Cloudflare Workers + D1 Free; backup cục bộ sang ổ đĩa thứ hai + tùy chọn R2.
- Trang quản trị BrewPOS Manager responsive cho desktop & mobile.

### 1.4. Ngoài phạm vi (`OUT-OF-SCOPE V1`)
- Mô hình SaaS / Multi-Tenant / quản lý nhiều chi nhánh.
- Vai trò `Super Admin` hoặc hệ thống cấp phép/bản quyền thương mại.
- Ứng dụng native Android / iOS (Admin dùng Web responsive).
- Quản lý kho nguyên liệu định lượng chuyên sâu (BOM, xuất nhập tồn nguyên liệu).
- Chương trình khách hàng thân thiết (Loyalty), tích điểm, ví thành viên hoặc AI chatbot.
- Xuất hóa đơn điện tử hợp pháp (HĐĐT kết nối cơ quan thuế).
- Đồng bộ đa máy POS bán song song (multi-POS active-active conflict resolution).

---

## 2. Yêu cầu Môi trường Phát triển, CI, Production & Cloud

| Lớp môi trường | Công nghệ & Cấu hình chính thức | Vai trò & Giới hạn kiểm thử |
|---|---|---|
| **`MACOS_DEV`** (Development) | `macOS` (Apple Silicon `arm64`), Google Antigravity, Node.js, React + TypeScript, Rust + Cargo + SQLite, Tauri 2 dev | Phát triển, unit tests, integration tests SQLite/domain, UI preview/responsive trên trình duyệt. **Không** cài Windows SDK/MSVC trực tiếp trên Mac; **không** suy diễn PASS cho tính năng Windows từ kết quả trên macOS. |
| **`WINDOWS_CI`** (CI Runner) | GitHub Actions `windows-latest` runner | Kiểm tra biên dịch Windows Tauri 2 (`.exe`/`.msi`), Rust/TS unit & integration tests trên Windows. |
| **`WINDOWS_REAL`** (Production Target) | `Windows 10/11 x64`, Tauri 2 Desktop App, SQLite local DB, WebView2 Runtime, máy in nhiệt `58mm/80mm`, Windows installer `.exe`/`.msi` | Bắt buộc kiểm chứng thực tế WebView2, DPI (`100%`/`125%`/`150%`), font/IME tiếng Việt, in bill nhiệt `58/80mm`, cài đặt/nâng cấp installer và pilot cuối trước go-live. |
| **Cloud** | Cloudflare Workers, Cloudflare D1 Free, Cloudflare R2 (tùy chọn), React Admin Dashboard | API xác thực thiết bị/Admin, nhận webhook thanh toán, đồng bộ idempotent D1, phục vụ BrewPOS Manager trong hạn mức Free-tier. |

---

## 3. Yêu cầu Chức năng POS tại Quầy (`BrewPOS Terminal`)

Mọi nghiệp vụ dưới đây tuân thủ chi tiết quy tắc tiền tệ và trạng thái tại [`BUSINESS_RULES.md`](BUSINESS_RULES.md).

### 3.1. Tìm kiếm món (`FR-POS-01`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Nhân viên đã đăng nhập vào BrewPOS Terminal; danh mục sản phẩm đã được nạp từ SQLite cục bộ.
- **Inputs:** Từ khóa tìm kiếm theo tên món tiếng Việt (có dấu hoặc không dấu `[PROPOSED]`) hoặc mã SKU; phím tắt `Ctrl+K` hoặc `/`.
- **Business rules:** Lọc realtime từ dữ liệu SQLite cục bộ; hỗ trợ bộ gõ Telex/VNI (`isComposing === true` hoặc `keyCode === 229` không kích hoạt hành động phụ khi nhấn `Enter`).
- **State transitions:** Không làm thay đổi trạng thái đơn hàng hoặc sổ cái.
- **Data persistence:** Chỉ đọc `products` từ SQLite; không ghi DB.
- **Error handling:** Khi không có món khớp, hiển thị Empty State chuẩn (`icon 24px` + `"Chưa có món nào phù hợp"` + nút `"Xóa bộ lọc"`).
- **Acceptance criteria:** Gõ tiếng Việt có dấu không bị nuốt chữ hay tự submit; tìm kiếm phản hồi nhanh hoàn toàn offline; nút xóa bộ lọc khôi phục đủ danh sách món.

### 3.2. Phân loại danh mục (`FR-POS-02`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Có ít nhất một danh mục sản phẩm đang hoạt động (`is_active = 1`).
- **Inputs:** Chọn tab/pill danh mục (bao gồm mục `"Tất cả"`) bằng chuột, cảm ứng (`>= 44×44px`) hoặc bàn phím (`Tab`/`Arrow`/`Enter`).
- **Business rules:** Kết hợp đồng thời với bộ lọc từ khóa tìm kiếm; món hết hàng (`is_available = 0`) vẫn hiển thị rõ nhãn `"Hết món"` nhưng không cho thêm vào giỏ (hoặc vô hiệu hóa nút chọn).
- **State transitions:** Chỉ thay đổi bộ lọc UI (`selected_category_id`).
- **Data persistence:** Chỉ đọc `categories` và `products` từ SQLite.
- **Error handling:** Danh mục trống hiển thị thông báo rõ ràng kèm nút quay về `"Tất cả"`.
- **Acceptance criteria:** Chuyển danh mục không giật layout; món hết hàng có trạng thái trực quan khác biệt (không chỉ dùng màu sắc) và không thể thêm vào giỏ hàng.

### 3.3. Giỏ hàng — Tạo/sửa món, size, topping, số lượng, ghi chú (`FR-POS-03`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Đơn hàng hiện tại ở trạng thái `DRAFT` hoặc `OPEN` (hoặc tạo mới một đơn `DRAFT`); nhân viên đang trong ca mở `[PROPOSED — xem quy tắc mở ca ở FR-POS-13]`.
- **Inputs:** Chọn món, chọn size (M/L…), chọn 0..N topping, nhập ghi chú dòng món (tối đa `120` ký tự `[PROPOSED]`), bấm `+`/`-` số lượng hoặc xóa dòng.
- **Business rules:**
  - Đơn giá dòng = `unit_price + sum(size_delta + topping_prices)` tính bằng `INTEGER VND`.
  - Thành tiền dòng = `line_unit_price * quantity` (`quantity >= 1`).
  - Các dòng có cấu hình size/topping/ghi chú khác nhau được tách thành dòng riêng; giống hệt nhau có thể gộp hoặc tăng số lượng.
  - Khi thêm món vào đơn, **snapshot** tên món, giá gốc, size, topping và giá topping được gắn cố định với dòng đơn.
- **State transitions:** Tạo mới đơn `DRAFT` (khi thêm món đầu tiên vào giỏ trống) hoặc cập nhật nội dung đơn `DRAFT`/`OPEN`.
- **Data persistence:** Lưu tạm trên memory/local state cho `DRAFT` chưa lưu hoặc ghi bảng `orders` / `order_items` trong SQLite khi bấm `"Lưu đơn"` / `"Thanh toán"`.
- **Error handling:** Không cho giảm số lượng `< 1` qua nút `-` (giảm về `0` hoặc bấm nút xóa phải tách khoảng cách an toàn `>= 8px` và có xác nhận/undo nhẹ); cảnh báo nếu chọn món vừa được cập nhật `"Hết món"`.
- **Acceptance criteria:** Thay đổi menu/giá sau đó không làm biến đổi thành tiền của các đơn đã lưu/đã thanh toán; phép tính khớp 100% tập mẫu `2 × (30.000 + 5.000) = 70.000 ₫`.

### 3.4. Lưu đơn chưa thanh toán (`FR-POS-04`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Giỏ hàng có ít nhất 1 món; đơn chưa ở trạng thái `PAID`, `CANCELLED`, `REFUNDED`.
- **Inputs:** Nút `"Lưu đơn"` hoặc phím tắt `F8`; thông tin bàn hoặc nhãn mang đi.
- **Business rules:** Lưu đơn hàng xuống SQLite cục bộ với trạng thái `OPEN`, giữ nguyên snapshot giá và tùy chọn tại thời điểm lưu để phục vụ nhiều bàn/khách đợi thanh toán sau.
- **State transitions:** `DRAFT` → `OPEN` (hoặc giữ `OPEN` khi cập nhật).
- **Data persistence:** Ghi nguyên tử bảng `orders` và `order_items` (kèm snapshot giá) vào SQLite.
- **Error handling:** Nếu ghi SQLite thất bại, giữ nguyên giỏ hàng trên UI và hiển thị banner lỗi rõ nguyên nhân; không báo `"Đã lưu đơn"` giả lập.
- **Acceptance criteria:** Thoát ứng dụng và mở lại, đơn `OPEN` được khôi phục nguyên vẹn món, size, topping, ghi chú và tổng tiền.

### 3.5. Chỉnh sửa đơn (`FR-POS-05`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Đơn đang ở trạng thái `DRAFT` hoặc `OPEN` và **chưa có** `ConfirmedPayment` hay `PaymentRequest` đang khóa (`PENDING` cần hủy/hết hạn trước khi đổi tổng tiền `[PROPOSED]`).
- **Inputs:** Mở đơn từ danh sách đơn đang mở, thêm/bớt món, sửa ghi chú, đổi bàn/mang đi hoặc áp dụng giảm giá.
- **Business rules:** Cấm tuyệt đối sửa món/giá trên đơn đã `PAID`, `CANCELLED` hoặc `REFUNDED`. Nếu đơn đang có `PaymentRequest` QR `PENDING`, phải hủy/làm hết hạn request cũ trước khi cho phép đổi tổng tiền đơn để tránh lệch số tiền trên mã QR.
- **State transitions:** `OPEN` → `OPEN` (tăng `revision` cục bộ); bị chặn nếu `status IN ('PAID','CANCELLED','REFUNDED')`.
- **Data persistence:** Cập nhật `orders` & `order_items` trong SQLite transaction, ghi `updated_at` và `updated_by`.
- **Error handling:** Từ chối kèm thông báo rõ nếu đơn đã thanh toán hoặc đang khóa chờ xác nhận chuyển khoản.
- **Acceptance criteria:** Không thể sửa giá/số lượng đơn `PAID` kể cả qua API nội bộ Rust; chỉnh sửa đơn `OPEN` phản ánh ngay sau khi lưu.

### 3.6. Quản lý bàn (`FR-POS-06`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Danh sách khu vực/bàn (vd: `Bàn 01`..`Bàn 20` `[PROPOSED]`) được cấu hình trong hệ thống.
- **Inputs:** Chọn chế độ `"Tại quán"` và chọn mã bàn cho đơn.
- **Business rules:** Hiển thị trạng thái bàn (`Trống` / `Đang phục vụ` dựa trên các đơn `OPEN`/`PAYMENT_PENDING`); hỗ trợ chuyển bàn cho đơn `OPEN` `[PROPOSED]`. Một bàn có thể cho phép hoặc không cho phép nhiều đơn cùng lúc `[PROPOSED: mặc định 1 đơn OPEN chính/bàn, có thể mở thêm đơn phụ nếu cần]`.
- **State transitions:** Cập nhật `service_mode = 'DINE_IN'` và `table_label` trên đơn `DRAFT`/`OPEN`.
- **Data persistence:** Lưu trong trường `service_mode`, `table_id`/`table_label` của bảng `orders`.
- **Error handling:** Cảnh báo khi chọn bàn đang có đơn `OPEN` khác (cho phép mở xem đơn đó hoặc tạo đơn tách rõ ràng).
- **Acceptance criteria:** Thao tác gán/đổi bàn trên đơn `OPEN` tồn tại sau restart và hiển thị đúng trên phiếu thanh toán.

### 3.7. Mang đi (`FR-POS-07`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Nhân viên đang tạo hoặc sửa đơn `DRAFT`/`OPEN`.
- **Inputs:** Chọn chế độ `"Mang đi"` (có thể tùy chọn số thẻ chờ hoặc tên khách ngắn).
- **Business rules:** Đặt `service_mode = 'TAKEAWAY'`, không bắt buộc chọn bàn; hóa đơn hiển thị rõ `"Mang đi"` thay cho số bàn.
- **State transitions:** Cập nhật `service_mode = 'TAKEAWAY'`, xóa liên kết bàn nếu chuyển từ Tại quán sang Mang đi.
- **Data persistence:** Lưu trong `orders.service_mode = 'TAKEAWAY'` và `orders.note`/`pickup_tag`.
- **Error handling:** Đảm bảo không lỗi validation thiếu `table_id` khi chọn Mang đi.
- **Acceptance criteria:** Tạo và thanh toán đơn Mang đi không cần chọn bàn; phiếu thanh toán in đúng chữ `"Mang đi"`.

### 3.8. Giảm giá (`FR-POS-08`)
- **Actor:** `STAFF` (theo hạn mức cấu hình `[PROPOSED]`), `ADMIN` (toàn quyền).
- **Preconditions:** Đơn ở trạng thái `DRAFT` hoặc `OPEN`, `subtotal_vnd > 0`.
- **Inputs:** Chọn loại giảm giá (`FIXED_VND` — số nguyên VND, hoặc `PERCENT` — phần trăm nguyên `0..100` `[PROPOSED]`) và lý do giảm giá.
- **Business rules:**
  - Tổng giảm giá `discount_vnd` phải thỏa mãn `0 <= discount_vnd <= subtotal_vnd`; tổng thanh toán `total_vnd = subtotal_vnd - discount_vnd >= 0` (tuyệt đối không âm).
  - Nếu tính theo `%`, làm tròn bằng công thức số nguyên xác định (`floor` hoặc `half_up` về `INTEGER VND` — chốt chi tiết trong [`BUSINESS_RULES.md`](BUSINESS_RULES.md)).
  - `[PROPOSED]` Giới hạn `STAFF` chỉ được giảm đến một ngưỡng phần trăm/số tiền nhất định hoặc yêu cầu PIN `ADMIN` cho giảm giá lớn/100%.
- **State transitions:** Cập nhật `discount_type`, `discount_value`, `discount_vnd`, `total_vnd` trên đơn `DRAFT`/`OPEN`.
- **Data persistence:** Lưu trên bảng `orders` và ghi nhận lý do giảm giá trong metadata/audit khi chốt đơn.
- **Error handling:** Nhập số âm, ký tự không hợp lệ hoặc số tiền giảm vượt `subtotal_vnd` bị chặn ngay tại validation Rust và hiển thị lỗi inline tiếng Việt.
- **Acceptance criteria:** Đơn giảm giá không bao giờ cho `total_vnd < 0`; số liệu giảm giá trên POS, phiếu in và Admin Dashboard khớp chính xác từng đồng.

### 3.9. Hủy đơn & Hoàn tiền (`FR-POS-09`)
- **Actor:**
  - Hủy đơn chưa thanh toán (`DRAFT`/`OPEN`): `STAFF`, `ADMIN`.
  - Hủy/Hoàn tiền đơn đã thanh toán (`PAID`): **Chỉ `ADMIN`** (bắt buộc nhập mật khẩu/PIN Admin và lý do).
- **Preconditions:** Đơn tồn tại; chưa ở trạng thái `CANCELLED` hoặc `REFUNDED`.
- **Inputs:** Chọn thao tác `"Hủy đơn"` hoặc `"Hoàn tiền"`, nhập lý do bắt buộc.
- **Business rules:**
  - Đơn `DRAFT`/`OPEN` (chưa `PAID`): chuyển sang `CANCELLED`; nếu có `PaymentRequest` QR đang `PENDING`, hủy/đóng request đó để tránh thanh toán nhầm sau khi hủy (nếu tiền vẫn về muộn → quy trình đối soát `NEEDS_REVIEW`).
  - Đơn đã `PAID`: **không được phép** xóa hoặc sửa trực tiếp bản ghi tiền cũ; `ADMIN` tạo sự kiện hoàn tiền bù trừ (`REFUND` / `COMPENSATING_VOID`) có chữ ký/audit trail, cập nhật trạng thái đơn sang `REFUNDED` và Payment sang `REFUNDED`.
  - Hoàn tiền tiền mặt trong ca đang mở làm giảm tiền mặt kỳ vọng của ca (`CASH_REFUND`).
- **State transitions:** `DRAFT`/`OPEN` → `CANCELLED`; `PAID` → `REFUNDED`.
- **Data persistence:** Lưu nguyên tử `orders.status`, `FinancialLedgerEntry` bù trừ (nếu hoàn tiền), `audit_logs`, `sync_outbox`.
- **Error handling:** Tài khoản `STAFF` gọi API hủy/hoàn đơn `PAID` bị từ chối ở tầng Rust/Worker (`403 Forbidden`); bấm hoàn tiền lặp lại cho đơn đã `REFUNDED` bị chặn hoàn toàn (không hoàn quá 1 lần).
- **Acceptance criteria:** Không có bản ghi `FinancialLedgerEntry` cũ bị `DELETE`/`UPDATE`; hoàn tiền được phản ánh đúng trong ca làm việc và báo cáo doanh thu thuần Admin.

### 3.10. Thanh toán Tiền mặt & QR Chuyển khoản (`FR-POS-10`)
- **Actor:** `STAFF`, `ADMIN` (xác nhận thủ công ngoại lệ QR chỉ dành cho `ADMIN`).
- **Preconditions:** Đơn hợp lệ ở trạng thái `OPEN`/`DRAFT` có ít nhất 1 món, `total_vnd >= 0` (với QR chuyển khoản: `total_vnd > 0` và POS có kết nối tới Cloud API/Provider); có ca làm việc đang mở `[PROPOSED — bắt buộc mở ca trước khi thu tiền tại quầy]`.
- **Inputs:** Chọn phương thức (`Tiền mặt` hoặc `Chuyển khoản QR`). Với `CASH`: nhập tiền khách đưa (`tendered_vnd >= total_vnd`), bấm `"Xác nhận đã nhận tiền"`. Với `BANK_TRANSFER_QR`: tạo Payment Request, hiển thị QR và chờ xác nhận webhook từ Worker/Provider.
- **Business rules, State transitions, Persistence & Errors:** Đặc tả đầy đủ tại Mục 7–12 của tài liệu này, [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) và [`BUSINESS_RULES.md`](BUSINESS_RULES.md).
- **Acceptance criteria:** Không xác nhận `PAID` trước SQLite `COMMIT`; không tạo giao dịch trùng khi double-click hoặc duplicate webhook; sau khi thanh toán hợp lệ và `COMMIT` thành công, tự động đẩy 1 `PrintJob` (`AUTO_RECEIPT`) vào `PrintQueue` để Print Worker in bill.

### 3.11. In lại hóa đơn (`FR-POS-11`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Đơn hàng đã ở trạng thái `PAID` (hoặc có `ConfirmedPayment` hợp lệ).
- **Inputs:** Nút `"In lại hóa đơn"` tại màn hình chi tiết đơn / kết quả thanh toán / hàng đợi in.
- **Business rules:** Tạo mới một `PrintJob` loại `REPRINT` độc lập; phiếu in lại **bắt buộc có nhãn `"BẢN SAO"`**; ghi `audit_logs` (ai in lại, lúc nào, cho đơn nào); **tuyệt đối không** tạo mới `Payment` hay `FinancialLedgerEntry`.
- **State transitions:** Tạo `PrintJob` (`type = REPRINT`) đi qua `PRINT_PENDING` → `PRINTING` → `PRINTED` / `PRINT_FAILED` / `PRINT_UNKNOWN`. Không đổi trạng thái đơn/tiền.
- **Data persistence:** Ghi `print_jobs` và `audit_logs` vào SQLite.
- **Error handling:** Nếu máy in offline/lỗi, chuyển `PrintJob` sang `PRINT_FAILED`, thông báo lỗi rõ và giữ nguyên đơn `PAID`.
- **Acceptance criteria:** In lại 3 lần liên tiếp không làm thay đổi tổng tiền thu hoặc số bản ghi `FinancialLedgerEntry`; bản in có rõ nhãn `"BẢN SAO"` và ghi đủ 3 dòng audit.

### 3.12. Lịch sử đơn (`FR-POS-12`)
- **Actor:** `STAFF`, `ADMIN`.
- **Preconditions:** Nhân viên đã đăng nhập (POS hiển thị dữ liệu cục bộ; Admin hiển thị dữ liệu đồng bộ trên D1).
- **Inputs:** Lọc theo ngày (`Asia/Ho_Chi_Minh`), trạng thái (`OPEN`, `PAID`, `CANCELLED`, `REFUNDED`, `NEEDS_REVIEW`), phương thức (`CASH`, `BANK_TRANSFER_QR`) hoặc tìm theo mã đơn (`#BP-...`).
- **Business rules:** Hiển thị trung thực trạng thái thanh toán, trạng thái in bill (`PRINTED`/`PRINT_FAILED`/`PRINT_UNKNOWN`) và trạng thái đồng bộ (`LOCAL_COMMITTED`/`PENDING_SYNC`/`CLOUD_ACKNOWLEDGED`). Chi tiết đơn hiển thị đúng snapshot món/giá lúc bán.
- **State transitions:** Chỉ đọc danh sách; cho phép mở lại đơn `OPEN`, in lại đơn `PAID`, hoặc `ADMIN` kích hoạt hoàn tiền/xử lý `NEEDS_REVIEW`.
- **Data persistence:** Đọc từ SQLite (POS) hoặc D1 qua Workers API có pagination (Admin).
- **Error handling:** Nếu mạng mất trên Admin, báo lỗi rõ; trên POS vẫn tra cứu lịch sử cục bộ bình thường.
- **Acceptance criteria:** Chi tiết đơn trên POS và trên Admin khớp nhau 100% sau đồng bộ; trạng thái in và sync hiển thị chính xác.

### 3.13. Mở ca & Chốt ca (`FR-POS-13`)
- **Actor:** `STAFF`, `ADMIN` (duyệt xử lý chênh lệch lớn hoặc xem lịch sử toàn bộ ca: `ADMIN`).
- **Preconditions:**
  - Mở ca: Chưa có ca nào ở trạng thái `SHIFT_OPEN` trên thiết bị POS.
  - Chốt ca: Đang có 1 ca `SHIFT_OPEN`; nên xử lý/nhắc các đơn `OPEN` hoặc `PaymentRequest` đang `PENDING` trước khi đóng ca.
- **Inputs:**
  - Mở ca: Tiền mặt đầu ca (`opening_float_vnd >= 0` INTEGER VND), ghi chú mở ca.
  - Trong ca: Thu/chi tiền mặt ngoài bán hàng (`CASH_IN` / `CASH_OUT` kèm lý do bắt buộc).
  - Chốt ca: Tiền mặt thực đếm (`counted_cash_vnd >= 0`), ghi chú chênh lệch.
- **Business rules:**
  - `expected_cash_vnd = opening_float_vnd + cash_sales_vnd + cash_in_vnd - cash_out_vnd - cash_refunds_vnd`.
  - **Không** cộng doanh thu chuyển khoản QR vào `expected_cash_vnd` (chỉ hiển thị thành dòng tổng hợp riêng: `confirmed_qr_vnd`).
  - `variance_vnd = counted_cash_vnd - expected_cash_vnd` (âm = thiếu két, dương = thừa két — luôn hiển thị tường minh, không che giấu).
  - Giao dịch QR về muộn sau khi ca đã đóng không tự sửa số liệu `expected_cash_vnd` của ca đã chốt mà đi qua sự kiện đối soát riêng (chi tiết tại [`BUSINESS_RULES.md`](BUSINESS_RULES.md)).
- **State transitions:** `SHIFT_OPEN` → `SHIFT_CLOSED` (bất biến sau khi đóng).
- **Data persistence:** Ghi nguyên tử bảng `shifts`, `cash_movements` / `FinancialLedgerEntry`, `sync_outbox` vào SQLite.
- **Error handling:** Cấm mở 2 ca song song; từ chối tiền đầu ca/thực đếm âm; nếu có `PaymentRequest` QR đang `PENDING` lúc chốt ca, hiển thị cảnh báo rõ để nhân viên kiểm tra trước khi chốt.
- **Acceptance criteria:** Khớp chuẩn tập mẫu kiểm thử: `200.000 + 90.000 - 30.000 - 10.000 + 20.000 = 270.000 ₫`; đếm `260.000 ₫` → chênh lệch `-10.000 ₫`; QR `80.000 ₫` không làm đổi `expected_cash_vnd`.

---

## 4. Yêu cầu Thanh toán, Tự động In & Giao diện Thanh toán

### 4.1. Hai phương thức thanh toán & Yêu cầu tự động in
1. **`CASH` (Tiền mặt):** Hoạt động hoàn toàn offline trên SQLite; chỉ xác nhận đã thu tiền sau `COMMIT` nguyên tử (Order Snapshot + Payment + Financial Event + Sync Outbox + Print Job), sau đó tự động gửi lệnh in ra máy in nhiệt.
2. **`BANK_TRANSFER_QR` (Chuyển khoản QR):** POS tạo `PaymentRequest` duy nhất → Cloud Worker tạo QR qua Payment Provider Adapter → khách quét/chuyển khoản → Provider gửi webhook đã xác thực tới Cloudflare Worker → Worker kiểm tra tham chiếu, số tiền, tiền tệ, tài khoản nhận và ghi D1 idempotent → POS đồng bộ về lưu SQLite nguyên tử + tạo `PrintJob` → tự động in bill.
3. **Bắt buộc:** Không tự in phiếu `"Đã thanh toán"` khi chưa có `ConfirmedPayment` đã lưu an toàn; lỗi máy in không làm rollback giao dịch tài chính. (Chi tiết đầy đủ tại [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) và [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md)).

### 4.2. Yêu cầu Giao diện Thanh toán (`UI Requirements`)
Tuân thủ tuyệt đối [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md), [`UI_GUIDELINES.md`](../UI_GUIDELINES.md) và bộ token `design-system/tokens.*`:
- **Hai lựa chọn phương thức rõ ràng:** Tab/nút chuyển đổi lớn (`>= 44×44px`, `:focus-visible`, `aria-pressed`) giữa **`Tiền mặt`** và **`Quét QR chuyển khoản`**.
- **Giao diện Tiền mặt (`CASH`):**
  - Numeric keypad chạm/bấm lớn (`>= 44×44px`), hỗ trợ nhập bàn phím vật lý (`0-9`, `Backspace`, `Enter`).
  - Gợi ý mệnh giá nhanh bằng nút chạm (`Vừa đủ`, `50.000 ₫`, `100.000 ₫`, `200.000 ₫`, `500.000 ₫` `[PROPOSED]` — hiển thị động các mệnh giá hợp lệ `>= total_vnd`).
  - Hiển thị rõ với `tabular-nums`: **Tổng tiền cần thu**, **Tiền khách đưa**, **Tiền thừa trả khách** (hoặc cảnh báo thiếu tiền nếu `< total_vnd`).
  - Nút **`"Xác nhận đã nhận tiền"`** (`--color-primary` `#1D4ED8`, trạng thái loading `"Đang xử lý…"` chống double-click).
- **Giao diện QR Chuyển khoản (`BANK_TRANSFER_QR`):**
  - Khung mã QR kích thước lớn, tương phản cao trên nền trắng (`#FFFFFF`) để camera điện thoại quét nhanh.
  - Hiển thị đầy đủ bằng `JetBrains Mono` cho mã định danh & `tabular-nums` cho tiền: **Tổng tiền chính xác**, **Tên ngân hàng**, **Tên chủ tài khoản nhận**, **Nội dung chuyển khoản** (mã tham chiếu duy nhất + nút sao chép không chặn paste).
  - Bắt buộc phân biệt 4 trạng thái qua **Icon Lucide + Nhãn chữ + Màu sắc token** (cập nhật qua `aria-live="polite"`):
    1. **Đang chờ thanh toán (`PENDING`):** `--color-info` (`#0369A1`), kèm đếm ngược hết hạn nếu provider hỗ trợ.
    2. **Thanh toán thành công (`CONFIRMED`):** `--color-success` (`#15803D`), tự động kích hoạt in bill và hiển thị trạng thái in.
    3. **Thanh toán cần kiểm tra (`NEEDS_REVIEW`):** `--color-warning` (`#92400E`), giải thích lý do (vd: chuyển sai số tiền / hết hạn / đối soát thủ công).
    4. **Lỗi kết nối / Hết hạn / Thất bại (`FAILED` / `EXPIRED` / Offline):** `--color-danger` (`#B91C1C`) hoặc `--color-warning` kèm thông báo cụ thể (không tự đánh dấu PAID).
- **Ràng buộc thẩm mỹ & A11y (Áp dụng Frontend Design & Web Design Guidelines):**
  - Giữ nguyên `Be Vietnam Pro` (self-hosted `.woff2`), `JetBrains Mono` cho mã đơn/mã tham chiếu, Lucide SVG (`strokeWidth={1.75}`), **cấm** emoji thay icon, **cấm** gradient/glassmorphism trang trí, **cấm** `transition: all`, line-height tối thiểu `1.4` cho nhãn tiếng Việt.

### 4.3. Nội dung Phiếu Thanh toán & Cấu hình In
- **18 hạng mục bắt buộc trên bill:** Tên quán, Địa chỉ/SĐT (nếu cấu hình), Mã đơn, Ngày giờ thanh toán, Nhân viên, Bàn hoặc Mang đi, Danh sách món, Size/Topping, Số lượng, Đơn giá, Thành tiền dòng, Giảm giá, Tổng thanh toán, Phương thức thanh toán, Tiền khách đưa & tiền thừa (nếu `CASH`), Mã tham chiếu giao dịch (nếu `BANK_TRANSFER_QR`), Trạng thái `"Đã thanh toán"`, Lời cảm ơn.
- **Phân biệt pháp lý:** Phiếu in là **phiếu thanh toán bán lẻ nội bộ của cửa hàng**, không phải hóa đơn điện tử hợp pháp theo quy định thuế.
- **Bản in lại:** Bắt buộc ghi rõ **`"BẢN SAO"`** trên đầu/tiêu đề phiếu.
- **Cấu hình in (do `ADMIN` quản lý trên Terminal):**
  - Tự động in sau thanh toán: **`ON` mặc định** (Admin được phép bật/tắt).
  - Chọn máy in mặc định trên hệ thống Windows.
  - Chọn khổ giấy (`58mm` hoặc `80mm`).
  - Nút `"In thử"` (Test Print), `"Xem trước bill"` (Receipt Preview), `"In lại"` (Reprint), màn hình xem **Print Queue** và hiển thị lỗi máy in chi tiết.

---

## 5. Yêu cầu Admin Dashboard (`BrewPOS Manager`)

1. **Dashboard:** Doanh thu hôm nay (`Asia/Ho_Chi_Minh`), doanh thu theo khoảng ngày, tổng số đơn, doanh thu tiền mặt, doanh thu chuyển khoản **đã xác nhận**, tổng hoàn tiền, số đơn chưa hoàn thành, top món bán chạy, biểu đồ doanh thu (tính hoàn toàn từ `FinancialLedgerEntry`, không tính từ `PaymentRequest` đang chờ hay `PrintJob`).
2. **Menu:** Quản lý danh mục; thêm/sửa/ẩn sản phẩm; chỉnh giá bán (`INTEGER VND`); quản lý size/topping; bật/tắt trạng thái còn/hết món (tăng `menu_revision` để POS đồng bộ xuống mà không làm đổi giá đơn cũ).
3. **Orders:** Lịch sử đơn hàng (lọc ngày, trạng thái, phương thức, phân trang), chi tiết đơn khớp snapshot POS, phương thức & trạng thái thanh toán, trạng thái in bill (nếu đã đồng bộ), thao tác hủy/hoàn tiền (`ADMIN`), xử lý đơn `NEEDS_REVIEW`.
4. **Staff:** Quản lý tài khoản nhân viên (`STAFF`/`ADMIN`), đặt lại mật khẩu/PIN, khóa/vô hiệu hóa tài khoản, xem audit log thao tác nhạy cảm.
5. **Reports:** Bộ lọc theo khoảng ngày, phương thức thanh toán, ca làm việc; xuất báo cáo **CSV / Excel / PDF**; gắn nhãn rõ độ mới dữ liệu (data freshness) và số sự kiện POS chưa đồng bộ (nếu có).
6. **System Health:** Trạng thái POS online/offline, mốc `Last Sync`, số giao dịch chờ đồng bộ (`Pending Transactions`), mốc `Last Backup`, cảnh báo `Backup Failure`, `Printer Status` (nếu POS gửi telemetry), và `App Version`.
7. **Cảnh báo dữ liệu trễ (Stale Data Warning — Bắt buộc):** Khi POS đang offline hoặc còn sự kiện chưa đồng bộ/chưa ACK, mọi màn hình Dashboard/Orders/Reports trên Admin phải hiển thị banner cảnh báo rõ ràng (không giả vờ số liệu Cloud là đầy đủ 100%).

---

## 6. Yêu cầu Phi chức năng (`NFR`)

- **Hiệu năng tại quầy:** Mở giao diện bán hàng, tìm món và thêm món vào giỏ mượt mà offline trên phần cứng Windows phổ thông (`1280×720` đến `2560×1440`, DPI `100%`/`125%`/`150%`), thao tác thanh toán không bị đóng băng bởi tác vụ mạng hoặc máy in.
- **Độ tin cậy & Toàn vẹn dữ liệu:** SQLite bật `WAL` + `synchronous = FULL` + `foreign_keys = ON`; toàn bộ ghi nhận tài chính chạy trong transaction nguyên tử; chịu được mất điện/crash đột ngột.
- **Giới hạn Cloudflare Free-tier:** Thiết kế batch sync, pagination, chỉ mục D1 hợp lý, không polling dày đặc khi idle, tách ảnh sản phẩm (nếu có) khỏi luồng dữ liệu tài chính; hiển thị cảnh báo rõ khi chạm giới hạn hoặc lỗi mạng.
- **Responsive & Đa phương thức nhập:** POS hỗ trợ chuột, bàn phím 100% (`Tab`, `Enter`, `Esc`, `Ctrl+K`, `F2`, `F8`, `F9`), IME tiếng Việt an toàn và màn hình cảm ứng (`>= 44×44px`). Admin Dashboard responsive tốt trên desktop lẫn mobile (`390×844` / `375×812`).
- **Ngôn ngữ & Định dạng:** 100% tiếng Việt tự nhiên, `Intl.NumberFormat('vi-VN')` kèm `\u00A0₫` và `tabular-nums`.

---

## 7. Bảng Truy vết Yêu cầu (`Traceability Checklist` cho `BP-01`)

| Hạng mục kiểm tra (`TC-BP01`) | Tài liệu đáp ứng | Trạng thái bao phủ |
|---|---|---|
| `TC-BP01-01`: Đủ tình huống nghiệp vụ (`order states`, `cash`, `QR transfer`, `cancel/refund`, `shifts`, `Staff/Admin`, không lẫn `SaaS/đa chi nhánh`) | `REQUIREMENTS.md` (Mục 1, 3, 4, 5) · `BUSINESS_RULES.md` · `PAYMENT_FLOW.md` · `PRINTING_ARCHITECTURE.md` | Bao phủ đầy đủ trong đặc tả |
| `TC-BP01-02`: Quy tắc tài chính (`INTEGER VND`, `price snapshot`, `immutable ledger`, `refund event`, `idempotency/retry`) | `BUSINESS_RULES.md` (Mục 1–6) · `DOMAIN_RULES.md` · `PAYMENT_FLOW.md` | Không mâu thuẫn giữa các tài liệu |
| `TC-BP01-03`: Giới hạn offline (`offline cash`, `unverified QR`, `stale dashboard`, `offline role revocation`, `pending OWNER decisions`) | `REQUIREMENTS.md` (Mục 4, 5) · `BUSINESS_RULES.md` (Mục 4) · `SECURITY_MODEL.md` · `DECISIONS.md` | Liệt kê đầy đủ ràng buộc & điểm chờ duyệt |
