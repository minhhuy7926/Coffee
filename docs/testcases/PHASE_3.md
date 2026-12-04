# Phase 3 — Cloudflare & đồng bộ

**Phạm vi:** BP-16 đến BP-20. **Gate:** Sync không trùng tiền, hoạt động khi Cloud lỗi, backlog khôi phục, 1.000 sự kiện đối soát đúng; không deploy production khi chưa duyệt.

Các ca kiểm thử dưới đây là **kịch bản chưa chạy**. Mỗi bước phải chỉ chạy các TC thuộc phạm vi được cấp quyền.

## BP-16

### TC-BP16-01 — Worker chạy local và health endpoint

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Wrangler local và D1 development schema
- **Thao tác:** Chạy Worker trong môi trường development, gọi /health, kiểm tra mã trả về.
- **Kết quả mong đợi:** HTTP response đúng schema; không deploy production.
- **Minh chứng phải nộp:** dev server logs + response
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP16-02 — D1 migration/uniqueness

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** D1 database development disposable
- **Thao tác:** Chạy migration; thử insert duplicate event_id/constraint sai.
- **Kết quả mong đợi:** Migration có phiên bản; constraint ngăn bản ghi trùng/sai.
- **Minh chứng phải nộp:** D1 integration logs
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP16-03 — Không lộ secrets & limit Free

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Repo Cloud API đã cấu hình
- **Thao tác:** Quét .env/git tracked; đánh giá truy vấn/query limits với fixture.
- **Kết quả mong đợi:** Không token/secret trong Git; ghi nhận ước lượng Free usage và rủi ro.
- **Minh chứng phải nộp:** secret scan + quota notes
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-17

### TC-BP17-01 — 401 khi thiếu/hết token

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** API dev chạy, test tokens
- **Thao tác:** Gọi protected endpoints không token và token expired.
- **Kết quả mong đợi:** HTTP 401; không lộ dữ liệu đơn hàng.
- **Minh chứng phải nộp:** HTTP test assertions
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP17-02 — 403 khi sai quyền

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có Staff, Admin và thiết bị POS test
- **Thao tác:** Dùng Staff gọi Admin endpoint, device gọi config không thuộc quyền.
- **Kết quả mong đợi:** HTTP 403; thực thi quyền tại API.
- **Minh chứng phải nộp:** permission tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP17-03 — Thiết bị bị thu hồi và xoay vòng token

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Đã cấp token/device identity
- **Thao tác:** Thu hồi thiết bị; thử token cũ; xoay vòng token rồi thử lại.
- **Kết quả mong đợi:** Token cũ bị từ chối theo chính sách; audit có dấu vết.
- **Minh chứng phải nộp:** revoke/rotation logs
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-18

### TC-BP18-01 — Idempotent sync gửi lặp

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Một event đã ký, payload cố định
- **Thao tác:** Gửi cùng event_id + payload 3 lần bằng API dev.
- **Kết quả mong đợi:** D1 chỉ có một hiệu ứng doanh thu; phản hồi lần sau là duplicate accepted/ack.
- **Minh chứng phải nộp:** D1 count and sum assertions
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP18-02 — Mất ACK sau server commit

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** API có fault injection làm rơi response
- **Thao tác:** Gửi event; giả lập rơi ACK; restart POS, retry event.
- **Kết quả mong đợi:** D1 vẫn chỉ một event; POS nhận ACK và dừng retry hợp lệ.
- **Minh chứng phải nộp:** trace request + DB ledger
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP18-03 — Cùng ID nhưng khác payload

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có event_id đã được ghi
- **Thao tác:** Gửi lại event_id với amount khác/hash khác.
- **Kết quả mong đợi:** Server từ chối/đánh dấu conflict, không tự ghi đè ledger.
- **Minh chứng phải nộp:** conflict response and DB unchanged
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-19

### TC-BP19-01 — Pull menu revision có kiểm soát

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** D1 menu rev1 và rev2
- **Thao tác:** POS ở rev1; đổi Cloud rev2; đồng bộ delta và đọc version.
- **Kết quả mong đợi:** POS chỉ áp dụng bản hợp lệ, có version/checkpoint nhất quán.
- **Minh chứng phải nộp:** version trace
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP19-02 — Giá đơn offline không bị thay đổi

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Đơn đã lưu khi rev1 món 30.000đ
- **Thao tác:** Đổi giá Cloud lên 35.000đ rồi sync; mở lại đơn cũ.
- **Kết quả mong đợi:** Snapshot đơn cũ giữ 30.000đ; đơn mới áp dụng chính sách giá đúng.
- **Minh chứng phải nộp:** before/after DB snapshots
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP19-03 — Cloud config lỗi vẫn bán hàng

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** POS đã có menu cache
- **Thao tác:** Tắt config endpoint, mở POS, tạo đơn tiền mặt.
- **Kết quả mong đợi:** POS vẫn có thể bán theo cache và hiện cảnh báo cấu hình cũ.
- **Minh chứng phải nộp:** offline screenshot + local ledger
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-20

### TC-BP20-01 — 1.000 event offline đối soát

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** DB test sạch và 1000 synthetic events, tổng kiểm tra biết trước
- **Thao tác:** Ngắt Internet; tạo 1.000 events; bật mạng; chờ đồng bộ; tính count và sum.
- **Kết quả mong đợi:** Local financial events và D1 accepted events khớp ID, count và tổng; không trùng.
- **Minh chứng phải nộp:** reconciliation CSV/log + SQL aggregates
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP20-02 — Đứt mạng, timeout và restart

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Outbox có nhiều PENDING events
- **Thao tác:** Lặp chu kỳ online/offline, timeout, restart sync worker khi đang retry.
- **Kết quả mong đợi:** Không mất sự kiện; pending còn nguyên cho đến ACK; không cộng tiền lần nữa.
- **Minh chứng phải nộp:** outbox state transitions report
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP20-03 — Admin báo stale data

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** POS có sự kiện chưa ACK
- **Thao tác:** Mở Admin/health khi POS mất mạng và khi sync xong.
- **Kết quả mong đợi:** Hiện last synced và cảnh báo số liệu chưa đầy đủ; hết cảnh báo khi thật sự bắt kịp.
- **Minh chứng phải nộp:** screenshots trước/sau
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

