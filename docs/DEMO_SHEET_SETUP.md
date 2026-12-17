# BrewPOS — Kết nối Google Sheet thử nghiệm (`demochitieu`)

> [!IMPORTANT]
> **Ranh giới đích dữ liệu bắt buộc:**
> - Đích tích hợp **duy nhất** trong giai đoạn này là bản sao thử nghiệm **`demochitieu`**:
>   - Spreadsheet ID: `12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8`
>   - URL: `https://docs.google.com/spreadsheets/d/12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8/edit`
> - Bản gốc `quanLyChiTieu` **tuyệt đối không** bị ứng dụng đọc, ghi, sửa, chia sẻ hay tự động chuyển sang. Mã nguồn `apps/cloud-api/src/sheetsImporter.ts` khóa cứng `DEMO_SPREADSHEET_ID` và trả lỗi `403 FORBIDDEN_SPREADSHEET_TARGET` nếu cấu hình bất kỳ ID nào khác.
> - **Không chứa bí mật thật** trong tài liệu, repository, frontend hay localStorage.

---

## 1. Quy tắc đọc & tính toán đã khóa theo quyết định Chủ quán

| Tab trong `demochitieu` | Phạm vi đọc (Header dòng 4, dữ liệu từ dòng 5) | Quy tắc nghiệp vụ |
| :--- | :--- | :--- |
| `Sổ mua hàng (Nguyên liệu)` | `A5:F5000` (bỏ qua cột tổng sẵn `G/H`) | Ghi nhận **dòng tiền mua nguyên liệu**; tự nối ngày cho ô ngày để trống trong cùng tab; chuẩn hóa ngày theo múi giờ `Asia/Ho_Chi_Minh`. **Chưa tính là giá vốn tiêu thụ (COGS)** khi chưa có tồn kho & BOM. |
| `Mua đồ dùng` | `A5:F5000` (bỏ qua cột tổng sẵn `G/H`) | Tách thành **Đồ dùng tiêu hao** (`CONSUMABLE`: ly, nắp, ống hút, túi, giấy...) tính vào chi phí kỳ và **Đồ dùng / thiết bị bền nhiều kỳ** (`ASSET_MULTI_PERIOD`: máy xay, tủ, bàn ghế, cân...) **tách riêng, không trừ thẳng** vào lợi nhuận tạm tính kỳ. |
| `Bảng tính lương` | `A5:M500` | Chỉ lấy **cột `J` (`Thực nhận`)** làm chi phí lương kỳ; **không cộng trùng** các cột `F`, `H`, `K`, `L`. Chỉ Quản trị viên (`ADMIN`) được phép truy cập (Nhân viên `STAFF` nhận `403`). |
| `Lương theo ngày` | `A5:E5000` | Chỉ dùng để **đối chiếu chênh lệch** theo từng nhân viên so với `Bảng tính lương`; **tuyệt đối không cộng thêm** vào chi phí. |
| `Hóa đơn nguyên liệu PDF`, `Hóa đơn đồ dùng PDF` | **Bỏ qua cố ý** | Chỉ phục vụ trình bày in ấn, không dùng làm nguồn tính toán. |

**Công thức Lợi nhuận tạm tính (thử nghiệm):**

$$\text{Lợi nhuận tạm tính} = \text{Doanh thu thuần (Ledger)} - \text{Mua nguyên liệu} - \text{Đồ dùng tiêu hao} - \text{Lương thực nhận (cột J)} - \text{Chi phí vận hành khác}$$

- Dữ liệu chi phí được lưu ở bảng ảnh chụp riêng (`sheet_cost_items`, `sheet_salary_rows`, `sheet_sync_runs`) và **tuyệt đối không trộn vào `financial_ledger_entries`**.
- Nếu Google Sheets API lỗi/timeout, ảnh chụp cũ vẫn được giữ nguyên và giao diện hiển thị rõ cảnh báo **"Dữ liệu chi phí đã cũ"**.

---

## 2. Kết nối Google Service Account

1. Mở [Google Cloud Console](https://console.cloud.google.com/) và chọn/tạo một project riêng cho BrewPOS.
2. Vào **APIs & Services → Library**, tìm và bật **Google Sheets API**.
3. Vào **IAM & Admin → Service Accounts → Create Service Account**:
   - Đặt tên ví dụ: `brewpos-sheet-writer`.
   - Không cần gán quyền chỉnh sửa project (không cấp Owner/Editor).
4. Mở Service Account vừa tạo → tab **Keys → Add Key → Create new key → JSON** để tải tệp khóa JSON về máy an toàn.
   - **Tuyệt đối không commit tệp JSON này vào Git**, không gửi lên chat công khai và không nhúng vào `apps/admin-web` hay `apps/pos-desktop`.
5. Mở Google Sheet **`demochitieu`** (`12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8`) → bấm **Chia sẻ (Share)**:
   - Dán `client_email` của Service Account.
   - Chọn quyền **Người chỉnh sửa (Editor)** cho riêng bản sao thử nghiệm này để ứng dụng ghi nhanh khoản mua. Giữ quyền truy cập chung ở mức **Hạn chế**.
   - **Không chia sẻ bản gốc `quanLyChiTieu`** cho Service Account này.

---

## 3. Nạp bí mật vào Cloudflare Worker Secrets (`apps/cloud-api`)

Chạy lệnh sau tại thư mục `apps/cloud-api` (lưu ý chỉ thao tác trên môi trường được chủ dự án cho phép; **không deploy production khi chưa được duyệt**):

```powershell
cd D:\Projects\quanLyCofffee\apps\cloud-api

# Áp dụng migration cộng thêm cho bảng ảnh chụp chi phí & ca (giữ nguyên schema_version = 9)
npx wrangler d1 migrations apply BREWPOS_DB --local

# Nạp email Service Account (lấy từ trường client_email trong file JSON)
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_EMAIL

# Nạp private key (lấy nguyên chuỗi private_key gồm -----BEGIN PRIVATE KEY-----...-----END PRIVATE KEY-----)
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
```

Khi chưa nạp hai biến bí mật này, ứng dụng sẽ fail-closed an toàn và hiển thị trung thực trạng thái **"Chưa kết nối Google Sheets"** trên trang Admin (`Chi phí & lợi nhuận`).

---

## 4. Quy trình đồng bộ & kiểm tra

1. Đăng nhập Web Admin bằng Bearer Token Quản trị viên.
2. Mở mục **Chi phí & lợi nhuận** → bấm **"Đồng bộ chi phí"**.
3. Kiểm tra:
   - Đồng bộ chi phí chỉ đọc dữ liệu từ bản sao thử nghiệm; thao tác **Ghi nhanh khoản mua** trên ứng dụng mới ghi thêm vào Sheet.
   - Tab **Lỗi dòng & lịch sử** báo rõ số dòng hợp lệ và từng dòng lỗi ngày/số tiền (nếu có) trên Sheet để chủ quán chỉnh sửa nguồn mà không làm hỏng toàn bộ bảng.
   - Tab **Bảng lương kỳ** hiển thị cột `Thực nhận (J)` và đối chiếu với `Lương theo ngày`.
4. Kiểm tra bảo mật: tài khoản `STAFF` gọi `/api/v1/admin/costs/summary`, `/api/v1/admin/costs/sync`, `/api/v1/admin/ingredients`, `/api/v1/admin/shifts` phải luôn nhận `403 FORBIDDEN`.
