# Brief phối hợp BrewPOS — 16/12/2026

Người điều phối: Claude Code. Chủ dự án dán brief này vào **Antigravity IDE**. Codex cũng chạy trong Antigravity IDE nên cũng nhận brief qua đó: mỗi agent làm đúng phần mang tên mình.
Claude không liên lạc trực tiếp được với hai bên. Mọi kết quả phải được báo lại cho chủ dự án, kèm file đã sửa và kết quả test.

## Quy tắc chung (bắt buộc)

1. Chỉ sửa file thuộc phần của mình (bảng dưới). Cần sửa file của bên khác thì ghi đề nghị vào báo cáo, không tự sửa.
2. Đọc file ngay trước khi sửa. Thư mục **không phải git**: sao lưu file trước khi sửa và không ghi đè thay đổi của người khác.
3. Tuân thủ `AGENTS.md`: không tự đổi nghiệp vụ bán hàng, công thức tiền, schema/SQL SQLite và D1, đồng bộ Cloudflare, backup và RBAC. Muốn đổi thì phải được chủ dự án cho phép bằng văn bản.
4. Không deploy. Không đưa mật khẩu, token, dữ liệu khách hoặc file credentials vào code, log, ảnh chụp hay chat.
5. Các bước rủi ro cao (BP-10..15, 17..18, 20, 25, 27..28, 30..32) dừng ở `AWAITING_OWNER_ACCEPTANCE`. Không tự chuyển sang bước BP kế tiếp.
6. Báo cáo kết quả theo 3 mức: **PASS** (có bằng chứng chạy thật), **UNVERIFIED** (chưa chạy được) và **BLOCKED** (thiếu thiết bị, quyền hoặc dữ liệu). Không coi Mac PASS là Windows PASS.

## Phân chia file

| Phần | Chủ sở hữu | Ghi chú |
|---|---|---|
| `design-system/**`, `DESIGN_SYSTEM.md` | Claude | Token phương án B đã xong ngày 16/12. Cần token mới thì đề nghị Claude thêm. |
| `apps/cloud-api/**` | Claude | Đã sửa auth (đổi mật khẩu, logout, khóa đăng nhập), đang chờ `DUYET BP-17`. |
| `apps/admin-web/**` (web + iPhone) | Claude | |
| `apps/pos-desktop/src/**` (giao diện React của POS) | **Antigravity** | |
| `apps/pos-desktop/src-tauri/**` (Rust, SQLite, SePay, sync) | **Codex** | Chỉ được kiểm chứng và viết test. Đổi logic thì phải được chủ dự án duyệt. |
| `README`, chuẩn bị repo GitHub CV | Codex soát, Claude viết | |

## Việc của Antigravity: giao diện POS Windows theo phương án B

Tham chiếu mockup: https://claude.ai/artifact/Fnsk3Cr9GLB1pwMCwoaiar (artboard "B · Đen trắng đồng thau").

**Đã có sẵn:**
- `tokens.css` đã đổi sang phương án B, nên POS đã tự đổi màu: nút chính đen, focus màu đồng thau, bo góc 4/6/8/10.
- Token mới cho Order Rail tối: `--color-rail-bg`, `--color-rail-surface`, `--color-rail-border`, `--color-rail-text`, `--color-rail-muted`, `--color-rail-accent`, `--color-on-rail-accent`, `--color-rail-success`, `--color-rail-warning` và `--color-rail-danger`.

**Việc cần làm:**
1. **Order Rail tối:**
   - Cart và tổng tiền nằm trên `--color-rail-bg`.
   - Nút "Thanh toán N ₫" dùng `--color-rail-accent` với chữ `--color-on-rail-accent`, cao ≥ 48px.
   - Trạng thái QR/SePay trên rail luôn có icon và chữ, không chỉ dựa vào màu.
2. **Rà soát cả `components/pos`, `auth`, `shifts` và `admin` sau khi đổi token:**
   - Không còn chỗ nào giả định nền sage.
   - Không còn hex cứng.
   - Chữ trên nền đen đạt AA.
3. **Đăng nhập:** tách rõ hai lối vào **Nhân viên** và **Quản trị** trên màn đăng nhập POS. Chỉ đổi giao diện, giữ nguyên RBAC.
4. **Trạng thái:** đủ loading, empty, error, offline ("Đang chạy Offline · N đơn chờ đồng bộ") và đồng bộ chậm.
   - Chỉ hiện "Đã thanh toán" khi SQLite hoặc SePay đã xác nhận.
   - Nút "Khách báo đã chuyển khoản" không được đổi trạng thái sang đã thanh toán.
5. **Chụp ảnh thật** ở 1280×720, 1366×768, 1920×1080 và 2560×1440 cho các màn:
   - đăng nhập
   - mở ca
   - bán tại bàn và mang đi
   - chờ QR, QR đã xác nhận, QR lỗi
   - in hóa đơn
   - chốt ca
6. **Tích điểm:** chủ dự án đã chọn quy tắc B, cho dùng điểm tới 100% hóa đơn (xem `docs/LOYALTY_PROPOSAL.md`).
   - Được phép thiết kế và dựng sẵn giao diện, dùng dữ liệu giả và tắt bằng cờ, chưa nối dữ liệu thật:
     - hộp "Khách có muốn tích điểm không?"
     - nhập số điện thoại, có kiểm tra định dạng
     - xác nhận khách bằng số đã che
     - thẻ thành viên tối
   - **Chưa** nối vào luồng thanh toán thật, vì phần schema SQLite và D1 vẫn chờ chủ dự án cho phép.

Chạy test POS hiện có, ví dụ `npx vitest run` trong `apps/pos-desktop`, và báo lại kết quả.

## Việc của Codex: kiểm chứng nghiệp vụ, không đổi logic

1. **Đối soát SePay đầu-cuối** (POS Windows → SePay → D1 → Admin):
   - Đọc `src-tauri/src/storage/sepay.rs`, `apps/cloud-api/src/bankConnect.ts` và `docs/PAYMENT_FLOW.md`.
   - Viết hoặc chạy test cho các tình huống:
     - webhook hợp lệ
     - webhook gửi lại hai lần
     - sai số tiền
     - đến muộn sau khi hủy đơn
     - mất mạng rồi gửi lại hàng đợi
   - Lập bảng đối soát PASS/UNVERIFIED/BLOCKED. Phần nào cần giao dịch tiền thật thì ghi BLOCKED và để chủ quán tự làm.
2. **R2 backup/restore:** chạy `apps/cloud-api/test/r2Backups.test.mjs` cùng test phía POS. Ghi rõ restore đã được thử trên máy nào.
3. **Hàng đợi đồng bộ offline:** kiểm chứng đơn, ca và thực đơn không bị nhân đôi khi gửi lại.
4. **Kiểm tra trước khi đẩy GitHub (chỉ đọc):**
   - Liệt kê file nhạy cảm, gồm `.env`, `*.db`/`*.sqlite`, file chứa token hoặc mật khẩu, dữ liệu khách thật và build lớn.
   - Đề xuất `.gitignore`. Không xóa file.
5. Không deploy, không chạm vào `apps/admin-web` và `apps/cloud-api/src`. Nếu thấy lỗi thì ghi vào báo cáo, Claude sẽ sửa.

## Mẫu báo cáo gửi lại chủ dự án

```
Bên: Antigravity | Codex
File đã sửa: <đường dẫn> (đã sao lưu ở <đường dẫn>)
Lệnh test + kết quả: <lệnh> → <x passed / y failed>
Ảnh chụp: <thư mục>
PASS / UNVERIFIED / BLOCKED: <bảng>
Đề nghị cho bên khác: <nếu có>
```

---

## Bổ sung 16/12 (tối): Tích điểm — chủ dự án đã cho phép đổi schema

**Quy tắc đã chốt:**
- 1 điểm cho mỗi 10.000 ₫ thực thu.
- 1 điểm = 500 ₫ khi đổi, đổi tối thiểu 20 điểm.
- Được trả **tới 100% hóa đơn** bằng điểm.
- Điểm hết hạn sau 12 tháng. Hiện mới lưu thông số, chưa tự động trừ điểm hết hạn.

Chi tiết xem `docs/LOYALTY_PROPOSAL.md`.

**Phía Cloud đã xong (Claude), chỉ chạy trên máy, chưa deploy:**
- D1 `apps/cloud-api/migrations/0017_loyalty.sql`
- API `apps/cloud-api/src/loyalty.ts`
- Test `apps/cloud-api/test/loyalty.test.mjs` (PASS)
- Màn Admin "Khách hàng"

### Hợp đồng API cho POS (token DEVICE)

| Lệnh | Mục đích |
|---|---|
| `GET /api/v1/devices/self/loyalty/rules` | Trả `{ active: {rule_version, earn_unit_vnd, point_value_vnd, min_redeem_points, max_redeem_percent, expiry_months} \| null }`. Nếu `null` thì **không** tích và không đổi điểm. |
| `GET /api/v1/devices/self/loyalty/customers?phone=0912345123` | Trả `{found:false}` hoặc `{found, customer_id, display_name, phone_masked, balance}`. Số sai định dạng trả 400 `INVALID_PHONE`. |
| `POST /api/v1/devices/self/loyalty/sync` | Body `{customers:[...], entries:[...]}`, tối đa 50 mục. Trả kết quả từng mục. Nếu có mục `NEEDS_RECONCILIATION` thì trả HTTP 409. |

**Một khách hàng trong body:** `{customer_id (8–64 ký tự [A-Za-z0-9_-]), phone, display_name?}`.

**Một bút toán trong body:**
- Trường: `{entry_id, customer_id, kind, points, order_id, reference_id?, idempotency_key, rule_version?, occurred_at_epoch}`.
- `kind` là một trong: `EARN`, `REVERSE`, `REDEEM`, `REDEEM_REVERSE`.
- `idempotency_key` **bắt buộc** đúng dạng `EARN:<order_id>`, `REDEEM:<order_id>`, `REVERSE:<refund_event_id>` hoặc `REDEEM_REVERSE:<reference_id>`. Sai dạng thì Cloud trả 400.

**Kết quả từng mục:**

| Trạng thái | Ý nghĩa | POS làm gì |
|---|---|---|
| `ACK_NEW` / `ACK_DUPLICATE` | Đã ghi | Xóa khỏi hàng đợi |
| `PENDING_ORDER` | Đơn hoặc lần hoàn tiền chưa lên D1 | Giữ trong hàng đợi, gửi lại **sau khi** sự kiện bán/hoàn đã ACK |
| `REJECTED` + `code` | Dữ liệu sai: `POINTS_MISMATCH`, `RULES_NOT_CONFIGURED`, `BELOW_MIN_REDEEM`, `UNKNOWN_CUSTOMER`, `REVERSE_EXCEEDS_REFUND`… | Không gửi lại; hiện cho quản lý thấy |
| `NEEDS_RECONCILIATION` + `code` | Cần quản lý xử lý: `INSUFFICIENT_BALANCE`, `PHONE_ALREADY_REGISTERED` (kèm `existing_customer_id`), `ENTRY_CONFLICT` | Hiện cho quản lý thấy |

**Cloud tự tính lại điểm EARN** bằng `floor(total_vnd của đơn đã đồng bộ / earn_unit_vnd)`. POS phải gửi đúng con số đó.

### Việc mới của Codex: tích điểm phía POS (`apps/pos-desktop/src-tauri/**`)

1. **Migration SQLite `015_loyalty`**, nâng `LATEST_SCHEMA_VERSION` lên 15:
   - `loyalty_customers`
   - `loyalty_ledger` chỉ thêm, có trigger chặn UPDATE/DELETE, `idempotency_key UNIQUE`, chỉ mục duy nhất cho mỗi đơn với EARN và REDEEM
   - `loyalty_rule_cache`
   - `order_loyalty`: đơn gắn khách nào, số điểm đổi
   - hàng đợi gửi lên Cloud: dùng outbox hiện có hoặc bảng riêng có retry
   - Thiết kế giống D1 `0017`.
2. **Ghi `EARN` trong cùng transaction SQLite với việc đơn chuyển sang `PAID`:**
   - tiền mặt: khi chốt
   - QR: **chỉ** khi SePay `CONFIRMED`
   - Không ghi gì khi QR đang chờ, thanh toán lỗi hoặc hủy.
   - Khách báo "đã chuyển" mà chưa có xác nhận thì không được tính.
   - Nếu chưa có quy tắc trong cache thì không ghi.
3. **Hoàn tiền:** ghi `REVERSE` trong cùng transaction với hoàn tiền. Số điểm trừ = số đã tích − floor(phần còn giữ / 10.000). Nếu đơn có đổi điểm thì ghi thêm `REDEEM_REVERSE`.
4. **Đổi điểm:**
   - Ghi thành một dòng giảm giá "Đổi điểm". Không thêm phương thức thanh toán mới.
   - Số dư không được âm; tối thiểu 20 điểm; tối đa `max_redeem_percent` của tạm tính.
   - Phần trả bằng điểm không sinh điểm.
   - **Đơn 0 ₫ (trả 100% bằng điểm): chủ quán đã cho phép ngày 16/12.** Cloud nhận đơn này qua migration D1 `0018_zero_total_orders.sql`. Hợp đồng gửi lên:
     - `event_type: "CASH_SALE"`, `amount_vnd: 0`.
     - **Bắt buộc** có `order_snapshot`, với `subtotal_vnd > 0`, `discount_vnd = subtotal_vnd` và **`loyalty_redeem_vnd = subtotal_vnd`**.
     - **Trường mới `order_snapshot.loyalty_redeem_vnd` (chủ quán duyệt ngày 16/12):** phần của `discount_vnd` được trả bằng điểm.
       - Đơn có thu tiền: không bắt buộc. Nếu có thì phải là số nguyên, 0 ≤ giá trị ≤ `discount_vnd`.
       - Đơn 0 ₫: bắt buộc và phải bằng `subtotal_vnd`. Khuyến mãi cộng điểm mà tổng về 0 ₫ bị Worker và D1 từ chối (400 `INVALID_EVENT`).
       - `REDEEM` của đơn có trường này phải đúng `số điểm × point_value_vnd = loyalty_redeem_vnd`, nếu không Cloud trả `REDEEM_VALUE_MISMATCH`.
       - POS bản cũ không gửi trường này: đơn có thu tiền vẫn đồng bộ bình thường, nhưng **đơn 0 ₫ sẽ bị từ chối** cho tới khi POS gửi trường mới.
     - Không tạo QR SePay. Cloud từ chối `QR_SALE` 0 ₫, hoàn tiền 0 ₫ và mọi số âm (400 `INVALID_EVENT`).
     - Cloud lưu đơn với `total_vnd = 0` nhưng **không** ghi dòng sổ doanh thu. Báo cáo doanh thu và số đơn có thu tiền không đổi.
     - Không gửi `EARN` cho đơn 0 ₫, vì Cloud trả `NOTHING_TO_EARN`. Gửi `REDEEM` như bình thường.
     - Đơn 0 ₫ **không hoàn tiền được**, vì không có tiền để hoàn. Nếu hủy đơn sau khi đã chốt: chỉ gửi `REDEEM_REVERSE` để trả điểm. Đơn vẫn ghi 0 ₫ trên Cloud.
     - Kiểm tra phía POS: hàng đợi Rust và SQLite (`015_loyalty`, ràng buộc tiền trong bảng đơn và sự kiện, kiểm tra `amount_vnd > 0` trước khi gửi) phải cho phép đúng trường hợp này và vẫn chặn mọi trường hợp khác. Viết test Rust cho cả hai chiều.
5. **Lệnh Tauri cho giao diện (Antigravity dùng đúng tên này):**
   - `loyalty_get_rules()`
   - `loyalty_lookup_customer(phone)`
   - `loyalty_create_customer(phone, display_name?)`
   - `loyalty_attach_customer(order_id, customer_id | null)`
   - `loyalty_set_redeem(order_id, points)`
   - `loyalty_member_card(customer_id)`, trả tên, số đã che, điểm và 20 giao dịch gần nhất
   - `loyalty_sync_status()`
6. **Test Rust bắt buộc:**
   - khách từ chối
   - số sai
   - nhiều đơn cùng số
   - QR chưa xác nhận rồi SePay xác nhận
   - gửi lại khi mất mạng không cộng hai lần
   - hoàn tiền một phần và toàn phần
   - đổi điểm vượt số dư
   - thu ngân không có quyền điều chỉnh điểm
   - Kèm 1 test chạy thật với Worker cục bộ (`npx wrangler dev --local` trong `apps/cloud-api`), dùng token giả.

### Việc mới của Antigravity: giao diện tích điểm trên POS (`apps/pos-desktop/src/**`)

1. Khi bấm Thanh toán, hiện hộp **"Khách có muốn tích điểm không?"** với hai nút "Không, thanh toán luôn" và "Có, nhập số điện thoại".
   - Phải dùng được bằng bàn phím: Enter chọn, Esc đóng.
   - An toàn với bộ gõ tiếng Việt (IME).
   - Vùng chạm từ 44px.
2. **Nhập số điện thoại:** báo lỗi ngay ô nhập khi sai định dạng. Hiện hồ sơ bằng số đã che (`09•• ••• 123`) để thu ngân xác nhận "Đúng khách". Khách mới thì tạo hồ sơ, tên không bắt buộc.
3. **Đổi điểm trên Order Rail tối:**
   - Hiện "Điểm hiện có", ô nhập số điểm muốn dùng, và dòng giảm giá "Đổi điểm −N ₫".
   - Nút Thanh toán cập nhật số tiền còn lại.
   - Khi tổng là 0 ₫ (chủ quán đã cho phép ngày 16/12):
     - Nút chính đổi thành "Chốt đơn 0 ₫ (trả bằng điểm)".
     - Không mở QR SePay, không có ô nhập tiền khách đưa.
     - Hóa đơn ghi rõ dòng "Đổi điểm" và "Khách trả: 0 ₫".
     - Trạng thái chỉ hiện "Đã chốt" khi backend trả kết quả thành công.
4. **Thẻ thành viên:** nền `--color-rail-*`, hiện tên, số đã che, điểm và lịch sử.
5. Gọi đúng tên lệnh Tauri ở mục 5 phần Codex. Trong lúc Codex chưa xong thì dùng mock, có cờ tắt. Không tự tính điểm ở giao diện: chỉ hiển thị số liệu từ backend.
6. Viết test vitest cho các trạng thái: khách từ chối, số sai, đang tải, lỗi mạng, chưa bật quy tắc. Chụp ảnh ở 4 độ phân giải.
