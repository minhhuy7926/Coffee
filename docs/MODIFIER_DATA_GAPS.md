# Khoảng trống Dữ liệu Size / Topping / Vị Kem (`BP-06`)

Tài liệu này phân tách minh bạch 3 nhóm dữ liệu khi triển khai giỏ hàng `BP-06` trên nền nguồn `photodata` (`55` món, `10` nhóm):

---

## 1. SOURCE DATA (Dữ liệu thật từ Photodata)

- `55` sản phẩm với tên tiếng Việt, danh mục, ảnh JPEG `640×640` và đơn giá nguyên VND (`7.000 ₫` – `120.000 ₫`).
- Nhóm `topping` (`Topping trà sữa`) có 5 mục thật kèm giá bán thật: `Trân châu dẻo` (`7.000 ₫`), `Trân châu giòn` (`7.000 ₫`), `Nha đam` (`7.000 ₫`), `Kem trứng` (`7.000 ₫`), `Kem cheese` (`7.000 ₫`).

---

## 2. DEMO CONFIGURATION (Cấu hình thử nghiệm trong BP-06)

- Trong [demoModifierFixtures.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/domain/cart/demoModifierFixtures.ts), 5 mục nhóm `topping` từ Photodata được gắn tạm dưới dạng tùy chọn thêm **tùy chọn (optional)** cho các món thuộc nhóm `milk_tea` (`Trà sữa`) và gắn nhãn rõ **`DEMO CONFIGURATION · Giá từ Photodata`** để kiểm thử giao diện Dialog và phép cộng đa tùy chọn.
- Hai fixture riêng trong [demoModifierFixtures.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/domain/cart/demoModifierFixtures.ts) (`TEST_SIZE_FIXTURES` và `TEST_ICE_CREAM_2FLAVOR_GROUP`) chỉ xuất cho unit tests kiểm tra logic tính size & ràng buộc chọn 2 vị, **không hiển thị** lên menu thật như quy tắc production.

---

## 3. PENDING OWNER DECISION (Chờ chủ quán quyết định)

1. **Quy tắc Size (`S / M / L`) & phụ thu theo size:** Photodata không có bảng size hoặc mức phụ thu theo món; hiện mọi món dùng trực tiếp giá gốc niêm yết.
2. **Ma trận kết hợp Topping theo nhóm đồ uống:** Chủ quán cần chốt nhóm nào (`milk_tea`, `fruit_tea`, `yogurt`, `matcha`...) được phép thêm topping nào và giới hạn tối đa bao nhiêu topping/ly.
3. **Danh sách vị cho món `ice_cream_07` ("Kem mix vị (2 vị tự chọn)"):** Hiện UI hiển thị thông báo rõ `PENDING_OWNER_DECISION` và cho phép ghi chú tạm thay vì bịa danh sách vị kem giả.
4. **Chính sách giảm giá `STAFF` và hạn mức giảm tối đa:** Chỉ mới có hàm `validateDiscount` kiểm tra biên `0 <= discount <= subtotal`, chưa bật tính năng giảm giá production.
