# Đề xuất Khách hàng & Tích điểm theo số điện thoại

> Trạng thái: **Chủ dự án đã chọn phương án B ngày 16/12/2026, kèm thay đổi: được dùng điểm trả tới 100% hóa đơn.** Chưa có code, chưa đổi schema. Còn 3 điểm chờ xác nhận ở mục 2.1.
>
> Tính năng này cần thêm bảng mới ở D1 (migration `0017` trở đi) và ở SQLite của POS. Theo `AGENTS.md`, việc đổi schema cần chủ dự án cho phép. Khi chưa duyệt quy tắc, hệ thống **không tự tính điểm và không cho đổi điểm**.

## 1. Luồng tại quầy (POS)

1. Khi thu ngân bấm Thanh toán, POS hỏi: **"Khách có muốn tích điểm không?"**. Hai nút: `Không, thanh toán luôn` và `Có, nhập số điện thoại`.
2. Nếu khách chọn **Không**: thanh toán như hiện nay. Đơn không gắn khách, không lưu số điện thoại.
3. Nếu khách chọn **Có**:
   - Thu ngân nhập số điện thoại. POS kiểm tra định dạng Việt Nam (10 số, đầu `03/05/07/08/09`) rồi chuẩn hóa về `+84…`.
   - Nếu đã có hồ sơ: hiện tên và số đã che, ví dụ `Lan · 09•• ••• 123`. Thu ngân xác nhận "Đúng khách".
   - Nếu chưa có hồ sơ: tạo mới, tên không bắt buộc. Thu ngân xác nhận lại số với khách trước khi lưu.
   - Hồ sơ được gắn vào đơn **trước khi** chốt thanh toán.
4. Đơn chỉ **được cộng điểm** khi tiền đã thật sự vào, xem mục 3.

## 2. Quy tắc tích và đổi điểm — 3 phương án để chủ quán chọn

| | A. Đơn giản | B. Khuyến khích quay lại *(đề xuất)* | C. Hào phóng |
|---|---|---|---|
| Tích | 1 điểm / 10.000 ₫ | 1 điểm / 10.000 ₫ | 1 điểm / 5.000 ₫ |
| Giá trị khi đổi | 1 điểm = 100 ₫ (hoàn ~1%) | 1 điểm = 500 ₫ (hoàn ~5%) | 1 điểm = 500 ₫ (hoàn ~10%) |
| Đổi tối thiểu | 100 điểm | 20 điểm (= 10.000 ₫) | 20 điểm |
| Tối đa / đơn | 50% giá trị đơn | **100% giá trị đơn** (chủ quán chọn) | 30% giá trị đơn |
| Hết hạn | 12 tháng kể từ ngày tích | 12 tháng | 6 tháng |

Quy ước chung cho cả 3 phương án:
- Điểm tính trên **số tiền thực thu** của đơn (sau giảm giá, không tính tiền thối) và làm tròn xuống.
- Phần trả bằng điểm không sinh điểm mới.
- Mọi thông số đều do Admin cấu hình. Mỗi lần đổi cấu hình ghi vào nhật ký, và cấu hình mới chỉ áp dụng cho đơn phát sinh sau đó.

### 2.1. Quyết định đã chốt và điểm còn mở

**Đã chốt (16/12/2026):**
- 1 điểm cho mỗi 10.000 ₫ thực thu.
- 1 điểm = 500 ₫ khi đổi, đổi tối thiểu 20 điểm.
- Được dùng điểm trả **tới 100% hóa đơn**.
- Điểm hết hạn sau 12 tháng.

**Hệ quả của mức 100% và cách xử lý đề xuất.** Phần này chạm tới công thức doanh thu, nên cần chủ quán xác nhận:
- Phần trả bằng điểm ghi thành **dòng giảm giá "Đổi điểm"**, không phải một phương thức thanh toán. Doanh thu thuần giảm đúng số đó.
- Tiền mặt hoặc QR chỉ thu phần còn lại. Phần còn lại không sinh điểm mới.
- Nếu điểm trả đủ 100%, đơn có tổng thu 0 ₫. Khi đó không tạo QR SePay: đơn chốt `PAID` bằng tiền mặt 0 ₫, vẫn in hóa đơn và vẫn tính vào ca. **Chủ quán đã cho phép ngày 16/12/2026.** Cloud xử lý như sau (migration D1 `0018_zero_total_orders.sql`):
  - Đơn được lưu và hiện trong danh sách đơn với tổng 0 ₫.
  - Đơn **không** ghi vào sổ doanh thu, nên doanh thu, số đơn có thu tiền và file CSV không đổi.
  - Chỉ nhận đơn tiền mặt có danh sách món, giảm đúng 100%, **và phần giảm đó phải hoàn toàn do điểm**. Hóa đơn gửi lên ghi rõ trường `loyalty_redeem_vnd` (số tiền trả bằng điểm), và trường này phải bằng tạm tính. Khuyến mãi cộng điểm mà tổng về 0 ₫ bị từ chối. Đơn QR, hoàn tiền và số âm vẫn bị từ chối.
  - Đơn 0 ₫ không hoàn tiền được. Nếu hủy thì chỉ trả lại điểm.
- Nếu đơn có đổi điểm rồi bị hủy hoặc hoàn tiền: trả lại điểm đã dùng (`REDEEM_REVERSE`) và trừ điểm đã tích (`REVERSE`).

**Câu hỏi cũ, đang áp dụng đề xuất mặc định cho đến khi chủ quán nói khác:**
1. Chọn phương án A, B hay C, hoặc đưa ra con số khác.
2. Đơn được Admin **xác nhận thủ công** (`ADMIN_MANUAL`, khi SePay không báo về) có được cộng điểm không? Đề xuất: **có**, nhưng chỉ khi Admin đã xác nhận kèm lý do, và việc này được ghi nhật ký.
3. Đơn có đổi điểm mà sau đó bị hoàn tiền thì trả lại điểm đã dùng cho khách hay không? Mặc định: **có**, như mô tả ở trên.

## 3. Khi nào được cộng điểm (cứng, không cấu hình)

| Tình huống | Có cộng điểm? |
|---|---|
| Tiền mặt, đơn đã chốt `PAID` trong SQLite | Có |
| QR chuyển khoản, SePay đã xác nhận (`CONFIRMED`) | Có |
| QR đang chờ, khách bấm hoặc nói "đã chuyển" | **Không** |
| Thanh toán lỗi, hết hạn, hủy đơn | **Không** |
| Hoàn tiền (`REFUNDED`) | Trừ lại đúng số điểm đã cộng cho đơn đó (bút toán `REVERSE`) |
| Gửi lại sự kiện khi có mạng trở lại hoặc webhook đến hai lần | Không cộng lần hai (khóa chống trùng) |

**Điểm âm:**
- Số dư không được âm, trừ một trường hợp: hoàn tiền một đơn mà khách đã dùng hết điểm của đơn đó.
- Khi đó số dư âm được giữ lại và hiển thị rõ cho Admin.
- Khách không thể đổi điểm cho đến khi số dư dương trở lại.

## 4. Dữ liệu: sổ cái giao dịch điểm, không chỉ lưu tổng

```
customers
  customer_id      TEXT PK
  phone_e164       TEXT UNIQUE NOT NULL     -- chỉ vai trò được phép mới đọc nguyên số
  display_name     TEXT NULL
  marketing_consent INTEGER NOT NULL DEFAULT 0   -- SMS/quảng cáo: mặc định KHÔNG, phải hỏi riêng
  created_at_epoch, updated_at_epoch

loyalty_ledger                                   -- chỉ thêm, không sửa/xóa (trigger chặn)
  entry_id         TEXT PK
  customer_id      TEXT NOT NULL
  kind             TEXT CHECK (kind IN ('EARN','REVERSE','REDEEM','REDEEM_REVERSE','ADJUST','EXPIRE'))
  points           INTEGER NOT NULL             -- dương hoặc âm
  order_id         TEXT NULL
  idempotency_key  TEXT UNIQUE NOT NULL         -- vd 'EARN:<order_id>', 'REVERSE:<refund_id>'
  rule_version     INTEGER NOT NULL             -- cấu hình nào đã được áp dụng
  reason           TEXT NULL                    -- bắt buộc với ADJUST
  actor_principal  TEXT NOT NULL
  created_at_epoch INTEGER NOT NULL

loyalty_rules (phiên bản cấu hình, chỉ thêm) · loyalty_audit (ai xem số đầy đủ, ai điều chỉnh)
```

- Số dư = tổng `points` trong sổ cái. Có thể thêm bảng cache số dư, nhưng sổ cái vẫn là nguồn đúng.
- **Chống cộng trùng:** POS ghi bút toán vào SQLite cùng transaction với việc chốt thanh toán. Khi đồng bộ, D1 chèn theo `idempotency_key UNIQUE`, nên bản ghi gửi lại bị bỏ qua.
- **Nguồn quyết định:** trạng thái thanh toán của POS cộng xác nhận SePay. Cloud không tự cộng điểm cho đơn mà nó chưa thấy ở trạng thái `PAID`.

## 5. Quyền & riêng tư

| Thao tác | Thu ngân | Quản lý | Chủ quán (ADMIN) |
|---|---|---|---|
| Tìm khách theo số đầy đủ tại quầy | Có | Có | Có |
| Xem số điện thoại đầy đủ trong danh sách | Không, chỉ thấy `09•• ••• 123` | Không | Có, mỗi lần xem được ghi nhật ký |
| Điều chỉnh điểm | Không | Không | Có, bắt buộc nhập lý do, có ghi nhật ký |
| Sửa cấu hình tích/đổi | Không | Không | Có |
| Xuất danh sách khách | Không | Không | Có, chỉ những khách đã đồng ý marketing |

Không gửi SMS hay dùng số điện thoại cho marketing nếu khách chưa đồng ý riêng. Đồng ý tích điểm không đồng nghĩa với đồng ý nhận quảng cáo.

## 6. Thẻ thành viên điện tử

- Màn hình gồm tên, số đã che, điểm hiện có, điểm sắp hết hạn và 20 giao dịch điểm gần nhất (ngày, đơn, +/−).
- Dùng nền tối Order Rail (`--color-rail-*`) theo phương án B.
- Giai đoạn 1: chỉ hiện trên POS (khi khách hỏi) và trên Admin.
- Trang công khai cho khách tự tra cứu cần xác thực bằng OTP, nên để giai đoạn sau và phải được duyệt riêng.

## 7. Test bắt buộc trước khi nghiệm thu

1. Khách chọn **Không**: đơn không có `customer_id` và sổ cái không có bút toán nào.
2. Số điện thoại sai định dạng (9 số, có chữ, đầu số lạ): báo lỗi ngay tại ô nhập, không tạo hồ sơ.
3. Cùng một số điện thoại mua 3 đơn: có 3 bút toán `EARN`, tổng khớp.
4. QR đang chờ, chưa có xác nhận: 0 điểm. Sau đó SePay xác nhận: có đúng 1 `EARN`.
5. Webhook SePay đến 2 lần, hoặc POS gửi lại hàng đợi offline: vẫn chỉ 1 `EARN`.
6. Hoàn tiền: có 1 `REVERSE` đúng số điểm. Hoàn tiền lần hai: bị chặn.
7. Thu ngân gọi API điều chỉnh điểm: 403. Admin điều chỉnh mà không nhập lý do: 400. Admin có lý do: 200 và có bản ghi nhật ký.
8. Thu ngân xem danh sách khách: không thấy số đầy đủ.
9. Khi chưa duyệt quy tắc (chưa có `loyalty_rules`): không cộng điểm, nút đổi điểm bị ẩn hoặc khóa.

## 8. Thứ tự triển khai sau khi duyệt

1. Chủ quán chọn quy tắc và cho phép đổi schema (D1 `0017_loyalty.sql` và migration SQLite của POS).
2. Cloud API + Admin (Claude): tìm khách, xem lịch sử, điều chỉnh có lý do, cấu hình quy tắc, che số điện thoại.
3. POS Rust (Codex): bút toán trong transaction chốt thanh toán, đồng bộ có khóa chống trùng.
4. POS UI (Antigravity): hộp hỏi tích điểm, nhập và xác nhận số, thẻ thành viên.
5. Chạy đủ 9 test ở mục 7, rồi chủ dự án nghiệm thu.
