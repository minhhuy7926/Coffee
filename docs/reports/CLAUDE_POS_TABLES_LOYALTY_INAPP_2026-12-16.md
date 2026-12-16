# Claude — Quản lý bàn, Tích điểm trong app POS và gọn giao diện (16/12/2026)

Theo yêu cầu chủ quán: "Làm trong app"; "cho chạy ngầm… quá nhiều chữ"; "xóa phần cỡ tạm, tôi chốt giá tiền"; "ở phần order sẽ có tích điểm bằng cách nhập số điện thoại".
Không đổi nghiệp vụ bán hàng, công thức tiền, SQLite/D1 schema, đồng bộ hay RBAC Cloud. Không deploy Cloud: các API dùng tới đã chạy trên production từ BP-17.

## Đã làm

| Phần | Thay đổi |
|---|---|
| Quản trị → **Quản lý bàn** (mới) | Đăng nhập một lần bằng tài khoản Admin Web (phiên giữ trong bộ nhớ, tối đa 8 giờ, gắn với phiên Quản trị viên của POS). Thêm, sửa, bật/tắt bàn; lưu xong máy kéo bàn về ngay. |
| Quản trị → **Tích điểm** (mới) | Dùng chung phiên Cloud. Cài quy tắc (mặc định điền sẵn quy tắc B: 10.000 ₫ = 1 điểm, 1 điểm = 500 ₫, tối thiểu 20, tối đa 100%, 12 tháng). Lưu xong máy này áp dụng ngay. |
| Panel đơn hàng: **SĐT khách tích điểm** (mới) | Nhập SĐT → khách cũ gắn vào đơn ngay; số mới hiện ô tên (không bắt buộc) + "Tạo & tích điểm". Khi Cloud chưa có quy tắc: "Tích điểm chưa bật: Chưa cài quy tắc tích điểm. Quản trị viên vào Quản trị → Tích điểm." |
| Thanh toán QR / SePay | Bỏ hộp vàng "Đang đối chiếu giao dịch…" và giờ kiểm tra. Còn một dòng "Đang chờ khách chuyển khoản — tự xác nhận khi tiền về" và nút "Kiểm tra lại". Việc kiểm tra 4 giây/lần vẫn chạy ngầm như cũ. |
| Hộp "Thanh toán thành công" | Bỏ: câu "đưa vào hàng đợi in bill", mã đơn lặp, hộp "Đã ghi nhận doanh thu" (tiền mặt), nút "Mở hàng đợi in bill" (trùng nút "Xem & In bill"), nút và hộp giải thích tem ly. Giữ: trạng thái đã thanh toán, "Chờ đồng bộ lên Cloud" (trung thực), tiền thừa, xác nhận SePay/QR, lỗi in, lỗi tem. |
| Tùy chỉnh món | Bỏ nhãn "Cỡ tạm (chưa chốt bảng giá)" và "Biến thể từ Cloud". Giá size giữ nguyên (+5.000 ₫ / +10.000 ₫). |

## File

- Mới: `src-tauri/src/cloud_admin_tables.rs`, `src/data/tables/cloudAdminTablesService.ts`, `src/components/admin/AdminTablesPanel.tsx`, `src/components/admin/AdminLoyaltyRulesPanel.tsx`, `src/components/admin/adminTables.css`, `src/components/pos/OrderLoyaltyPhone.tsx`, `src/components/pos/checkoutQuiet.css`, các test `AdminTablesPanel.test.tsx`, `OrderLoyaltyPhone.test.tsx`, `src-tauri/tests/tables_admin_worker_e2e.rs`, `apps/cloud-api/test/e2e/posTablesAdmin.e2e.mjs`.
- Sửa (đã sao lưu bản trước): `src-tauri/src/lib.rs` (7 lệnh `cloud_admin_*`), `DesktopAdminShell.tsx` (2 mục menu), `CheckoutDialog.tsx`, `ProductCustomizeDialog.tsx`, `OrderPanel.tsx`, `POSShellPage.tsx` (truyền 3 hàm tích điểm), `posOrderCoffee.css`, `data/loyalty/loyaltyService.ts` (câu thông báo chưa có quy tắc), `menuAutoPull.test.tsx` và `loyaltyCheckout.test.tsx` (theo chữ mới, không nới điều kiện).

## Kiểm chứng

| Kiểm tra | Kết quả |
|---|---|
| Rust `cargo test` | 82/82 PASS |
| Giao diện `vitest` toàn bộ | 26 file, 107/107 PASS (thêm 6 test mới) |
| `tsc` + `eslint` file đã sửa | PASS |
| POS → Worker cục bộ → D1 (`posTablesAdmin.e2e.mjs`, dữ liệu thử sinh ngẫu nhiên) | **24/24 PASS**: chưa nối Cloud, không phải Quản trị viên POS, sai mật khẩu đều bị chặn đúng; tạo B01/B02, trùng mã, mã sai, đổi tên + tắt B02; D1 đúng; màn bán hàng kéo được bàn, mở đơn tại Bàn 01, bàn tắt không chọn được; lưu quy tắc tích điểm, quy tắc sai bị chặn, màn bán hàng nhận quy tắc ngay; đăng xuất thu hồi phiên trên Cloud. File kết quả không chứa token hay mật khẩu. |
| Build `tauri build --no-bundle` | PASS; đã thay `%LOCALAPPDATA%\BrewPOS\brewpos-terminal.exe` (bản trước giữ ở `brewpos-terminal.prev-20261216-1943.exe`). App đang mở không bị tắt; mở lại app là dùng bản mới. |
| Ảnh chụp app thật ở các độ phân giải | **Chưa làm**: cần chủ quán mở lại app. Bản xem thử trình duyệt không có dịch vụ tích điểm nên không thay được. |

## Còn lại

1. Chủ quán mở lại app → Quản trị → Quản lý bàn: đăng nhập Admin Web, tạo bàn → Tích điểm: bấm Lưu quy tắc. Sau đó thử một đơn thật nhập SĐT.
2. Chụp kiểm tra giao diện 1280×720 → 2560×1440 trên app thật.
3. Điểm hết hạn sau 12 tháng: Cloud lưu số tháng nhưng chưa có việc tự trừ điểm hết hạn.
4. In bill đơn 0 ₫, máy in thật và chạy thử tại quán: chưa kiểm.

## Đợt 2 (16/12 tối) — theo ảnh chủ quán gửi

| Yêu cầu | Đã làm |
|---|---|
| Bỏ "Chờ đồng bộ lên Cloud" ở hộp Thanh toán thành công | Đã bỏ. Trạng thái đồng bộ vẫn hiện trung thực ở thanh trên cùng (huy hiệu "Cloud: …") và trong bill xem trước. |
| Ô Ghi chú bị viền đôi, bị cắt | Lỗi do quy tắc `.pos-customize__fold :focus-visible` vẽ thêm viền lên ô nhập bên trong. Giờ chỉ áp cho nút/tiêu đề; thêm khoảng đệm dưới. |
| Topping chọn ×1, ×2, ×3… | Bấm topping để chọn, rồi dùng nút − / + (tối đa ×5). Giá = giá topping × số phần. SQLite, bill in và Cloud đã hỗ trợ số lượng topping từ trước nên không đổi dữ liệu. Giỏ hàng và bill xem trước ghi "Trân châu ×2". |
| Ô tích điểm bị vỡ bố cục | Panel chỉ còn ô SĐT + "Tìm khách". Tìm xong mở hộp giữa màn: khách cũ hiện tên, SĐT che, số điểm → "Tích điểm cho đơn này"; số mới → tên (không bắt buộc) → "Tạo & tích điểm". |
| Nhân viên không có "Khóa phiên" | Ẩn nút với vai trò Nhân viên. Quản trị viên vẫn có. |
| Đóng ca xong phải đăng xuất | Sau khi chốt ca, nhân viên chỉ còn nút "Đăng xuất" (đóng hộp cũng đăng xuất). Quản trị viên có "Đăng xuất" và "Mở ca mới". |
| Đóng ca phải đếm số tờ | "Tiền thực đếm" chỉ hiển thị tổng tự tính từ bảng đếm, không gõ tay được; bỏ ô tích tắt bảng đếm. |

Test BP-12 (đóng ca) được sửa theo cách nhập mới: đếm 1×200.000 + 1×50.000 + 1×10.000 = 260.000 thay vì gõ 260.000. Kết quả mong đợi giữ nguyên: chênh lệch −10.000 ₫, bắt buộc ghi chú. Thêm kiểm tra: ô tiền đếm chỉ đọc, nhân viên chốt ca xong chỉ có Đăng xuất. BP-12 vẫn chờ chủ quán duyệt.

Kiểm chứng: `vitest` 28 file, 117/117 PASS (gồm test mới `toppingQuantity.test.tsx`); `tsc`, `eslint` PASS.

## Đợt 3 (21:25) — Duyệt ca, in PDF, biên bản A4

- **Duyệt ca:** Quản trị → bảng "Lịch sử ca gần nhất" có thêm nút "Duyệt" bên cạnh nhãn "Cần Admin duyệt".
  - Chỉ tài khoản ADMIN bấm được.
  - Thông tin duyệt (ai duyệt, lúc nào) lưu vào `app_metadata` (`shift_review_<shift_id>`), chỉ ghi lần đầu, không ghi đè.
  - Dòng ca trong `cash_shifts` vẫn giữ nguyên, vì trigger khóa không cho sửa ca đã chốt. Không đổi cấu trúc dữ liệu, không đổi đồng bộ.
  - Test Rust mở rộng: nhân viên bị từ chối; Admin duyệt được; bấm lần 2 không có tác dụng; số tiền giữ nguyên.
- **Hộp thanh toán thành công:**
  - Bỏ khung "SePay đã xác nhận…" và khung "Bill đang trong hàng đợi in".
  - Mã giao dịch còn 1 dòng nhỏ dưới nhãn. Dòng "Đã gửi lệnh in bill" chỉ hiện khi bill thực sự đã in.
  - Nút "In hóa đơn" tạo PDF ngay.
- **In PDF:** lệnh mới `export_receipt_pdf`, dùng Edge ẩn trên máy (`--print-to-pdf`).
  - Lưu vào `Documents\BrewPOS\HoaDon`, giấy khổ 58/80 mm, rồi tự mở file.
  - Bill đang chờ in đi qua đúng `dispatch_print_job`, nên vẫn ghi nhật ký `print_audit`.
  - Màn Hàng đợi in thêm lựa chọn "Lưu file PDF (chưa có máy in)", tự chọn sẵn khi máy chỉ có máy in ảo.
- **Biên bản A4:** dựng bằng `shiftReportHtml.ts`, lưu qua `export_document_pdf` vào `Documents\BrewPOS\BienBanCa`.
  - Gồm 5 mục và 3 chỗ ký, vừa 1 trang A4 (đã xuất thử bằng Edge).
  - Trước khi chốt ca là "bản nháp"; sau khi chốt in được bản chính thức.
- **Kiểm tra:** tsc PASS; vitest 30 file, 121/121 PASS; cargo test 87/87 PASS; build PASS.
- **Cài đặt:** cài lúc 21:24, SHA-256 bắt đầu bằng cf4c0724b06f3a9d. Bản 20:58 đổi tên thành `.prev-20261216-2058.exe`.
- **UNVERIFIED:** chưa bấm thử trên app thật (Duyệt, tạo PDF qua Tauri, mở file). Chưa chụp ảnh đa độ phân giải.

## Đợt 4 (17/12 00:10) — API duyệt ca từ xa trên Cloud (đã deploy theo lệnh chủ quán)

- **D1 migration `0019_shift_admin_reviews.sql`:**
  - Bảng `shift_admin_reviews`, lưu một quyết định cho mỗi ca; không sửa, không xóa được.
  - Bảng nhật ký `shift_review_audit`, chỉ được thêm, không sửa, không xóa.
  - Đã áp lên D1 `brewpos-free`.
- **Route mới `POST /api/v1/admin/shifts/:shift_id/review`:**
  - Chỉ Admin. Chưa đăng nhập → 401; tài khoản STAFF hoặc DEVICE → 403.
  - Ca không tồn tại → 404 `SHIFT_NOT_FOUND`.
  - Dữ liệu sai (decision khác APPROVED, note quá 300 ký tự, thiếu key) → 400.
  - Ca không có chênh lệch cần duyệt → 409 `SHIFT_REVIEW_NOT_REQUIRED`.
  - Gửi lại cùng key → 200 như lần đầu. Dùng cùng key cho ca khác → 409.
  - Duyệt lại bằng key mới → giữ quyết định đầu, kèm `already_reviewed`.
- **`GET /api/v1/admin/shifts`:**
  - Ghép thêm bảng duyệt. Ca đã duyệt có `needs_admin_review: false` và không còn tính vào `review_pending_count`.
  - Mỗi ca thêm các trường `review_status`, `review_note`, `reviewed_at_epoch`, `reviewed_by`.
  - POS đồng bộ lại ca không ghi đè được trạng thái APPROVED, vì nằm ở bảng riêng.
- **Test:** `test/shiftAdminReview.test.mjs` đạt.
  - Bộ đầy đủ: 29/31. Hai test hỏng là `loyalty` và `shiftsSyncGuard`; chạy riêng thì cả hai đạt (lỗi chập chờn của wrangler khi máy tải nặng).
- **Deploy:** Worker `brewpos-api-free`, Version ID `ef06a96f-5be2-4347-b9f1-4914599c9b96`.
  - Kiểm tra trên bản thật: `/health` 200; route mới và `/admin/shifts` khi chưa đăng nhập đều trả 401.
- **Rollback:** chạy `wrangler rollback -c wrangler.free.jsonc` để Worker về bản trước. Migration 0019 chỉ thêm bảng mới, để lại cũng không ảnh hưởng.
- **Còn thiếu:**
  - App iPhone (`apps/admin-web`) chưa có nút gọi API này.
  - POS Windows chưa kéo trạng thái duyệt từ Cloud về; nút Duyệt trên POS vẫn lưu riêng trên máy.
  - Chưa gọi thử với phiên Admin thật trên bản deploy.
