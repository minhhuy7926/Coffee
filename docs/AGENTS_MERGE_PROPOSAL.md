# Đề xuất Hợp nhất `AGENTS_MERGE_ADDENDUM.md` vào `AGENTS.md` (`BP-00`)

> **TRẠNG THÁI TÀI LIỆU:** **CHỈ LÀ ĐỀ XUẤT (PROPOSAL ONLY) — CHƯA ÁP DỤNG VÀO `AGENTS.md`.**  
> Theo đúng phạm vi `BP-00`, tệp [`AGENTS.md`](../AGENTS.md) gốc, các tệp Design Tokens (`design-system/tokens.*`), `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md` và cấu hình Skills **chưa bị chỉnh sửa**.

## 1. Xác minh Nguyên trạng Trước Hợp nhất

| Tệp | Kích thước | SHA-256 baseline | Trạng thái |
|---|---:|---|---|
| `AGENTS.md` | 6,175 bytes | `6d85e60991b069efc0b983ce4c429537253a61a722d18bff5b144836e88a51c3` | Bảo toàn nguyên vẹn |
| `docs/antigravity/AGENTS_MERGE_ADDENDUM.md` | 3,417 bytes | `e4658e06ad627ddfaf2c19f2d06ffc24769f10df7cb51d5f886c6ce1257a2f64` | Bảo toàn nguyên vẹn |

---

## 2. Đối chiếu Quy tắc Trùng lặp (Overlapping Rules)

Hai tài liệu có cùng mục tiêu bảo vệ tính toàn vẹn hệ thống và chia sẻ các quy tắc sau:

| Chủ đề | Trong `AGENTS.md` gốc | Trong `AGENTS_MERGE_ADDENDUM.md` | Nhận xét |
|---|---|---|---|
| **Bảo vệ tài liệu UI gốc** | Mục 1: Bắt buộc đọc `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `tokens.json`, `tokens.css`; không hardcode | Mục "Four local skills, step-gated": Đọc các tệp trên cho bước UI; giữ nguyên tokens/palette/font | Khớp hoàn toàn |
| **An toàn 4 Skills** | Mục 2: Không tự cài/chạy script; Python 3 khi chưa có không tự cài; `telemetry: false`; không bật hook/tải `.exe` Impeccable | Mục "Four local skills, step-gated": Reference-only cho cả 4 skill; không chạy launcher/exe/hooks | Khớp hướng dẫn an toàn, nhưng khác nhẹ về chi tiết ngữ cảnh Windows/macOS (xem Mục 4) |
| **Ranh giới nghiệp vụ & hạ tầng** | Mục 3: Cấm tự sửa nghiệp vụ bán hàng, công thức doanh thu/thuế/giảm giá, SQLite, Cloudflare sync/backup, RBAC | Mục "Financial and cloud invariants": Chi tiết hóa thêm VND integer, atomic COMMIT, immutable ledger, idempotency D1, backup restore rehearsal, RBAC phía Rust | Addendum mở rộng cụ thể hơn, không mâu thuẫn với bản gốc |
| **Hiển thị trung thực & Screenshot** | Mục 3 & 5: Phản ánh trung thực offline/sync/thanh toán; chụp màn hình `1280×720`, `1366×768`, `1920×1080`, `2560×1440` + mobile Admin (`390×844` / `375×812`); nêu rõ nếu chưa có runtime UI | Mục "Four local skills": Nếu UI chưa chạy được phải ghi `UNVERIFIED`, không ghi `PASS`; không giả lập online/thanh toán | Khớp và làm chặt tiêu chuẩn `UNVERIFIED` |

---

## 3. Quy tắc Mới từ `AGENTS_MERGE_ADDENDUM.md` Cần Bổ sung

Nếu chủ dự án đồng ý hợp nhất, các quy tắc sau là **phần bổ sung thuần (net-new)** chưa có trong `AGENTS.md` gốc:

1. **Điều phối Skill theo từng bước (`SKILL_ROUTING_MATRIX.md`):** Chỉ dùng skill phù hợp với bước `BP-NN` thay vì chạy cả 4 skill cho mọi bước (đặc biệt các bước thuần tài chính/DB/Cloud như `BP-08`, `BP-15..18`, `BP-27`).
2. **Quy trình đọc tài liệu bắt buộc theo bước `BP-NN`:** Đọc `docs/prompts/steps/BP-NN.md`, `docs/ROADMAP.md`, `docs/testcases/PHASE_N.md`, `docs/TEST_STRATEGY.md`, và `docs/TEST_EXECUTION_TEMPLATE.md` trước khi thực thi.
3. **Báo cáo bằng chứng sử dụng Skill theo bước:** Mọi báo cáo nghiệm thu phải liệt kê skill nào `USED` / `REFERENCED` / `SKIPPED` / `BLOCKED`, đường dẫn thực tế đã xác minh và lý do/tác động cụ thể.
4. **Cơ chế khóa cổng `BAT DAU BP-NN` / `DUYET BP-NN`:** Không tự chuyển bước kế tiếp; `DUYET BP-NN` chỉ đổi trạng thái bước hiện tại và dừng; cấm ghi đè file có sẵn, reset tiến độ, cài dependency hoặc deploy Cloudflare khi chưa được cấp quyền.
5. **Thứ bậc Nguồn Chân lý (Source-of-Truth Hierarchy):**
   1. Lệnh hiện tại của chủ sở hữu & phạm vi `BP-NN` được cấp quyền.
   2. `AGENTS.md` gốc + tài liệu thiết kế đã duyệt (`DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `design-system/tokens.*`).
   3. `docs/ROADMAP.md`, bộ 100 test cases & các bất biến tài chính/bảo mật.
   4. Hướng dẫn trong `.agents/skills/*` chỉ có giá trị tham khảo khi tương thích với 3 tầng trên.
6. **Bất biến Tài chính, Cloud & Cổng Go-live `BP-32`:**
   - Snapshot giá & tùy chọn sản phẩm trong đơn đã xác nhận.
   - Không có bản ghi tiền đã thanh toán dạng sửa trực tiếp (immutable ledger); hủy/hoàn tiền phải qua sự kiện bù trừ (compensating event) có audit trail.
   - Idempotency tại D1 bằng khóa sự kiện duy nhất + kiểm tra xung đột `payload_hash`.
   - Khôi phục backup phải qua kiểm tra toàn vẹn & diễn tập restore; không ghi đè sự kiện mới chưa đồng bộ từ POS.
   - Không mô tả sản phẩm sẵn sàng dùng tiền thật cho tới khi chủ dự án ký duyệt `BP-32`.

---

## 4. Các Xung đột / Điểm Lệch Phát hiện (Chờ Chủ dự án Quyết định)

| # | Điểm xung đột / lệch ngữ cảnh | Nguồn A | Nguồn B | Đề xuất dung hòa (khuyến nghị) |
|---|---|---|---|---|
| **1** | **Tần suất áp dụng 4 Skills cho UI:** Nên dùng đủ 4 skills cho mọi thay đổi UI hay lọc theo từng bước `BP-NN`? | `AGENTS.md` Mục 5 & `UI_GUIDELINES.md` Mục 5 yêu cầu rà soát theo quy trình 4 skills | `AGENTS_MERGE_ADDENDUM.md` yêu cầu chọn skill theo `docs/SKILL_ROUTING_MATRIX.md`, không gọi tự động cả 4 | **Dung hòa:** Dùng `SKILL_ROUTING_MATRIX.md` để xác định skill *chính/phụ* cho từng `BP-NN` (tránh gọi UI skill cho bước thuần backend như `BP-08`, `BP-16`), còn tại các bước dựng/nghiệm thu UI chính (`BP-03..07`, `BP-21..26`, `BP-30`, `BP-32`) áp dụng đủ chuỗi 4 skills. |
| **2** | **Điều kiện thực thi Python 3 cho `ui-ux-pro-max`:** Tài liệu nói máy chưa có Python 3, nhưng thực tế máy macOS hiện có `/opt/homebrew/bin/python3` (`3.15.2`). | `AGENTS.md` Mục 2 & `AGENTS_MERGE_ADDENDUM.md` giả định Windows chỉ có stub Python | Môi trường kiểm toán thực tế trên macOS có Python 3 thật (`3.15.2`) | **Dung hòa:** Đổi câu chữ từ giả định cố định sang quy tắc kép: *"Chỉ chạy `search.py` khi cả hai điều kiện cùng thỏa mãn: (1) đã xác minh runtime Python 3 thật trên máy đang chạy, và (2) được chủ sở hữu cho phép thực thi. Khi thiếu một trong hai điều kiện, giữ chế độ đọc tài liệu/CSV."* |
| **3** | **Quy chuẩn mặc định trong Skill ngoài xung đột với BrewPOS:** Skill gợi ý Phosphor/Heroicons, palette mới hoặc Title Case tiếng Anh. | `ui-ux-pro-max/SKILL.md` (Phosphor/Heroicons), `frontend-design/SKILL.md` (tự tạo palette/font), `web-design-guidelines/references/command.md` L145 (Title Case) | `DESIGN_SYSTEM.md` & `UI_GUIDELINES.md` bắt buộc **Lucide SVG**, bảng màu/font BrewPOS cố định, và tiếng Việt tự nhiên (sentence case) | **Dung hòa:** Ghi rõ trong `AGENTS.md` áp dụng Thứ bậc Nguồn Chân lý: quy chuẩn `DESIGN_SYSTEM.md` / `UI_GUIDELINES.md` / `tokens.*` luôn thắng mặc định của skill. |
| **4** | **Phạm vi cấm chạy binary của Impeccable:** Bản gốc chỉ nêu `impeccable-windows-x64.exe`, trong khi trên macOS còn có shell launcher `.agents/skills/impeccable/scripts/impeccable`. | `AGENTS.md` Mục 2 nêu cụ thể `impeccable-windows-x64.exe` | Thực tế đa nền tảng (macOS + Windows) có cả `scripts/impeccable` và `scripts/impeccable.cmd` | **Dung hòa:** Mở rộng lệnh cấm thành: *"Không chạy `scripts/impeccable`, `scripts/impeccable.cmd`, bất kỳ binary tải về cho Windows/macOS hay bật `.agents/hooks.json`; giữ `telemetry: false`."* |

---

## 5. Văn bản Đề xuất Bổ sung vào Cuối `AGENTS.md` (Chưa áp dụng)

Nếu bạn đồng ý với 4 điểm dung hòa ở Mục 4, đoạn văn bản dưới đây có thể được nối thêm vào cuối `AGENTS.md` (giữ nguyên toàn bộ Mục 1–5 hiện có của `AGENTS.md`):

```markdown
---

## 6. Quy trình Theo Bước (V3), Thứ bậc Nguồn Chân lý & Bất biến Tài chính/Cloud

### 6.1. Điều phối theo bước & Cổng nghiệm thu
- Tra cứu `docs/SKILL_ROUTING_MATRIX.md` để chọn đúng skill (Primary/Supporting) cho từng bước `BP-NN`; không áp dụng UI skill cho bước thuần backend/DB/Cloud (`BP-08`, `BP-15..18`, `BP-27`).
- Trước mỗi bước được cấp quyền, đọc `docs/prompts/steps/BP-NN.md`, `docs/ROADMAP.md`, `docs/testcases/PHASE_N.md`, `docs/TEST_STRATEGY.md` và `docs/TEST_EXECUTION_TEMPLATE.md`.
- Mỗi báo cáo nghiệm thu (`docs/acceptance/BP-NN.md`) phải nêu rõ từng skill `USED` / `REFERENCED` / `SKIPPED` / `BLOCKED`, đường dẫn `SKILL.md` thực tế và ảnh hưởng/lý do.
- Nếu môi trường chưa thể chạy UI thật (hoặc thiếu phần cứng Windows/máy in), bắt buộc ghi `UNVERIFIED`, tuyệt đối không ghi `PASS`.
- Chỉ lệnh `BAT DAU BP-NN` mới cấp quyền thực hiện bước `BP-NN`; `DUYET BP-NN` chỉ phê duyệt bước hiện tại và dừng. Không tự động chuyển bước, không ghi đè tài sản có sẵn, không reset `docs/PROGRESS.md`, không cài dependency hoặc deploy Cloudflare khi chưa có sự đồng ý rõ ràng.

### 6.2. An toàn Skill đa nền tảng (macOS & Windows)
- **UI/UX Pro Max:** Chỉ dùng ở chế độ đọc `SKILL.md` và `data/*.csv` trừ khi vừa xác minh được Python 3 thật trên máy đang chạy vừa được chủ dự án cho phép chạy script.
- **Impeccable:** Chỉ dùng chế độ đọc `SKILL.md`, `reference/*.md` và `craft-floor.md`; cấm chạy `scripts/impeccable`, `scripts/impeccable.cmd`, mọi binary tải về (Windows/macOS), và giữ `.impeccable/config.json` `"telemetry": false`, không bật `.agents/hooks.json`.
- **Web Design Guidelines & Frontend Design:** Chỉ tham chiếu bản cục bộ đã kiểm duyệt; không tự fetch tài liệu từ mạng.

### 6.3. Thứ bậc Nguồn Chân lý (Source-of-Truth Hierarchy)
1. Lệnh hiện tại của chủ sở hữu và phạm vi `BP-NN` được cấp quyền.
2. `AGENTS.md` gốc + các tài sản thiết kế đã duyệt (`DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `design-system/tokens.*`).
3. `docs/ROADMAP.md`, danh mục 100 test cases và các bất biến tài chính/bảo mật.
4. Hướng dẫn trong `.agents/skills/*` chỉ mang tính tham khảo khi tương thích với 3 tầng trên (ví dụ: BrewPOS giữ Lucide SVG, bảng màu/font cố định và văn phong tiếng Việt thay cho mặc định Phosphor/Title Case của skill).

Nếu phát sinh mâu thuẫn giữa hai quy tắc đồng cấp, phải ghi nhận và hỏi quyết định của chủ sở hữu thay vì tự ý nới lỏng bảo vệ tài chính hoặc dữ liệu.

### 6.4. Bất biến Tài chính, Đồng bộ Cloud & Bảo mật (Mở rộng)
- Mọi giá trị tiền tệ là **số nguyên VND**; đơn hàng đã xác nhận phải giữ nguyên snapshot giá và tùy chọn tại thời điểm bán.
- Chỉ xác nhận thanh toán tiền mặt sau khi SQLite `COMMIT` thành công bền vững; lưu đơn hàng, thanh toán, ledger event tiền tệ và `sync_outbox` trong cùng một transaction nguyên tử.
- Không sửa/xóa bản ghi ledger đã thanh toán; mọi điều chỉnh/hủy/hoàn tiền phải phát sinh sự kiện bù trừ (compensating event) độc lập có phân quyền và audit trail.
- Tại Cloudflare D1, bắt buộc idempotency bằng `event_id` duy nhất và kiểm tra xung đột `payload_hash`; retry mạng có thể lặp nhưng hiệu ứng tiền chỉ ghi nhận một lần.
- Luôn giữ an toàn sự kiện chưa đồng bộ tại POS, cảnh báo dashboard Cloud bị trễ (stale), và không ngụ ý mã QR ngân hàng đang hiển thị là bằng chứng đã nhận tiền.
- Backup phải kiểm chứng tính toàn vẹn và diễn tập khôi phục thành công trên môi trường tách biệt; không khôi phục dữ liệu Cloud cũ đè lên sự kiện local mới chưa đồng bộ.
- Phân quyền Staff/Admin phải được kiểm tra ở tầng backend/Rust, không chỉ ẩn nút trên UI.
- Tuyệt đối không tuyên bố sản phẩm sẵn sàng vận hành tiền thật trước khi chủ dự án ký duyệt `BP-32`.
```

---

## 6. Hành động Chờ Chủ dự án Phê duyệt

- [ ] Đồng ý hay chỉnh sửa 4 điểm dung hòa tại Mục 4?
- [ ] Cho phép áp dụng Mục 5 vào `AGENTS.md` (có thể thực hiện trong một tác vụ được cấp quyền riêng hoặc trước khi sang `BP-02`)?
