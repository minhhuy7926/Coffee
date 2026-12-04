# BP-32 — Phiếu nghiệm thu pilot một cửa hàng

**Trạng thái hiện tại: CHƯA CHẠY.** Điền kết quả thực tế; không đánh dấu PASS bằng kiểm thử macOS hoặc mock. Tất cả mục P0 cần bằng chứng và chữ ký owner trước go-live.

| Thông tin | Giá trị cần điền |
|---|---|
| Cửa hàng / người phụ trách |  |
| Máy Windows, phiên bản, kiến trúc |  |
| Commit SHA / installer SHA-256 / chữ ký code |  |
| Máy in model, driver, khổ 58/80 mm | **Chưa có máy in** |
| Ổ backup thứ hai (model/serial; không ghi dữ liệu nhạy cảm) |  |
| Ngày giờ pilot Việt Nam |  |
| Người chứng kiến / owner |  |

## TC-BP32-01 — Bán hàng trọn luồng trên máy thật (P0)

| Bước | Expected | Actual / evidence | PASS/FAIL |
|---|---|---|---|
| Cài/mở app, restart Windows | Mở lại đúng DB, không mất đơn/ledger |  |  |
| Mở ca và lưu đơn synthetic | Mã ca/đơn và giá đúng |  |  |
| Thu tiền mặt thử | Một payment, một ledger/outbox, tiền thối đúng |  |  |
| In bill giấy 58/80 mm | Tên món tiếng Việt, tổng, ngày, mã đơn đọc được; lỗi in không mất `PAID` |  |  |
| Chốt ca và đối soát | Tiền đếm, ledger, bill, Admin sau ACK khớp |  |  |

## TC-BP32-02 — Mất mạng và khôi phục (P0)

| Bước | Expected | Actual / evidence | PASS/FAIL |
|---|---|---|---|
| Ngắt mạng máy thử, bán synthetic | SQLite PAID và outbox chờ, Admin stale |  |  |
| Kết nối lại, sync/restart nếu cần | ACK từng ID, không trùng/không mất |  |  |
| Đối chiếu D1/Admin | ID/amount/tổng thuần khớp, stale hết khi báo thật |  |  |

## TC-BP32-03 — Backup/restore cuối cùng (P0)

| Bước | Expected | Actual / evidence | PASS/FAIL |
|---|---|---|---|
| Backup ổ thứ hai | SHA-256/manifest/integrity/FK khớp |  |  |
| Restore vào DB disposable | ID, ledger, outbox, tổng tiền khớp |  |  |
| Thử DB mới hơn và file hỏng | Từ chối ghi đè/khôi phục hỏng; DB gốc còn nguyên |  |  |

## Cổng phát hành

- [ ] BP14 bill giấy trên máy in thật PASS.
- [ ] BP26 PDF/CSV Excel trên Windows PASS.
- [ ] BP27/28 ổ vật lý thứ hai và restore thật PASS.
- [ ] BP30 security/dependency audit với advisory mới, không còn lỗi nghiêm trọng.
- [ ] BP31 installer cài mới/nâng cấp và ký code PASS.
- [ ] Cả ba TC-BP32 P0 PASS, evidence đủ, không còn sự kiện pending/conflict chưa hòa giải.
- [ ] Chủ quán duyệt nhận tiền thật và ký riêng dưới đây.

**Quyết định owner:** ☐ Không duyệt ☐ Duyệt pilot tiếp ☐ Duyệt go-live

**Điều kiện/ngoại lệ được owner ghi rõ:**

**Họ tên, chữ ký, ngày giờ:**
