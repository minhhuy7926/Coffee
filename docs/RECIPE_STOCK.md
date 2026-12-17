# Công thức món & tự trừ kho nguyên liệu (`RECIPE_STOCK.md`)

## Hoạt động thế nào
1. **Quản trị → Công thức món**: mỗi món có danh sách nguyên liệu + định lượng cho 1 phần.
   - Định lượng nhập theo g (kho tính kg), ml (kho tính lít), còn lại theo đúng đơn vị kho (quả, cái, hũ, gói).
   - Màn hình tính **giá vốn nguyên liệu / phần**, lãi gộp và % giá vốn theo đơn giá nhập gần nhất.
   - Nút **Nạp công thức mẫu** thêm 56 nguyên liệu + công thức cho 55 món trong `photodata/menu.csv`
     (định lượng tham khảo, **không ghi đè** công thức đã sửa).
2. **Sau mỗi lần thanh toán** (tiền mặt, SePay, VietQR, đơn 0 ₫ trả bằng điểm) và khi mở POS / trang quản trị,
   lệnh Rust `apply_recipe_stock_consumption` đọc các đơn **đã thanh toán** trong SQLite và trừ kho:
   - món × số lượng × định lượng; topping chọn kèm (`demo-topping-<id>`) trừ theo công thức của món topping;
   - mỗi đơn chỉ trừ **một lần** (mốc thời gian thanh toán bất biến + danh sách đơn đã trừ);
   - lần chạy đầu tiên chỉ đặt mốc, **không trừ ngược** đơn cũ;
   - ghi phiếu “Xuất dùng” tự động, gộp 1 phiếu / nguyên liệu / ngày;
   - tồn không xuống dưới 0.
3. **Cảnh báo tồn kho**: nguyên liệu có `tồn < 20% mức tồn tối đa` hiện “Sắp hết”; tồn bằng 0 hiện “Hết” ở màn bán hàng và Kho nguyên liệu (nút “Đã biết” để ẩn;
   báo lại khi nguyên liệu đã được nhập lên rồi lại tụt xuống).

## Ranh giới an toàn
- Không thêm migration, không đổi bảng đơn/thanh toán/sổ cái. Chỉ **đọc** `confirmed_payments`,
  `zero_total_sales`, `order_lines`, `order_line_modifiers` và **ghi** các khóa JSON kho trong `app_metadata`
  (`workspace_recipes_json`, `workspace_inventory_json`, `workspace_stock_movements_json`,
  `workspace_recipe_consumption_json`) — nên có trong bản sao lưu SQLite.
- STAFF gọi được lệnh trừ kho vì số lượng lấy từ SQLite, không nhận từ giao diện. Sửa công thức vẫn chỉ ADMIN.

## Giới hạn hiện tại
- Chưa tính theo size (S/M/L) — size hiện chỉ là dữ liệu test.
- Hoàn tiền **không** cộng lại kho (nguyên liệu coi như đã dùng); nếu cần, ghi phiếu nhập điều chỉnh.
- Kho mới cài có tồn đầu = 0: cần **Nhập kho** tồn đầu kỳ trước khi bán, nếu không mọi nguyên liệu đều báo sắp hết.

## Kiểm thử
- Rust: `cargo test --lib recipe_stock` (5 test: mốc lần đầu, trừ 1 lần + topping, gộp phiếu theo ngày, thiếu công thức, không âm).
- Frontend: `npx vitest run src/domain/inventory` (9 test, gồm kiểm tra bộ mẫu phủ đủ 55 món).
