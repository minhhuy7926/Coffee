# BrewPOS Agent Instructions (`AGENTS.md`)

Tài liệu này là quy chuẩn bắt buộc cho mọi tác nhân AI (Agent) và lập trình viên khi thiết kế, xây dựng, chỉnh sửa hoặc kiểm tra giao diện cho dự án **BrewPOS**.

---

## 1. Tài liệu Bắt buộc Đọc Trước Khi Chỉnh sửa UI

Trước khi tạo hoặc sửa bất kỳ tệp giao diện nào, phải đọc và tuân thủ tuyệt đối:
1. [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) — Hệ thống màu, typography tiếng Việt, VND, icon, spacing, radius, shadow, 7+ trạng thái component.
2. [`UI_GUIDELINES.md`](UI_GUIDELINES.md) — Quy chuẩn bố cục Windows desktop-first, chuột/bàn phím/cảm ứng, an toàn nghiệp vụ, quy trình kiểm tra 4 skills và đa độ phân giải.
3. [`design-system/tokens.json`](design-system/tokens.json) và [`design-system/tokens.css`](design-system/tokens.css) — Nguồn Design Tokens tập trung. Không hardcode màu hex hay kích thước ngoài tokens.

---

## 2. Bộ Agent Skills Đã Tích hợp & Quy trình Sử dụng

Dự án tích hợp 8 skills tại `.agents/skills/`: 4 skill giao diện (mục 2.1) và 4 skill quy trình Git (mục 2.2). Không tự ý cài thêm hoặc thực thi script ngoài danh sách đã kiểm duyệt khi chưa có sự đồng ý của người dùng.

### 2.1. Skill giao diện

1. **UI/UX Pro Max** (`.agents/skills/ui-ux-pro-max/SKILL.md`):
   - Dùng ở bước xác định và mở rộng Design System.
   - Dữ liệu thiết kế nằm tại `.agents/skills/ui-ux-pro-max/data/` (CSV/JSON offline).
   - *Lưu ý môi trường:* Script `.agents/skills/ui-ux-pro-max/scripts/search.py` yêu cầu **Python 3** (hiện tại nếu máy chưa cài Python 3, không tự ý cài đặt phần mềm hệ thống; hãy hỏi người dùng hoặc tra cứu trực tiếp bảng dữ liệu CSV trong `data/`).
2. **Frontend Design** (`.agents/skills/frontend-design/SKILL.md`):
   - Dùng khi triển khai component/màn hình mới để lập kế hoạch kiến trúc thị giác, giữ sự tiết chế và tránh UI mẫu rập khuôn.
3. **Impeccable** (`.agents/skills/impeccable/SKILL.md`):
   - Dùng để đánh giá (`critique`, `audit`), gia cố edge case (`harden`), tối ưu responsive (`adapt`) và hoàn thiện (`polish`) theo chế độ **Operate** (`reference/operate.md` + `reference/craft-floor.md`).
   - *Lưu ý bảo mật & vận hành:* Telemetry đã được tắt mặc định tại `.impeccable/config.json` (`"telemetry": false`). Không tự ý bật hook tự động chạy file thực thi ngoài khi chỉnh sửa file, và không tự ý tải binary `impeccable-windows-x64.exe` nếu chưa được người dùng cho phép; nếu launcher chưa khả dụng, sử dụng trực tiếp chế độ fallback bằng cách đọc `reference/*.md` và `reference/craft-floor.md` theo đúng hướng dẫn trong `SKILL.md`.
4. **Web Design Guidelines** (`.agents/skills/web-design-guidelines/SKILL.md`):
   - Dùng ở bước kiểm tra chất lượng cuối đối chiếu toàn bộ rule trong `.agents/skills/web-design-guidelines/references/command.md` (offline snapshot đã kiểm SHA-256) và xuất báo cáo `file:line`.

### 2.2. Skill quy trình Git

Chép nguyên văn từ [github/awesome-copilot](https://github.com/github/awesome-copilot) (MIT), chỉ gồm tệp hướng dẫn, không có script. Nguồn, commit gốc và SHA-256 ghi trong `SOURCE.md` của từng thư mục. Quy trình chung của repo: [`CONTRIBUTING.md`](CONTRIBUTING.md). Khi skill khác `CONTRIBUTING.md`, làm theo `CONTRIBUTING.md`.

5. **Git Commit** (`.agents/skills/git-commit/SKILL.md`): tạo commit theo Conventional Commits, mỗi commit một thay đổi.
6. **Conventional Branch** (`.agents/skills/conventional-branch/SKILL.md`): đặt tên nhánh `feature/`, `fix/`, `chore/`, `claude/`…
7. **Make Repo Contribution** (`.agents/skills/make-repo-contribution/SKILL.md`): đi từ nhánh, commit đến PR; mô tả PR theo [`.github/pull_request_template.md`](.github/pull_request_template.md).
8. **Rebase Current Branch** (`.agents/skills/rebase-current-branch/SKILL.md`): cập nhật nhánh theo `origin/main`; dừng và hỏi khi có xung đột không rõ cách giải.

Ràng buộc khi dùng 5–8:
- Chỉ commit, push hoặc mở PR khi người dùng yêu cầu. Không commit thẳng vào `main`.
- **Không tự gộp PR vào `main`.** Chỉ gộp khi CI xanh và chủ dự án bảo gộp.
- Không `--no-verify`, không `--amend` commit đã đẩy, không `push --force` lên `main`, không `reset --hard`.
- Không commit SQLite, tệp credentials, `wrangler.free.jsonc`, `.env`, token hay dữ liệu khách thật.

---

## 3. Nguyên tắc An toàn Cứng (Hard Safety Invariants)

Khi thực hiện tác vụ phát triển hoặc chỉnh sửa giao diện BrewPOS:
- **KHÔNG ĐƯỢC TỰ Ý THAY ĐỔI:**
  - Nghiệp vụ bán hàng (tạo đơn, giữ đơn, tách/gộp, hủy món, chốt ca, in hóa đơn).
  - Công thức tính doanh thu, thuế, giảm giá, phụ thu, tiền thối lại.
  - Cấu trúc cơ sở dữ liệu **SQLite**, truy vấn SQL, migration hoặc transaction.
  - Cơ chế đồng bộ **Cloudflare**, hàng đợi sync, giải quyết xung đột hoặc lịch **backup/restore**.
  - Cơ chế **phân quyền (RBAC)** và kiểm soát truy cập theo vai trò.
- **HIỂN THỊ TRUNG THỰC TRẠNG THÁI:**
  - Giao diện phải phản ánh chính xác trạng thái **offline**, số mục chờ **đồng bộ dữ liệu** / tiến độ / lỗi đồng bộ Cloudflare, và **kết quả thanh toán** thực tế từ backend/SQLite. Không tạo trạng thái thành công giả lập.

---

## 4. Quy chuẩn Bắt buộc cho Mọi Component & Màn hình

- **Định hướng:** Desktop-first tối ưu Windows (Square POS × Linear × Stripe Dashboard); Modern Minimal, Professional, Premium; ưu tiên hiệu quả thao tác hơn trang trí.
- **Tương tác:** Hỗ trợ đầy đủ chuột, bàn phím (`:focus-visible`, phím tắt, an toàn IME tiếng Việt) và cảm ứng (vùng chạm `>= 44×44px`, `touch-action: manipulation`).
- **Ngôn ngữ & Tiền tệ:** Giao diện tiếng Việt tự nhiên, line-height `>= 1.4` cho nhãn có dấu; định dạng VND chuẩn `vi-VN` (`45.000 ₫`) kèm `tabular-nums`.
- **Trạng thái đầy đủ:** Mọi component tương tác và màn hình dữ liệu phải có đủ `hover`, `focus`, `active`, `disabled`, `loading`, `empty`, và `error`.
- **Hạn chế hình thức thừa:** Hạn chế gradient, glassmorphism, bo góc quá lớn và animation trang trí; không dùng `transition: all`.
- **Icon:** Dùng SVG Lucide thống nhất; **cấm dùng emoji thay cho icon chức năng**.

---

## 5. Tiêu chuẩn Nghiệm thu UI (Definition of Done)

Một thay đổi UI chỉ được coi là hoàn tất sau khi:
1. Tuân thủ `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md` và dùng token từ `design-system/tokens.*`.
2. Đã rà soát theo `impeccable` (`craft-floor.md`, `operate.md`) và `web-design-guidelines` (`references/command.md`).
3. Không vi phạm ranh giới an toàn nghiệp vụ/SQLite/Cloudflare/RBAC.
4. Đã **chụp ảnh màn hình giao diện thực tế** để kiểm tra trực quan ở các độ phân giải **`1280×720`**, **`1366×768`**, **`1920×1080`**, **`2560×1440`**, và kiểm tra **responsive trên điện thoại** (`390×844` / `375×812`) đối với trang quản trị. *(Nếu dự án chưa có runtime UI để chạy, phải nêu rõ trong báo cáo và chạy kiểm tra ngay khi ứng dụng khởi chạy được.)*

---

## 6. Cơ chế Nghiệm thu Tự động Có Kiểm soát (Auto Acceptance)

Thực hiện theo chính sách [`docs/AUTO_ACCEPTANCE_POLICY.md`](docs/AUTO_ACCEPTANCE_POLICY.md) (`policy_version: 1.0.0`):
- **Ủy quyền giới hạn:** Chỉ các bước nằm trong danh sách `AUTO_ACCEPTANCE_ALLOWED` (hiện gồm `BP-09` và các bước không rủi ro cao được liệt kê trong chính sách) mới được phép tự chuyển sang `APPROVED (AUTO)` với đầy đủ metadata (`approval_mode: AUTO`, `approval_authority: OWNER_DELEGATED_POLICY`, bằng chứng thực thi, `source_revision`, `approved_at`).
- **Cổng bắt buộc Chủ dự án:** Mọi bước rủi ro cao (`BP-10..15`, `BP-17..18`, `BP-20`, `BP-25`, `BP-27..28`, `BP-30..32`) bắt buộc dừng ở `AWAITING_OWNER_ACCEPTANCE` và chờ lệnh `DUYET BP-NN`.
- **Điều kiện cứng:** Không bỏ qua test bắt buộc, không sửa/làm yếu expected results của bộ 100 Test Cases, không tự tạo ngoại lệ mới cho trạng thái `BLOCKED`/`UNVERIFIED` khi chưa được chủ dự án phê duyệt, không tự coi Mac `PASS` là Windows `PASS`, và **không tự bắt đầu bước `BP-(NN+1)` tiếp theo**.
