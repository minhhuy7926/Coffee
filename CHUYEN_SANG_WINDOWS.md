# Chuyển mã nguồn BrewPOS từ Mac sang Windows

## File chuyển

Tải `BrewPOS-source-Windows-2026-12-01.zip` trong cùng thư mục kết quả này. Đây là **mã nguồn dự án**, chưa phải bộ cài `.exe` cho khách.

ZIP gồm mã POS, Admin, Cloud API, ảnh menu, tài liệu, cấu hình và các file khóa phiên bản phụ thuộc. ZIP không gồm `target/` (khoảng 11 GB build Rust có thể tạo lại), `node_modules/`, `dist/`, `.wrangler/`, database SQLite thử, khóa bí mật và log. Git của dự án trên Mac chưa có commit hay remote, nên ZIP không gồm `.git/` và không mất lịch sử commit nào.

## Cách chuyển bằng trình duyệt

1. Trên **Windows**, mở [Google Drive](https://drive.google.com), đăng nhập cùng tài khoản Google đang dùng trên Mac và tìm `BrewPOS-source-Windows-2026-12-01.zip` trong **My Drive / Drive của tôi**. Bấm **Download / Tải xuống**. File này nằm trong Drive riêng, không được chia sẻ công khai.
2. Trên **Windows**, tạo thư mục trong Documents, ví dụ `Documents\BrewPOS`. Nhấp phải ZIP → **Extract All / Giải nén tất cả**. Bên trong sẽ có thư mục `quanLyCofffee`.
3. Kiểm tra có các tệp `quanLyCofffee\apps\pos-desktop\package.json`, `quanLyCofffee\apps\pos-desktop\src-tauri\Cargo.lock`, `quanLyCofffee\photodata\manifest.json` và `quanLyCofffee\docs\PROGRESS.md`.
4. Nếu muốn kiểm tra file không hỏng, tải thêm `BrewPOS-source-Windows-2026-12-01.sha256` từ Drive, mở PowerShell tại nơi đặt ZIP và chạy `Get-FileHash -Algorithm SHA256 .\BrewPOS-source-Windows-2026-12-01.zip`. So sánh kết quả với nội dung file `.sha256`.
5. Trong **Codex trên Windows**, chọn mở thư mục dự án rồi chọn thư mục `quanLyCofffee` vừa giải nén. Dự án trên Mac không tự xuất hiện trong danh sách dự án Windows.

**Chỉ sau khi thư mục trên Windows mở được và các tệp trên có mặt**, hãy xóa bản mã nguồn còn lại trên Mac nếu bạn muốn. Các thư mục build/cache trên Mac có thể dọn riêng vì có thể tạo lại; không xóa dữ liệu SQLite thật nếu có.

## Tạo bộ cài thử trên Windows

Người phụ trách kỹ thuật cần cài công cụ theo [hướng dẫn Tauri cho Windows](https://v2.tauri.app/start/prerequisites/) (Node.js, Rust MSVC, Microsoft C++ Build Tools). Trong PowerShell tại `quanLyCofffee\apps\pos-desktop`:

```powershell
npm ci
npm run tauri:build -- --bundles nsis
```

File thử dự kiến nằm ở `src-tauri\target\release\bundle\nsis\`. Bản này chưa ký số và chưa được nghiệm thu trên Windows, không phát cho khách hoặc dùng doanh thu thật.
