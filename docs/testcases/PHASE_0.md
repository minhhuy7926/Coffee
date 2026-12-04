# Phase 0 — Chuẩn bị & xác minh môi trường

**Phạm vi:** BP-00 đến BP-02. **Gate:** Báo cáo môi trường có bằng chứng; yêu cầu nghiệp vụ rõ; ứng dụng mẫu chạy trên Windows và test nền tảng thực thi được.

Các ca kiểm thử dưới đây là **kịch bản chưa chạy**. Mỗi bước phải chỉ chạy các TC thuộc phạm vi được cấp quyền.

## BP-00

### TC-BP00-01 — Kiểm kê workspace và Git không phá hủy

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Có quyền đọc thư mục dự án
- **Thao tác:** Liệt kê file gốc; chạy git status (nếu là repo); so sánh thay đổi trước/sau kiểm tra.
- **Kết quả mong đợi:** Báo cáo rõ repo có/không, nhánh, thay đổi chưa commit; không chỉnh sửa mã ứng dụng.
- **Minh chứng phải nộp:** docs/ENVIRONMENT_AUDIT.md, log git status
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP00-02 — Kiểm tra công cụ Windows thực tế

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Máy mục tiêu Windows sẵn sàng hoặc môi trường khác được mô tả
- **Thao tác:** Chạy các lệnh đọc phiên bản Node/npm hoặc pnpm, Rust/Cargo, Git, Windows SDK/MSVC, WebView2/Tauri prerequisites theo nền tảng.
- **Kết quả mong đợi:** Mỗi công cụ có phiên bản/bằng chứng hoặc trạng thái MISSING/BLOCKED; không phỏng đoán Windows build khi chạy ở OS khác.
- **Minh chứng phải nộp:** lệnh + stdout/stderr, môi trường, audit table
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP00-03 — Kiểm kê Agent Skills đã cài

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Workspace có/không có .agents/skills
- **Thao tác:** Liệt kê thư mục skill và file SKILL.md; kiểm tra mục đích, tên, nội dung cần thiết bằng thao tác chỉ đọc.
- **Kết quả mong đợi:** Danh sách skill có đường dẫn thực; nêu rõ skill lỗi/thiếu; không tự cài hay chạy script không tin cậy.
- **Minh chứng phải nộp:** bảng skills trong ENVIRONMENT_AUDIT.md
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP00-04 — Xác minh phạm vi ghi file BP-00

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Đã có baseline danh sách file
- **Thao tác:** So sánh diff cuối bước; kiểm tra không xuất hiện app source, package install, secret, production deployment.
- **Kết quả mong đợi:** Chỉ docs audit, báo cáo nghiệm thu và progress được thay đổi theo phạm vi BP-00.
- **Minh chứng phải nộp:** git diff hoặc danh sách file delta
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-01

### TC-BP01-01 — Tài liệu đủ tình huống nghiệp vụ

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** ROADMAP và yêu cầu phiên bản V1 sẵn có
- **Thao tác:** Đối chiếu tài liệu với order states, thanh toán tiền mặt/chuyển khoản, hủy/hoàn, ca, Staff/Admin.
- **Kết quả mong đợi:** Mỗi luồng có tiêu chí chấp nhận; không lẫn phạm vi SaaS/licensing hay đa chi nhánh.
- **Minh chứng phải nộp:** REQUIREMENTS.md + traceability checklist
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP01-02 — Quy tắc tài chính được chốt

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** DOMAIN_RULES.md đã soạn
- **Thao tác:** Kiểm tra VND integer, snapshots giá, immutable ledger, refund event, retry/idempotency.
- **Kết quả mong đợi:** Không có quy tắc mâu thuẫn; giá lịch sử bất biến, tiền tính bằng số nguyên.
- **Minh chứng phải nộp:** DOMAIN_RULES.md trích mục liên quan
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP01-03 — Giới hạn offline được mô tả

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Tài liệu phạm vi đã có
- **Thao tác:** Đọc tình huống offline cash, transfer chưa xác minh, stale dashboard, quyền bị thu hồi khi offline.
- **Kết quả mong đợi:** Không có cam kết sai về online banking hoặc tức thời; vấn đề cần quyết định được liệt kê.
- **Minh chứng phải nộp:** DECISIONS.md + acceptance notes
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-02

### TC-BP02-01 — Khởi động ứng dụng Tauri trên Windows

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** Node/Rust/toolchain được xác minh; repo khởi tạo
- **Thao tác:** Chạy lệnh phát triển desktop được dự án ghi nhận trên Windows.
- **Kết quả mong đợi:** Cửa sổ ứng dụng hiện thực, không lỗi runtime; nếu không có Windows ghi UNVERIFIED.
- **Minh chứng phải nộp:** ảnh cửa sổ + lệnh + log Windows
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP02-02 — Lint/typecheck/unit smoke

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Workspace đã cấu hình scripts
- **Thao tác:** Chạy scripts lint, typecheck, test smoke tương ứng.
- **Kết quả mong đợi:** Tất cả lệnh thực sự chạy PASS và có log; không chỉ suy luận từ việc tạo source.
- **Minh chứng phải nộp:** logs và exit codes
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP02-03 — Kiểm tra repo sạch và secrets

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Repo đã tạo và có gitignore
- **Thao tác:** Kiểm tra .gitignore; tìm secret placeholder/tokens; kiểm tra file lock và scripts.
- **Kết quả mong đợi:** Không có secret thật hoặc dữ liệu nhạy cảm; thư mục build/db local bị loại trừ phù hợp.
- **Minh chứng phải nộp:** git status + secrets scan report
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

