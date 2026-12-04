# BrewPOS Menu & Search UI (`BP-05`)

- **Bước lộ trình:** `BP-05` — Menu Search, Category Filtering, Availability & Empty States (Phase 1 — DEMO Only)
- **Nền tảng tái sử dụng:** Three-Column POS Shell (`BP-04`) + bộ dữ liệu Photodata (`55` món, `10` danh mục, `55` ảnh JPEG `640×640`)

---

## 1. Tìm kiếm tiếng Việt & An toàn IME (`POSHeader` + `searchMenu.ts`)

- **Kích hoạt ô tìm kiếm duy nhất trên `POSHeader` ([POSHeader.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/POSHeader.tsx)):**
  - Dùng `<input type="text" role="searchbox">`, placeholder `"Tìm tên món..."`, `aria-label="Tìm tên món"`, có icon `Search` Lucide và viền `:focus-within`.
  - Cập nhật kết quả trực tiếp ngay khi gõ, không cần nút Search hay nhấn Enter.
  - Khi ô nhập có ký tự, hiển thị nút xóa nhanh `×` (`aria-label="Xóa từ khóa tìm kiếm"`), đồng thời hỗ trợ phím `Escape` (khi không ở trạng thái composition IME); khi xóa xong giữ nguyên focus trong ô tìm kiếm và giữ nguyên danh mục đang chọn.
- **Chuẩn hóa tiếng Việt thuần TypeScript ([searchMenu.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/searchMenu.ts)):**
  - `normalizeVietnameseForSearch(input)`: chuyển `[đĐ]` → `d`, tách dấu Unicode `NFD` và bỏ dấu thanh (`[\u0300-\u036f]`), hạ chữ thường, gộp khoảng trắng thừa và `trim()`. Không dựng `RegExp` từ chuỗi người dùng nhập.
  - `matchesMenuSearch(item, query)`: so khớp chuỗi con theo `item.name` đã chuẩn hóa (hỗ trợ có dấu, không dấu, viết hoa/thường, tên một phần, nhiều khoảng trắng — ví dụ `"Đen đá"` tìm được bằng `đen đá`, `den da`, `ĐEN ĐÁ`, `den`, `đá`, `da`).
- **An toàn IME Telex / VNI:**
  - Theo dõi `onCompositionStart` / `onCompositionEnd` bằng `isComposingRef`.
  - Trong khi trình gõ đang ghép dấu (`compositionStart`), `searchValue` giữ nguyên chuỗi hiển thị ở `<input>` nhưng **không** kích hoạt lọc sớm hoặc mất focus; sau `compositionEnd`, `committedQuery` cập nhật ngay theo giá trị hoàn chỉnh.

---

## 2. Kết hợp Lọc danh mục & Tìm kiếm (`POSShellPage.tsx`)

- Hàm `filterMenuItems(items, { categoryId, query })` chạy đồng bộ trên `55` món trong bộ nhớ và giữ nguyên thứ tự gốc từ `photodata/manifest.json`.
- Chọn danh mục ở `CategorySidebar` (gồm `Tất cả món — 55` và 10 nhóm từ Photodata) giữ nguyên từ khóa tìm kiếm hiện tại; xóa từ khóa sẽ khôi phục toàn bộ món thuộc đúng danh mục đang chọn; nút `Xóa bộ lọc` đặt lại cả từ khóa và danh mục về `Tất cả món`.
- Thanh công cụ lưới sản phẩm hiển thị số đếm ngắn gọn (`"X món phù hợp"` khi đang có từ khóa, `"X món"` khi không lọc từ khóa).

---

## 3. Trạng thái Hết hàng DEMO (`demoAvailability.ts` + `ProductCard.tsx`)

- Tuyệt đối không sửa `photodata/manifest.json` hoặc `menu.csv`. Trạng thái hết hàng được tách riêng tại [demoAvailability.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/demoAvailability.ts):
  - `coffee_03` (`Caffe bạc xỉu`)
  - `matcha_05` (`Coco matcha`)
  - `snack_09` (`Set thịt lợn gác bếp 200g`)
- Khi món có trạng thái `'sold_out_demo'`:
  - `ProductCard` gắn class `.is-sold-out`, `disabled`, `aria-disabled="true"`.
  - Hiển thị huy hiệu nổi bật `Ban` + nhãn **`"Hết hàng (demo)"`** (không chỉ dùng màu).
  - Giảm nhấn nhẹ hình ảnh nhưng giữ nguyên tên món, giá `VND` rõ ràng để nhân viên vẫn nhận diện được món, đồng thời khóa mọi thao tác chọn hoặc thêm vào đơn.

---

## 4. Trạng thái Rỗng & Lỗi (`ProductCatalog.tsx`)

- Tái sử dụng component `EmptyState` từ `BP-03` (`components/ui/EmptyState.tsx`) và `Alert`/`Skeleton`:
  - **Không tìm thấy kết quả từ tìm kiếm/bộ lọc:** tiêu đề `"Không tìm thấy món phù hợp"`, mô tả `"Thử từ khóa khác hoặc xóa bộ lọc để xem lại menu."`, nút chính **`Xóa bộ lọc`** đưa về `Tất cả món` (`55` món) mà không ảnh hưởng `OrderPanel`.
  - **Fixture danh mục rỗng (không có truy vấn):** tiêu đề `"Không có món trong nhóm này"`, mô tả `"Hãy chọn danh mục khác ở thanh bên trái để xem toàn bộ thực đơn."`, nút `Xem tất cả món`.
  - **Lỗi nguồn dữ liệu:** hiển thị `Alert` lỗi trung thực, không hiển thị menu cũ gây hiểu nhầm.
