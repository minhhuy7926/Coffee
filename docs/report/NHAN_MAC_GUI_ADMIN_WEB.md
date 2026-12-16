# Nhờ bên Mac gửi mã Admin Web

Chào bạn, cảm ơn bạn đã làm phần Duyệt ca và gửi báo cáo, ảnh.

Bản Admin Web trên Mac khác bản trên máy Windows, nên 6 tệp và bản vá không ghép được: bản Mac có thêm `BestSellers`, `OverviewChart`, `overviewDemo`, `overviewData`, `overview.css`. Bên Windows đã tự viết lại phần Duyệt ca cho bản của mình. Giờ mình cần gộp hai bản làm một, để lần sau sửa không bị lệch.

Bạn giúp mình gửi một tệp zip như sau. **Chỉ gửi, không sửa thêm gì.**

## 1. Thư mục cần nén

Lấy từ thư mục gốc dự án trên Mac:

- `apps/admin-web/`, nén nguyên thư mục, gồm cả `ios/` và `capacitor.config.ts`
- `design-system/`

## 2. Bỏ ra, không đưa vào zip

- `node_modules/`, `dist/`
- `ios/App/Pods/`, `ios/App/build/`, `DerivedData`, mọi thư mục `build/`
- Tệp `.env*`, chứng chỉ, hồ sơ ký (`*.p12`, `*.mobileprovision`, `*.cer`), `xcuserdata/`
- Mọi tệp chứa mật khẩu hoặc token

Bạn có thể nén bằng lệnh này, chạy ở thư mục gốc dự án:

```bash
zip -r BrewPOS-admin-web-mac.zip apps/admin-web design-system \
  -x "*/node_modules/*" "*/dist/*" "*/Pods/*" "*/build/*" "*/DerivedData/*" \
     "*/xcuserdata/*" "*.env*" "*.p12" "*.mobileprovision" "*.cer"
```

## 3. Cho mình biết mã này lấy từ đâu

Chạy các lệnh sau ở thư mục gốc dự án rồi gửi lại kết quả:

```bash
git remote -v
git branch --show-current
git log -5 --oneline
git status --short
```

Nếu dự án không dùng git, bạn ghi giúp mình là mã được lấy từ đâu (GitHub, zip, máy ai gửi) và vào ngày nào.

## 4. Gửi lại

- Tệp `BrewPOS-admin-web-mac.zip`
- Kết quả các lệnh ở mục 3

Cảm ơn bạn!
