# BrewPOS — Hướng dẫn vận hành chạy thử một cửa hàng

**Chỉ dành cho pilot trên máy và dữ liệu thử.** Không nhận tiền thật cho đến khi phiếu `PILOT_CHECKLIST_BP32.md` được chủ quán ký và tất cả P0 đạt. Hiện chưa có máy in nhiệt để kiểm bill giấy.

## Trước khi mở ca

1. Trên máy Windows thử, xác nhận ứng dụng, ngày giờ Việt Nam, menu/giá, tài khoản STAFF/ADMIN, số phiên bản và vị trí SQLite qua diagnostics.
2. Admin kiểm tra backup mới nhất: `integrity_check=ok`, SHA-256 khớp manifest, đích nằm trên **ổ vật lý thứ hai** đã xác minh. R2 chưa cấu hình là trạng thái hợp lệ cho pilot offline, nhưng không thay bản sao ngoài máy.
3. Mở ca với tiền đầu ca đã đếm. Ghi mã ca, nhân viên, giờ bắt đầu, số tiền; không dùng cùng một ca cho hai máy khi chưa có quy trình hòa giải.

## Giao dịch tiền mặt thử

1. Chọn món, size/topping đã được chủ quán xác nhận; đọc lại tên, số lượng, đơn giá, giảm giá, tổng VND trên giỏ.
2. Lưu đơn; nhập số tiền khách đưa thử. Chỉ coi là đã thu khi service trả `PAID` kèm `payment_id`/`event_id`. Nếu lỗi hoặc hết thời gian chờ, mở lại đơn và tra ledger trước khi thao tác lại; dùng cùng idempotency key khi retry.
3. In bill thử 58/80 mm. Nếu máy in báo lỗi, đơn `PAID` vẫn tồn tại; ghi trạng thái hàng đợi, sửa máy in rồi in lại theo lệnh reprint. Không tạo thanh toán mới để chữa lỗi in.
4. Ghi mã đơn, mã thanh toán, mã sự kiện, bill giấy, tiền đưa/thối lại và ảnh màn hình vào phiếu pilot.

## Mất mạng và đồng bộ lại

1. Chỉ ngắt mạng của máy thử. Tạo giao dịch synthetic khi offline, chụp số outbox chờ và ledger cục bộ.
2. Khôi phục mạng, chạy đồng bộ đến khi nhận ACK. Đối chiếu **từng event ID và amount** giữa SQLite và D1; tổng thuần Cloud phải khớp sau ACK. Nếu stale/failed/conflict, dừng chốt số liệu Cloud và điều tra, không sửa trực tiếp ledger.
3. Admin báo cáo chỉ gồm sự kiện đã nhận; cảnh báo stale/backup phải còn thấy cho đến khi trạng thái thật được báo lại.

## Chốt ca và xử lý lệch

1. Đếm tiền vật lý. So tiền đầu ca + bán tiền mặt − hoàn tiền mặt + thu quỹ − chi quỹ với tiền đếm, ghi chênh lệch integer VND.
2. Nếu lệch, giữ nguyên ledger và ghi lý do/biên bản; không tạo giao dịch bù giả để làm đẹp báo cáo.
3. Chốt ca sau khi đối chiếu bill giấy, các khoản hoàn, outbox và báo cáo Admin. Nếu Cloud chưa đồng bộ, ghi rõ số liệu Cloud chưa đầy đủ.

## Backup và phục hồi thử

1. Tạo Online Backup vào đích thứ hai; mở manifest, kiểm hash/size/integrity/FK và các tổng ledger/outbox.
2. Khôi phục **vào database thử mới**. So ID/tổng với manifest. Thử file hỏng và đường dẫn DB đang có dữ liệu mới hơn: cả hai phải bị từ chối. Không copy đè SQLite/WAL đang chạy.
3. Nếu cần thay máy thật, dừng dùng hệ thống và lập kế hoạch hòa giải mọi event phát sinh sau thời điểm backup; chỉ owner phê duyệt phục hồi.

## Dừng pilot ngay khi

Thanh toán thiếu hoặc nhân đôi ledger, bill giấy sai tổng, mất dữ liệu sau restart, outbox không thể hòa giải, backup không mở được, quyền STAFF vượt ADMIN, hoặc installer nâng cấp làm thay đổi ID/amount. Lưu log/ảnh trước khi đóng app và không dùng tiền thật.
