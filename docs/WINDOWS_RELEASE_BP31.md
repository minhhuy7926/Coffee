# BP-31 — Quy trình kiểm tra bộ cài Windows trên dữ liệu thử

**Chưa phải hướng dẫn phát hành production.** Chỉ dùng installer ứng viên chưa ký từ Windows CI hoặc build tại máy thử. Không cài lên máy đang bán hàng.

## 1. Chuẩn bị và định danh bản build

1. Chạy workflow `windows-ci.yml` trên một revision đã commit; lưu run URL, commit SHA, `installer-sha256.txt` và artifact `brewpos-windows-x64-unsigned-candidate`. Workflow chỉ tạo một NSIS `.exe` cài theo tài khoản hiện tại, có WebView2 offline và ngôn ngữ tiếng Việt. Workspace hiện tại chưa có Git remote và chưa có CI run.
2. Trên Windows 10/11 x64 thử nghiệm, đối chiếu `Get-FileHash -Algorithm SHA256 <installer>` với checksum artifact. Ghi phiên bản Windows, kiến trúc, WebView2, installer path và thời điểm.
3. Dùng tài khoản/máy thử và database synthetic; không dùng database cửa hàng. Bộ cài chưa ký có thể hiện cảnh báo hệ điều hành; không bỏ qua cảnh báo để dùng production.

## 2. Cài sạch, mở lại

1. Cài trên Windows test sạch. Chụp màn hình từng bước và lưu installer log.
2. Mở BrewPOS, đăng nhập tài khoản thử, kiểm tra giao diện và `get_storage_diagnostics`: `integrity_check=ok`, FK=0, đường dẫn DB thuộc profile thử.
3. Tạo ca và một đơn/thanh toán synthetic 30.000 ₫; ghi `order_id`, `payment_id`, `event_id`, tổng ledger/outbox. Đóng app, restart Windows, mở lại và đối chiếu cùng ID/tổng. Không dùng tiền thật.

## 3. Thử nâng cấp

1. Chỉ khi có bản phát hành cũ **khác phiên bản**: cài bản cũ trên profile thử, tạo dữ liệu synthetic và chạy BP27 backup ra ổ thứ hai, kiểm checksum, `integrity_check` và bản khôi phục thử BP28.
2. Ghi danh sách ID và tổng từ SQLite trước nâng cấp. Đóng ca và app, cài bản ứng viên mới; mở lại và so chính xác order/payment/ledger/outbox, trạng thái ACK/pending, migration version. Lưu ảnh, log và kết quả SQL trước/sau.
3. Nếu migration fail, dừng chạy, giữ nguyên DB và log. Không copy đè file DB/WAL đang chạy, không hạ binary để mở DB schema mới. Khôi phục chỉ vào DB thử riêng rồi hòa giải sự kiện mới hơn backup trước bất kỳ quyết định thay máy.

## 4. An toàn cập nhật

Build hiện không có updater tự động. Không kích hoạt cập nhật trong phiên thanh toán. Nếu bổ sung updater sau này, phải có sandbox test cho `TC-BP31-03`: tạo giao dịch đang chờ, phát hiện bản mới, xác nhận cập nhật được hoãn đến sau COMMIT/đóng ca, DB không có trạng thái nửa giao dịch.

## 5. Cổng phát hành

Chưa có chứng thư ký code, khóa cập nhật, bộ cài Windows đã chạy hoặc ảnh/log nâng cấp. Artifact CI là **unsigned test candidate**, không phải link tải cho khách. Production yêu cầu ký, xác minh nguồn build, Windows UAT, BP14 máy in thật, BP27/28 backup/restore và chủ dự án phê duyệt riêng; không tự công bố phiên bản. Xem `docs/WINDOWS_CUSTOMER_DISTRIBUTION.md` cho đường phát hành một file `.exe` và `docs/CUSTOMER_INSTALL_WINDOWS.md` cho hướng dẫn khách.
