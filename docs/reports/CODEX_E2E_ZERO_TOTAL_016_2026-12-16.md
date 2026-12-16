# Nghiệm thu local đơn 0 ₫ trả bằng điểm · 16/12/2026

**PASS local** cho lớp nghiệp vụ Rust của POS, SQLite 016, Worker và D1 0017/0018. Bài kiểm chứng gọi hàm thanh toán thật của POS, dừng Wrangler trước khi chốt, kết thúc tiến trình POS và mở lại cùng SQLite. D1 và khách thử được tạo mới cho mỗi lượt. Phần này cập nhật lỗi đơn kết hợp trong báo cáo E2E trước.

| Bộ kiểm chứng | Kết quả |
|---|---|
| POS Rust · toàn bộ test thư viện | 74/74 PASS |
| Worker riêng · zeroTotalOrder và loyalty | 3/3 PASS |
| POS Rust → Worker → D1 · lệnh E2E chuẩn | 36/36 PASS |

## Đối soát theo cùng mã đơn

| Thời điểm | SQLite / D1 | Két kỳ vọng | Kết quả |
|---|---|---:|---|
| Trước chốt | 80 điểm hai bên | 100.000 ₫ | Một món 30.000 ₫, 60 điểm × 500 ₫ |
| Mất mạng, chốt đơn | POS đã chốt, sự kiện đang chờ gửi lại. D1 có 0 đơn theo mã này | | Khởi động lại POS với cùng SQLite |
| Kết nối lại | 1 đơn PAID, 1 CASH_SALE 0. Sau ACK, 1 REDEEM theo mã đơn, −60 điểm. Hai bên còn 20 điểm | 100.000 ₫ | Snapshot do Rust tạo có dòng món, subtotal = discount = loyalty_redeem_vnd = 30.000 ₫, total = 0 |
| Gửi lại cùng sự kiện và khóa | Cả sự kiện bán và bút toán đổi điểm nhận ACK_DUPLICATE. D1 vẫn có 1 đơn, 1 sự kiện, 1 bút toán, 20 điểm | | Mức tăng doanh thu và số đơn có thu tiền đều bằng 0 |
| Hoàn tiền rồi hủy bằng quyền Admin | POS từ chối hoàn tiền. Hủy hai lần trả cùng mã hủy, tạo 1 REDEEM_REVERSE +60, số dư 80 trên SQLite và D1 | 100.000 ₫ | 0 giao dịch hoàn tiền. Không phát sinh EARN, QR hay dòng sổ tiền cho đơn mẫu |

**Đơn kết hợp** dùng một khách thử riêng có 40 điểm. POS từ chối đổi 40 điểm khi món 30.000 ₫ đã giảm khuyến mãi 10.000 ₫. Chốt với số tiền đưa bằng 0 và đúng phiên bản đơn cũng bị từ chối. Đơn còn OPEN, phải thu 20.000 ₫. Số dư hai bên vẫn 40, SQLite không tạo sự kiện bán 0 hoặc bút toán điểm và D1 không có đơn này.

**Nâng cấp POS** giữ nguyên migration 015. Test dựng hai đơn kết hợp ở schema 015. Một đơn chốt được trước nâng cấp và giữ nguyên lịch sử sau nâng cấp. Trigger 016 chặn cập nhật trực tiếp đơn còn mở sang PAID. Rust kiểm tra cả lúc chọn điểm lẫn lúc chốt.

**Hợp đồng Worker** yêu cầu snapshot của đơn 0 ₫ ghi rõ phần giảm bằng điểm bằng toàn bộ subtotal. Sáu biến thể từ sự kiện Rust nhận HTTP 400 INVALID_EVENT gồm QR 0, hoàn tiền 0, số âm, thiếu snapshot, điểm chỉ trả một phần và thiếu trường giá trị điểm. Bộ test Worker riêng còn kiểm tra D1 và trường hợp REDEEM lệch giá trị snapshot.

## Tái lập trên Windows

Node v24.15.0, Wrangler 4.169.1, Cargo 1.100.1. Chạy từ gốc dự án, dùng gói đã cài và thư mục build có quyền ghi.

```powershell
$env:CARGO_NET_OFFLINE = 'true'
$env:CARGO_TARGET_DIR = Join-Path $env:TEMP 'claude\s\906851772243\scratchpad\claude-target'
Push-Location apps/pos-desktop/src-tauri
cargo test --lib --quiet
Pop-Location
Push-Location apps/cloud-api
node --test --test-concurrency=1 test/zeroTotalOrder.test.mjs test/loyalty.test.mjs
node test/e2e/posZeroTotal.e2e.mjs
Pop-Location
```

E2E tự áp migration D1 bằng `--local --persist-to`, mở Worker trên 127.0.0.1 và khởi chạy tiến trình Rust riêng cho từng pha. Hai lượt đầu bị ngắt với `fetch failed` trước khi có kết quả kiểm tra. Lượt chẩn đoán dùng kết nối HTTP mới cho từng yêu cầu đạt 36/36. Lệnh chuẩn dùng cùng cơ chế cho máy khách của bài test và đạt lại 36/36 trên D1 mới.

Dấu vân tay SHA-256 rút gọn của bản kiểm chứng: POS migrations `35cb47247567`, payments `6fc52f506edf`, loyalty `c96c8deefe6e`, refunds `8b188b920f32`. Worker sync `79fa49ef33a2`, loyalty `5732e8dfcdef`, D1 0017 `80fbd2e46a52`, 0018 `288103b62206`. Test Rust E2E `d980c47cbd12`, trình chạy Node `09fb70fcd9e8`.

## Phạm vi còn mở

- **UNVERIFIED** cho thao tác trên màn hình POS cài thật và hiển thị trên iPhone. Antigravity phụ trách giao diện. Kết quả ở đây kiểm chứng lớp nghiệp vụ và báo cáo API.
- **BLOCKED** cho in giấy đơn 0 ₫. Nhánh chốt điểm hiện chưa tạo lệnh in. Người phụ trách Rust xử lý hàng đợi in, chủ quán thử máy in.
- **UNVERIFIED** cho hàng đợi cũ mang snapshot 0 ₫ thiếu `loyalty_redeem_vnd` khi nâng cấp thực tế. Worker hiện từ chối định dạng này. Trước triển khai, người phụ trách POS và Cloud cần đối soát nếu có sự kiện cũ đang chờ.
- Các BP rủi ro cao giữ **AWAITING_OWNER_ACCEPTANCE**. Chỉ dùng môi trường local và dữ liệu thử.
