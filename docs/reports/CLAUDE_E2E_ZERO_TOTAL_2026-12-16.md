# Kiểm chứng đơn 0 ₫: POS → Worker → D1 (Claude, 16/12/2026)

Chạy hoàn toàn trên máy Windows của chủ quán:
- D1 tạm, `wrangler dev --local`, dữ liệu thử do test sinh ra.
- **Không deploy, không push, không chạm D1 hay Worker production.**
- Thư mục dự án không phải git, nên "phiên bản" ở dưới là mã băm SHA-256 (12 ký tự đầu) của từng file lúc chạy.

> **Kết luận mới nhất (lần chạy 3, sau khi Codex sửa và thêm trường `loyalty_redeem_vnd`): POS → Worker → D1 36 PASS / 0 FAIL**, Rust 74/74, Cloud 30/30. Lỗi ở phần C đã được sửa và Claude đã kiểm chứng lại. Xem phần D. Lần chạy 1 và 2 ở dưới giữ nguyên để làm bằng chứng lỗi.

## Phiên bản (lần chạy 1 và 2)

| Thành phần | Phiên bản |
|---|---|
| Node / Wrangler | v24.15.0 / 4.169.1 |
| Rust / Cargo | 1.100.1 / 1.100.1 |
| `apps/cloud-api/src/sync.ts` | `f2b8d70992ce` |
| `apps/cloud-api/src/loyalty.ts` | `d16e6c4ba60c` |
| `migrations/0017_loyalty.sql` / `0018_zero_total_orders.sql` | `80fbd2e46a52` / `61a3e661a714` |
| POS `storage/payments.rs` | `7c15ac10a58a` |
| POS `storage/loyalty.rs` | `ee78a2016821` |
| POS `storage/sync.rs` | `974aa4c2ee2e` |
| POS `storage/migrations.rs` (schema 15) | `f9a3eac66ca2` |
| Bài kiểm chứng mới: `src-tauri/tests/zero_total_worker_e2e.rs` | `48cc41d6c3d0` |
| Bài kiểm chứng mới: `cloud-api/test/e2e/posZeroTotal.e2e.mjs` | `58531a36183e` (lần chạy 2; lần 1 chỉ khác ở tùy chọn `shell: true` khi gọi cargo) |

## Lệnh đã chạy được

Chạy trong `apps/cloud-api`. Không gặp lỗi `EPERM`: Wrangler chạy thẳng trong thư mục dự án, còn state D1 nằm trong thư mục tạm riêng ở `%TEMP%`.

```powershell
node --test --test-concurrency=1 test/zeroTotalOrder.test.mjs test/loyalty.test.mjs
```

```powershell
$env:CARGO_TARGET_DIR = "<thư mục build riêng>"; node test/e2e/posZeroTotal.e2e.mjs <file-kết-quả.json>
```

Script e2e tự chạy lần lượt:
1. `wrangler d1 migrations apply BREWPOS_DB --local --persist-to <state>`, áp 18 migration, gồm 0017 và 0018.
2. `wrangler dev --local --ip 127.0.0.1 --port <p> --persist-to <state>`.
3. `cargo test --quiet --test zero_total_worker_e2e -- --ignored --nocapture`, mỗi pha là **một tiến trình POS riêng**.

Bài test Rust được đánh dấu `#[ignore]`, nên `cargo test` thường của Codex không bị ảnh hưởng. Mình không sửa file nào của Codex.

## A. Kết quả riêng của Worker

| Kiểm tra | Kết quả |
|---|---|
| `zeroTotalOrder.test.mjs`: migration giữ dữ liệu cũ; 0 ₫ ghi đơn, không ghi doanh thu; từ chối QR, hoàn tiền, số âm | **PASS 2/2** |
| `loyalty.test.mjs`: quy tắc, tích đúng một lần, hoàn, đổi, phân quyền, che số | **PASS 1/1** |
| Bộ test Cloud đầy đủ (30 test, chạy trước đó trong ngày) | Mọi test đã đạt. Các lần sập `0xC0000409` là lỗi công cụ, đã kiểm chứng có đối chứng (xem `CLAUDE_2026-12-16.md`). |

## B. Kết quả POS → Worker → D1

POS dùng hàm Rust thật cho mọi bước: tạo đơn, gắn khách, đổi điểm, chốt, hàng đợi, chu trình đồng bộ, hủy. Toàn bộ JSON gửi lên đều do Rust sinh ra.

**Kịch bản:**
1. Khách thử có 80 điểm, kiếm được qua một đơn tiền mặt thật 800.000 ₫, đã đồng bộ, Cloud ghi EARN 80.
2. Đóng ca đó, mở ca mới với két đầu ca 100.000 ₫.
3. Quy tắc B: 500 ₫/điểm, tối thiểu 20 điểm, tối đa 100%.
4. Đơn 1 ly 30.000 ₫, đổi 60 điểm.
5. **Tắt Worker** rồi chốt đơn. Tắt tiến trình POS (khởi động lại), bật Worker, đồng bộ.

**Lần chạy 1: 31 PASS / 1 FAIL.** Mục FAIL là lỗi ở phần C.

| # | Kiểm tra | Kết quả | Số liệu |
|---|---|---|---|
| 1 | Khách có 80 điểm trên POS và D1 | PASS | POS 80, D1 80 |
| 2 | Đổi 60 điểm, tổng về 0 | PASS | giá trị điểm 30.000 ₫, tổng 0 |
| 3 | Chốt khi mất mạng | PASS | `amount_vnd` 0, hàng đợi `PENDING_SYNC` |
| 4 | Đồng bộ khi mất mạng giữ sự kiện để thử lại | PASS | `FAILED_SYNC`, `NETWORK_ERROR`, attempt 1. Trên D1 chưa có đơn. |
| 5 | Sau khởi động lại và kết nối lại, POS gửi hàng đợi | PASS | HTTP 200, ACK 1; SQLite `CLOUD_ACKNOWLEDGED`, hash ACK khớp |
| 6 | Payload do Rust sinh ra | PASS | `CASH_SALE`, `amount_vnd` 0, `order_snapshot`: subtotal 30000, discount 30000, total 0, 1 dòng món |
| 7 | SQLite: đơn PAID, total 0; không có `confirmed_payments`, không có dòng sổ tiền | PASS | 0 / 0 |
| 8 | SQLite: đúng một `REDEEM:<order_id>` −60, không EARN, đã ACK | PASS | số dư POS 20 |
| 9 | Két ca vẫn 100.000 ₫ | PASS | `expected_cash_vnd` = 100000 |
| 10 | POS: doanh thu và số đơn có thu tiền hôm nay không đổi | PASS | trước 800000 / 1 · sau 800000 / 1 |
| 11 | D1: đúng một đơn PAID, CASH, total 0, snapshot 30000/30000 | PASS | |
| 12 | D1: đúng một `CASH_SALE` 0, cùng `event_id` và khóa với POS; không có QR | PASS | |
| 13 | D1: không có dòng `financial_ledger_entries` cho đơn | PASS | 0 |
| 14 | D1: đúng một REDEEM −60, không EARN, số dư 20 | PASS | |
| 15 | Báo cáo doanh thu ngày và sổ cái không đổi | PASS | gross 800000, paid_count 1 trước và sau |
| 16 | Gửi lại **cùng** sự kiện Rust và **cùng** khóa | PASS | `ACK_DUPLICATE`. REDEEM gửi lại cũng `ACK_DUPLICATE`. Số đơn, sự kiện, điểm, số dư và doanh thu giữ nguyên. |
| 17 | Worker trả 400 `INVALID_EVENT` cho QR_SALE 0, CASH_REFUND 0, số âm, CASH_SALE 0 thiếu snapshot | PASS 4/4 | các biến thể dựng từ payload thật của Rust |
| 18 | POS từ chối hoàn tiền đơn 0 ₫ | PASS | 0 dòng hoàn tiền. Thông báo lỗi là "Record not found", **chưa rõ ràng cho thu ngân** (lỗi nhỏ, giao Codex). |
| 19 | Admin hủy sau chốt, rồi hủy lần nữa | PASS | lần hai trả cùng mã hủy |
| 20 | Hủy: một REDEEM_REVERSE +60 đã ACK; số dư 80 trên POS và D1; không có sự kiện hoàn tiền; doanh thu không đổi; két 100.000 ₫ | PASS | |
| 21 | Đơn kết hợp khuyến mãi + điểm (phần C) | **FAIL** | |

## C. Lỗi đã tái hiện: khuyến mãi 10.000 ₫ + 40 điểm cũng chốt được đơn 0 ₫

**Kịch bản:** món 30.000 ₫, giảm khuyến mãi 10.000 ₫, đổi 40 điểm (20.000 ₫). Chạy bằng hàm POS thật, kết nối với Worker.

**Kết quả thực tế:**
- **POS:**
  - `loyalty_set_redeem` chấp nhận đổi 40 điểm, tổng về 0.
  - `confirm_cash_payment(tendered 0)` chốt đơn PAID.
  - `order_loyalty` ghi `base_discount_vnd = 10000`, `redeem_value_vnd = 20000`.
- **Worker:** nhận `CASH_SALE` 0 (snapshot discount 30000 = subtotal 30000) và nhận REDEEM −40. D1 có đơn PAID 0 ₫.
- **Kết luận:** quyết định "chỉ 0 ₫ khi trả 100% bằng điểm" **đang bị vi phạm**.

**Nguyên nhân ở POS (Rust):**
- `storage/payments.rs`, trong `confirm_zero_total_loyalty_order`, kiểm tra `base_discount_vnd + redeem_value_vnd = subtotal`. Điều kiện này cho phép khuyến mãi và điểm cộng lại thành 100%.
- `storage/loyalty.rs`, trong `loyalty_set_redeem`: giới hạn `value <= subtotal - base_discount` cũng cho phép.
- Migration SQLite 015 **không có trigger hay CHECK nào** cho điều kiện này. Kiểm tra chỉ nằm trong mã Rust.

**Đối chiếu Worker với hợp đồng snapshot hiện có:**
- Worker làm **đúng theo hợp đồng hiện tại**: hợp đồng chỉ yêu cầu `discount_vnd = subtotal_vnd`.
- Snapshot **không có trường nào tách phần giảm bằng điểm**. Các trường hiện có là `discount_vnd`, `subtotal_vnd`, `total_vnd` và các dòng món.
- Vì vậy Worker không thể phân biệt "100% bằng điểm" với "khuyến mãi + điểm".
- API REDEEM của Cloud cũng chưa đối chiếu giá trị điểm với phần giảm của đơn.
- Đây là **lỗ hổng hợp đồng**, không phải Worker làm sai hợp đồng.

**Giao việc:**
- **Codex** (phụ trách Rust), làm trước khi duyệt:
  1. Kiểm tra nghiệp vụ: đơn 0 ₫ chỉ hợp lệ khi `base_discount_vnd = 0` và `redeem_value_vnd = subtotal`. `loyalty_set_redeem` phải chặn tổng 0 khi đơn có khuyến mãi.
  2. Ràng buộc SQLite: trigger hoặc CHECK trong migration mới (không sửa 015 đã phát hành), có sao lưu và test nâng cấp.
  3. Test hồi quy cho đúng kịch bản 30.000 − 10.000 − 40 điểm.
  4. Thông báo rõ khi hoàn tiền đơn 0 ₫ (mục 18).
- **Claude** (phía Cloud): đề xuất thêm vào hợp đồng trường `loyalty_redeem_vnd` trong `order_snapshot`.
  - Với đơn 0 ₫, Worker và D1 chỉ nhận khi `loyalty_redeem_vnd = subtotal_vnd`.
  - REDEEM phải khớp giá trị này.
  - **Chủ quán đồng ý, phía Cloud đã làm (16/12, cục bộ, chưa deploy):**
    - `sync.ts` kiểm tra trường mới.
    - Ràng buộc D1 trong `0018` (chưa deploy nên sửa thẳng) yêu cầu `loyalty_redeem_vnd = subtotal_vnd` cho đơn 0 ₫.
    - `loyalty.ts` từ chối REDEEM lệch giá trị (`REDEEM_VALUE_MISMATCH`).
    - Test Worker có thêm các ca: khuyến mãi + điểm, thiếu trường, giá trị điểm vượt phần giảm, REDEEM lệch.
    - Phía POS phải gửi trường này: đã giao Codex.

## PASS / UNVERIFIED / BLOCKED

| Hạng mục | Trạng thái |
|---|---|
| Worker + D1 0017/0018 cho đơn 0 ₫ và tích điểm (riêng Worker) | **PASS (cục bộ)** |
| POS → Worker → D1 cho đơn 0 ₫ trả 100% bằng điểm: mất mạng, khởi động lại, gửi lại, gửi trùng, hủy | **PASS (cục bộ)**, 36/36 ở lần chạy 3 |
| Chặn đơn kết hợp khuyến mãi + điểm về 0 ₫ | **PASS (cục bộ)**: POS chặn khi chọn và khi chốt, có trigger SQLite 016; Worker và D1 chặn bằng `loyalty_redeem_vnd`. Claude đã kiểm chứng lại ở lần chạy 3. |
| Giao diện POS (nút chốt 0 ₫, hóa đơn "Đổi điểm") | **UNVERIFIED**, Antigravity đang làm; bài này chỉ gọi lớp Rust |
| In hóa đơn cho đơn 0 ₫ | **UNVERIFIED**: theo báo cáo Codex, đơn 0 ₫ chưa tạo lệnh in |
| Production (D1 thật, Worker thật, máy POS đang cài) | **BLOCKED**, chờ `DUYET BP-17`. Các BP rủi ro cao vẫn ở `AWAITING_OWNER_ACCEPTANCE`. |

## D. Lần chạy 3: sau khi sửa (16/12, tối)

**Thay đổi giữa lần 2 và lần 3:**
- **Phía Cloud (Claude, chủ quán duyệt):** trường hợp đồng `order_snapshot.loyalty_redeem_vnd`.
  - `sync.ts`: đơn 0 ₫ phải có trường này bằng tạm tính; với đơn có thu tiền, nếu có thì 0 ≤ giá trị ≤ giảm giá.
  - `0018`: CHECK trên D1 cũng yêu cầu như vậy (0018 chưa deploy nên sửa thẳng).
  - `loyalty.ts`: REDEEM phải bằng điểm × 500 ₫ của hóa đơn, nếu không trả `REDEEM_VALUE_MISMATCH`.
- **Phía POS (Codex):**
  - Rust gửi `loyalty_redeem_vnd` trong snapshot.
  - Chặn ngay khi chọn đổi điểm và khi chốt.
  - Migration SQLite **016** `016_zero_total_points_only` có trigger chặn đơn chuyển sang PAID với tổng 0 nếu không phải 100% bằng điểm và không có khuyến mãi. Đơn cũ không bị đụng.
  - Thông báo rõ khi từ chối hoàn tiền đơn 0 ₫.
- **Bài kiểm chứng:** Codex đổi một mục FAIL của đơn kết hợp thành ba mục chặt hơn (mục 21a–c). Claude đã đọc lại, không có mục nào bị nới.

| Thành phần (lần 3) | Phiên bản |
|---|---|
| `apps/cloud-api/src/sync.ts` | `79fa49ef33a2` |
| `apps/cloud-api/src/loyalty.ts` | `5732e8dfcdef` |
| `migrations/0018_zero_total_orders.sql` | `288103b62206` |
| POS `storage/payments.rs` | `6fc52f506edf` |
| POS `storage/loyalty.rs` | `c96c8deefe6e` |
| POS `storage/migrations.rs` (schema **16**) | `35cb47247567` |
| `src-tauri/tests/zero_total_worker_e2e.rs` | `d980c47cbd12` |
| `cloud-api/test/e2e/posZeroTotal.e2e.mjs` | `09fb70fcd9e8` |

**Kết quả do Claude tự chạy:**

| Bộ kiểm tra | Kết quả |
|---|---|
| Riêng Worker: `zeroTotalOrder` + `loyalty` (thêm các ca khuyến mãi + điểm, thiếu trường, điểm vượt phần giảm, REDEEM lệch) | **PASS 3/3** |
| Toàn bộ Cloud API (`npm test`) | **PASS 30/30**, không lần sập wrangler nào |
| Rust `cargo test` | **PASS 74/74** |
| POS → Worker → D1 (`posZeroTotal.e2e.mjs`) | **PASS 36/36** |

**Các mục mới hoặc đổi ở lần 3:**
- Payload do Rust sinh ra có `loyalty_redeem_vnd = 30000` = tạm tính = giảm giá.
- Worker trả 400 `INVALID_EVENT` khi lấy đúng payload Rust nhưng đổi `loyalty_redeem_vnd` thành 20000 (khuyến mãi + điểm), hoặc xóa trường.
- Mục 18: POS từ chối hoàn tiền với thông báo "Đơn 0 ₫ không hoàn tiền; dùng Hủy đơn để trả điểm".
- Mục 21a: POS từ chối ngay khi chọn đổi 40 điểm trên đơn có khuyến mãi: "Đơn 0 ₫ phải được trả toàn bộ bằng điểm. Hãy bỏ khuyến mãi hoặc giảm số điểm đổi."
- Mục 21b: chốt đơn đó cũng bị từ chối, đơn vẫn OPEN, còn phải thu 20.000 ₫.
- Mục 21c: số dư (40), hàng đợi và D1 không đổi.
- Mọi mục 1–20 của lần 1 vẫn PASS.

## Ghi chú

- **Lần chạy 2** (bản script cuối): **31 PASS / 1 FAIL**, đúng như lần 1. Mục FAIL vẫn là đơn kết hợp ở phần C, nên kết quả lặp lại được.
- Kết quả chi tiết (JSON) chỉ lưu tạm ở thư mục scratchpad của phiên. Không đưa vào repo vì chứa mã đơn và mã khách thử.

## Kết quả sau sửa POS 016

Ca khuyến mãi cộng điểm đã được sửa và chạy lại. Rust đạt 74/74, Worker riêng đạt 3/3 và POS → Worker → D1 đạt 36/36 trên D1 thử mới. [Báo cáo và lệnh tái lập](CODEX_E2E_ZERO_TOTAL_016_2026-12-16.md)
