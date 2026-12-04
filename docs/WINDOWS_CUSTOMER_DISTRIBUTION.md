# BrewPOS — Đường phát hành Windows dễ cài cho khách

## Trải nghiệm đích

Khách nhận **một đường tải chính thức, một file `.exe`, cài theo tài khoản Windows hiện tại, rồi mở BrewPOS từ Start**. Khách không phải tạo tài khoản GitHub, tải ZIP artifact, cài công cụ lập trình hay tự chọn `.msi`/`.exe`.

Ứng viên hiện tại dùng Tauri NSIS cho Windows 10/11 x64, một `.exe`, `installMode=currentUser` để không cần quyền quản trị cho phần BrewPOS, và `webviewInstallMode=offlineInstaller` để gói WebView2 cùng file. Đổi lại, file cài đặt lớn hơn khoảng 127 MB. Ngôn ngữ bộ cài đặt là tiếng Việt. Chưa có bản build Windows thực tế để xác nhận kết quả trên máy khách.

## Ranh giới thử nghiệm và phát hành

- `.github/workflows/windows-ci.yml` chỉ tạo **unsigned test candidate**, lưu SHA-256 và upload artifact 7 ngày. Artifact Actions yêu cầu quyền truy cập repo và không phải kênh tải cho khách.
- Kênh khách hàng cần một URL HTTPS ổn định trên trang/nguồn chính thức, trỏ đến **bản phát hành đã ký**, kèm phiên bản, đơn vị phát hành và SHA-256. Không đặt nút tải công khai trước khi có file thật và nghiệm thu.
- Cần chứng thư ký mã Windows thuộc đơn vị phát hành và quy trình ký bảo vệ khóa riêng. Ký ứng dụng giảm cảnh báo/khó khăn cài đặt nhưng không bảo đảm SmartScreen hết cảnh báo ngay ở bản mới.
- Chưa bật updater tự động. Trên Windows, Tauri updater có thể đóng ứng dụng khi cài cập nhật; việc nâng cấp chỉ được phép sau khi chốt ca, đồng bộ và backup được kiểm tra. Khi triển khai updater, phải ký gói cập nhật, thử hoãn cập nhật trong lúc thanh toán và thử nâng cấp không mất SQLite trước khi bật cho khách.

## Cổng phát hành bộ cài khách hàng

1. Đưa mã lên revision có định danh và chạy Windows CI; giữ URL run, SHA-256 và artifact thử.
2. Cài sạch trên Windows 10/11 x64; kiểm tra WebView2 khi máy mất mạng, tiếng Việt, shortcut, gỡ cài và cài lại.
3. Thử nâng cấp trên dữ liệu synthetic: ID đơn/payment/ledger/outbox trước và sau phải khớp; backup/restore thử thành công.
4. Ký file ứng dụng và bộ cài; kiểm tra chữ ký/nhà phát hành trên Windows, quét phần mềm độc hại và thử tải qua trình duyệt thường dùng.
5. Hoàn tất BP14 máy in giấy, BP27/28 ổ backup thứ hai, BP30 audit, BP31 Windows UAT và BP32 pilot có chữ ký chủ quán.
6. Công bố **một** nút tải cho Windows trên nguồn chính thức. Đưa `docs/CUSTOMER_INSTALL_WINDOWS.md` thành phần hướng dẫn cạnh nút tải và cung cấp đầu mối hỗ trợ.

**Thông tin còn cần từ chủ dự án để công bố:** tên đơn vị phát hành hiển thị trong chữ ký, chứng thư/dịch vụ ký mã, và địa chỉ trang tải chính thức. Không lưu khóa ký trong repo.
