# Phase 5 — Backup & khôi phục

**Phạm vi:** BP-27 đến BP-29. **Gate:** Có bản sao lưu hợp lệ và khôi phục thử thành công không ghi đè sự kiện mới; R2 tùy chọn không chặn POS.

Các ca kiểm thử dưới đây là **kịch bản chưa chạy**. Mỗi bước phải chỉ chạy các TC thuộc phạm vi được cấp quyền.

## BP-27

### TC-BP27-01 — SQLite Online Backup hợp lệ

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** DB có dữ liệu và WAL đang hoạt động
- **Thao tác:** Chạy online backup, kiểm tra checksum và PRAGMA integrity_check của bản sao.
- **Kết quả mong đợi:** Backup nhất quán và mở được, không copy file db đang chạy đơn thuần.
- **Minh chứng phải nộp:** backup log + integrity result
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP27-02 — Lỗi đích backup được cảnh báo

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Đích backup read-only / disk full giả lập
- **Thao tác:** Chạy lịch backup vào nơi không ghi được.
- **Kết quả mong đợi:** Trạng thái BACKUP_FAILED, cảnh báo rõ; không xóa bản backup cũ tốt.
- **Minh chứng phải nộp:** failure log + UI alert
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP27-03 — Backup tách ổ vật lý

- **Ưu tiên / hình thức:** `P1` · `MANUAL`
- **Điều kiện trước:** Có ổ thứ hai hoặc môi trường test mô phỏng
- **Thao tác:** Cấu hình đích cùng ổ và ổ khác; kiểm tra health summary.
- **Kết quả mong đợi:** Cảnh báo backup cùng ổ không đủ chống hỏng ổ; ghi thông tin vị trí lưu.
- **Minh chứng phải nộp:** settings screenshots
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-28

### TC-BP28-01 — Khôi phục vào database riêng

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Có backup hợp lệ và disposable test environment
- **Thao tác:** Restore file vào DB test, kiểm tra integrity và tổng giao dịch so với manifest.
- **Kết quả mong đợi:** Khôi phục thành công; ID/tổng tiền/ledger khớp nguồn.
- **Minh chứng phải nộp:** restore log + SQL comparisons
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP28-02 — Ngăn ghi đè dữ liệu mới

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** DB đích có event mới hơn backup
- **Thao tác:** Thử restore trực tiếp đè DB đang chạy theo flow UI.
- **Kết quả mong đợi:** Ứng dụng chặn hoặc yêu cầu quy trình hòa giải có kiểm soát, không xóa event mới.
- **Minh chứng phải nộp:** restore guard tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP28-03 — Backup hỏng bị phát hiện

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Một bản backup cố ý sửa byte/checksum
- **Thao tác:** Thử restore vào DB thử nghiệm.
- **Kết quả mong đợi:** Restore từ chối, ghi lỗi integrity/checksum, không làm hỏng DB gốc.
- **Minh chứng phải nộp:** corrupt backup log
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-29

### TC-BP29-01 — Không bật R2 vẫn chạy bình thường

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Cloudflare R2 chưa kích hoạt
- **Thao tác:** Mở POS và Admin health, thử hoạt động cash offline.
- **Kết quả mong đợi:** POS không phụ thuộc R2; hiển thị Cloud backup CHUA_CAU_HINH, không báo xanh sai.
- **Minh chứng phải nộp:** screenshots + service behavior
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP29-02 — R2 backup và xác minh (nếu được bật)

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Có R2 test bucket và quyền được owner duyệt
- **Thao tác:** Tạo backup thử; tải lại/calculate checksum; kiểm tra retention khi cấu hình có.
- **Kết quả mong đợi:** Checksum khớp, backup có thể đọc được; không tự nhận là bản off-provider.
- **Minh chứng phải nộp:** R2 test artifact metadata + hash
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP29-03 — Cảnh báo sync/backup trễ

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có fixture trạng thái last sync/backup trễ
- **Thao tác:** Mô phỏng sync quá hạn và backup thất bại trong health center.
- **Kết quả mong đợi:** Cảnh báo hiện cho Admin với mốc thời gian đúng; không che trạng thái stale.
- **Minh chứng phải nộp:** health UI tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

