# Phase 6 — An toàn, đóng gói & chạy thử

**Phạm vi:** BP-30 đến BP-32. **Gate:** Bảo mật không còn lỗi nghiêm trọng, máy Windows cài đặt/nâng cấp đúng, người sở hữu nghiệm thu end-to-end trước khi bán tiền thật.

Các ca kiểm thử dưới đây là **kịch bản chưa chạy**. Mỗi bước phải chỉ chạy các TC thuộc phạm vi được cấp quyền.

## BP-30

### TC-BP30-01 — Rà soát secrets/dependency

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Repo đủ mã ứng dụng
- **Thao tác:** Chạy linter, dependency audit, secrets scan đã cấu hình; rà soát false positives.
- **Kết quả mong đợi:** Không có secret lộ, lỗi nghiêm trọng được xử lý hoặc chặn phát hành.
- **Minh chứng phải nộp:** scan report, versions, commands
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP30-02 — IDOR và RBAC end-to-end

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có Staff/Admin, API, data test
- **Thao tác:** Thử truy cập order khác quyền, replay token, direct API admin operation.
- **Kết quả mong đợi:** Không truy cập chéo, không bypass xác thực/phân quyền.
- **Minh chứng phải nộp:** security integration tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP30-03 — Full regression tài chính/offline

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có mọi test từ BP-08..BP-29
- **Thao tác:** Chạy regression tài chính, sync, restore, POS UI; tổng hợp coverage và gaps.
- **Kết quả mong đợi:** Mọi P0 bắt buộc PASS; FAIL/BLOCKED được liệt kê và chặn go-live.
- **Minh chứng phải nộp:** test summary + gate report
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-31

### TC-BP31-01 — Cài đặt Windows sạch

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** Máy Windows test hoặc VM sạch
- **Thao tác:** Chạy installer, mở ứng dụng, restart OS/app, kiểm tra startup.
- **Kết quả mong đợi:** POS chạy trên Windows mục tiêu; nếu không có Windows phải UNVERIFIED.
- **Minh chứng phải nộp:** installer log + screenshot
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP31-02 — Nâng cấp không mất SQLite

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Đã cài bản cũ với dữ liệu synthetic
- **Thao tác:** Cài bản mới/migration, mở lại, đối chiếu order/payment/ledger.
- **Kết quả mong đợi:** Không mất/sửa dữ liệu tiền; có đường khôi phục nếu upgrade fail.
- **Minh chứng phải nộp:** before/after checksum/SQL tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP31-03 — Không cập nhật khi thanh toán

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Có transaction đang thực hiện và updater sandbox
- **Thao tác:** Giả lập có update lúc bấm thanh toán; thử chặn/defer.
- **Kết quả mong đợi:** Updater không ngắt transaction; không để DB ở trạng thái thanh toán nửa chừng.
- **Minh chứng phải nộp:** UI + updater logs
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-32

### TC-BP32-01 — Bán hàng trọn luồng trên máy thật

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** Máy Windows và menu/bill test; quán đồng ý pilot
- **Thao tác:** Mở ca, order, thu tiền mặt thử, in bill, chốt ca, đối soát.
- **Kết quả mong đợi:** Sổ tiền, bill, tổng ca và dashboard khớp; chủ quán trực tiếp xác nhận.
- **Minh chứng phải nộp:** signed pilot checklist + test receipts
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP32-02 — Mất mạng rồi khôi phục

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** Pilot có thể ngắt Internet an toàn
- **Thao tác:** Ngắt mạng, tạo giao dịch thử, reconnect, đối soát với D1.
- **Kết quả mong đợi:** POS bán offline; event không mất/không trùng; Admin cập nhật sau ACK.
- **Minh chứng phải nộp:** screenshots + two-side event log
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP32-03 — Thử backup/restore cuối cùng

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** Có bản backup thật của môi trường thử và máy/DB disposable
- **Thao tác:** Backup rồi restore trên môi trường tách biệt; đối chiếu dữ liệu; người sở hữu duyệt checklist.
- **Kết quả mong đợi:** Có bằng chứng phục hồi và chấp thuận rõ trước khi đưa tiền thật vào hệ thống.
- **Minh chứng phải nộp:** restore evidence + owner signoff
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

