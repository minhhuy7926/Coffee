# Prompt gửi người làm iOS trên Mac — Nút "Duyệt ca" trên iPhone + build app

> Copy toàn bộ phần dưới đường kẻ và gửi cho người (hoặc AI) đang làm trên Mac.
> **Không** gửi kèm mật khẩu, token, file `.sqlite`, `.env` hay file credentials. Người làm trên Mac tự đăng nhập bằng tài khoản Admin Cloud của chủ quán khi chủ quán ngồi cạnh, hoặc dùng tài khoản thử do chủ quán tự tạo.

---

## Bối cảnh

BrewPOS có 3 phần:
- Máy quầy Windows: Tauri + Rust + SQLite.
- Cloudflare Worker + D1.
- **BrewPOS Admin**: `apps/admin-web`, React + Vite. App iPhone chính là web này đóng gói bằng Capacitor (`vn.brewpos.admin`). Vì vậy **sửa giao diện iPhone tức là sửa `apps/admin-web/src`**; web và iPhone dùng chung code.

Phía Cloud **đã triển khai xong** (16/12/2026) API duyệt chênh lệch ca. Việc còn thiếu là nút "Duyệt" trong app Admin và bản build iPhone mới.

## Hợp đồng API (đã chạy trên Worker thật, không sửa phía server)

`POST /api/v1/admin/shifts/{shift_id}/review`
- Header: `Authorization: Bearer <token Admin đang đăng nhập>` và `Content-Type: application/json`. Dùng lại `adminFetch` + `adminHeaders()` có sẵn trong `src/api.ts`; không tự lưu token ở chỗ khác.
- Body:
  ```json
  { "decision": "APPROVED", "note": "tối đa 300 ký tự, có thể bỏ trống", "idempotency_key": "<8–128 ký tự A-Z a-z 0-9 _ ->" }
  ```
  Tạo `idempotency_key` bằng `crypto.randomUUID()` **một lần cho mỗi lần bấm Duyệt**. Khi bấm "Thử lại" sau lỗi mạng, **gửi lại đúng key cũ**.
- Body tối đa 4 KB.

| Mã | Trường hợp | App phải làm |
|---|---|---|
| 200 | Duyệt thành công. Trả `{shift_id, review_status:"APPROVED", review_note, reviewed_by, reviewed_at_epoch}`. Có thêm `already_reviewed: true` nếu ca đã duyệt từ trước | Tải lại danh sách ca, hiện "Đã duyệt" |
| 400 | `INVALID_DECISION`, `NOTE_TOO_LONG`, `INVALID_IDEMPOTENCY_KEY`… | Hiện `message` nếu có, giữ nguyên ô ghi chú |
| 401 | Phiên hết hạn | Đi theo luồng hết phiên có sẵn (`adminResponse`) |
| 403 | Không phải Admin | Báo "Chỉ Admin được duyệt ca" |
| 404 | `SHIFT_NOT_FOUND` | Báo ca chưa đồng bộ lên Cloud, gợi ý tải lại |
| 409 | `SHIFT_REVIEW_NOT_REQUIRED`: ca không có chênh lệch | Tải lại danh sách |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Tạo key mới rồi cho bấm lại |

`GET /api/v1/admin/shifts` (hàm `loadAdminShifts()` có sẵn) đã trả thêm cho mỗi ca:
- `review_status`: `"APPROVED"`, `"PENDING"` hoặc `null`.
- `review_note`, `reviewed_by`, `reviewed_at_epoch`.
- `needs_admin_review`: giờ **chỉ còn `true` khi ca có cờ và chưa được duyệt**.
- `review_pending_count`: đã trừ các ca đã duyệt.

## Việc cần làm

### A. Code trong `apps/admin-web/src` (dùng chung web + iPhone)

1. `api.ts`:
   - Thêm vào `AdminShiftSummary` các trường **tùy chọn**: `review_status?: 'APPROVED' | 'PENDING' | null`, `review_note?: string | null`, `reviewed_by?: string | null`, `reviewed_at_epoch?: number | null`.
   - Thêm hàm `approveAdminShift(shiftId: string, note: string, idempotencyKey: string)`. Hàm gọi route trên với `encodeURIComponent(shiftId)`, `credentials: 'omit'`, `cache: 'no-store'`, rồi trả body 200 đã parse. Khi lỗi, ném `Error` kèm mã (`error`) và `message` tiếng Việt.
2. `ShiftsAndStaffPanel.tsx`:
   - Ở khung "Chi tiết ca", ngay cạnh nhãn "Cần Admin duyệt", thêm nút **"Duyệt"** dùng icon Lucide `CheckCircle2` (không dùng emoji). Vùng chạm tối thiểu 44×44 px.
   - Bấm "Duyệt" mở hộp xác nhận (trên điện thoại dùng bottom sheet như các thao tác khác). Hộp ghi rõ mã ca, chênh lệch dạng `−20.000 ₫` / `+20.000 ₫` và lý do nhân viên đã ghi. Có ô ghi chú tùy chọn (≤300 ký tự, hiện bộ đếm) và hai nút "Xác nhận duyệt" / "Hủy".
   - Trong lúc gửi: khóa nút và hiện trạng thái đang xử lý, không cho bấm hai lần. Lỗi thì báo bằng thông báo lỗi có sẵn của app, giữ nguyên ghi chú, có nút "Thử lại" dùng lại key cũ.
   - Thành công: gọi lại `loadAdminShifts()`. Cột Trạng thái hiện **"Đã duyệt"** khi `review_status === 'APPROVED'`. Chi tiết ca hiện "Đã duyệt bởi {reviewed_by} lúc {giờ VN}" và ghi chú duyệt. Định dạng giờ theo `Asia/Ho_Chi_Minh`.
   - Không sửa, không tính lại bất kỳ số tiền nào của ca. Quyết định duyệt là cuối cùng: không có nút "bỏ duyệt".
3. Giao diện theo `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md` và chỉ dùng biến trong `design-system/tokens.css` (phương án B "Đen trắng đồng thau"). Không hardcode màu hex. Không dùng `transition: all`.
4. Test (Vitest, mock `fetch`). File `CostsAndShifts.test.tsx` đã có, thêm vào đó các trường hợp sau:
   - Có nút Duyệt khi `needs_admin_review` là true; không có khi ca đã duyệt.
   - Body gửi đi đúng (`decision`, `note`, `idempotency_key`); bấm hai lần chỉ gửi một request.
   - 200 → hiện "Đã duyệt".
   - 403, 404, 409 → hiện lỗi đúng; ô ghi chú vẫn giữ nguyên.
   - Thử lại sau lỗi mạng gửi lại cùng key.
   - **Không sửa, không nới lỏng test cũ.**

### B. Build và chạy trên iPhone (chỉ làm được trên Mac)

```bash
cd apps/admin-web
npm ci
npm run typecheck && npx vitest run      # phải xanh hết
npm run ios:sync                         # = npm run build && npx cap sync ios
npm run ios:open                         # mở Xcode
```
- Trong Xcode chọn Team ký app của chủ quán và chọn iPhone thật. Bấm Run.
- Đăng nhập bằng tài khoản Admin Cloud: chủ quán tự gõ, **không gửi mật khẩu qua chat**.

### C. Kiểm tra trên iPhone thật

1. Menu ☰ → **Ca & nhân viên**: thấy số ca "cần duyệt" khớp với máy quầy.
2. Mở một ca có cờ → bấm **Duyệt** → nhập ghi chú → xác nhận → ca chuyển "Đã duyệt"; số ca cần duyệt giảm 1.
3. Kéo làm mới / mở lại app: ca vẫn "Đã duyệt".
4. Bật chế độ máy bay → bấm Duyệt một ca khác → phải báo lỗi mạng, **không** hiện đã duyệt. Tắt chế độ máy bay → Thử lại → thành công một lần.
5. **Thực đơn** → bấm làm mới ↻ → thấy đúng 10 nhóm món, 56 món (ví dụ "Đen đá 30.000 ₫").
6. Kiểm tra tai thỏ / Dynamic Island: nút không bị che, thanh điều hướng dưới không đè nội dung.

### D. Gửi lại cho chủ quán

- Ảnh chụp màn hình iPhone: danh sách ca (trước và sau khi duyệt), hộp xác nhận duyệt, màn Thực đơn, màn Tổng quan. Dùng ảnh này cho báo cáo.
- Kết quả `npx vitest run` (số test đạt / tổng).
- **Danh sách file đã sửa** trong `apps/admin-web/src`. Thư mục dự án không dùng git, nên chủ quán cần danh sách này để chép đúng file về máy Windows mà không ghi đè việc khác.
- Ghi rõ mục nào **chưa** kiểm tra được và lý do. Không báo "xong" cho mục chưa chạy thật.

## Không được làm

- Không sửa `apps/cloud-api`, không chạy `wrangler deploy` hay `wrangler d1 …`.
- Không sửa máy quầy (`apps/pos-desktop`).
- Không đưa token, mật khẩu hay dữ liệu khách vào log, ảnh chụp hoặc tin nhắn. Ảnh có số điện thoại khách phải che bớt.
- Không bật lại các mục chủ quán đã bỏ: quản lý bàn, chế độ tại quán / mang đi.
