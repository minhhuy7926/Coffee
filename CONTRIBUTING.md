# Quy trình đóng góp cho BrewPOS

Áp dụng cho mọi người và mọi tác nhân AI (Claude, Codex, Antigravity, Copilot) làm việc trên repo này, ở cả máy Windows và máy Mac.

Trước khi sửa giao diện, đọc thêm [AGENTS.md](AGENTS.md). Cách cài và chạy: [docs/HUONG_DAN_CAI_DAT_VA_CHAY.md](docs/HUONG_DAN_CAI_DAT_VA_CHAY.md).

## Tóm tắt nhanh

1. Lấy `main` mới nhất, tạo nhánh theo [Conventional Branch](#1-đặt-tên-nhánh).
2. Mỗi commit một thay đổi, viết theo [Conventional Commits](#2-viết-commit).
3. Chạy [các bước kiểm tra](#3-kiểm-tra-trước-khi-đẩy) trước khi đẩy.
4. Mở pull request vào `main`, điền đủ [mẫu PR](.github/pull_request_template.md).
5. Chỉ gộp khi CI xanh **và** chủ dự án đồng ý.

## 1. Đặt tên nhánh

Theo [Conventional Branch](https://conventionalbranch.org): `<loại>/<mô-tả>`.

| Loại | Dùng cho | Ví dụ |
| --- | --- | --- |
| `feature/` (hoặc `feat/`) | Tính năng mới | `feature/admin-shift-filter` |
| `fix/` (hoặc `bugfix/`) | Sửa lỗi | `fix/change-rounding` |
| `hotfix/` | Sửa gấp khi đang bán thật | `hotfix/sync-retry-loop` |
| `release/` | Chuẩn bị phát hành | `release/v0.2.0` |
| `chore/` | Tài liệu, cấu hình, dọn dẹp, cập nhật thư viện | `chore/update-install-guide` |
| `claude/`, `codex/`, `ai/` | Nhánh do tác nhân AI tạo | `claude/loyalty-admin-list` |

Quy tắc:

- Chỉ chữ thường, số, `-` và `.`. Không dấu tiếng Việt, không khoảng trắng, không `_`.
- Mô tả 2–5 từ tiếng Anh, nối bằng `-`.
- Không đặt tên theo máy (`mac/…`, `windows/…`). Máy nào làm cũng dùng loại nhánh như bảng trên.
- Không commit thẳng vào `main`.

## 2. Viết commit

Theo [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<loại>(<phạm vi>): <tóm tắt>

<thân: thay đổi gì và vì sao>

<chân: Closes #12, Co-Authored-By: ...>
```

**Loại:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.

**Phạm vi** (không bắt buộc):

| Phạm vi | Phần |
| --- | --- |
| `pos-desktop` | Giao diện máy quầy (`apps/pos-desktop/src`) |
| `tauri` | Rust và SQLite của máy quầy (`apps/pos-desktop/src-tauri`) |
| `admin-web` | Web Admin (`apps/admin-web/src`) |
| `ios` | Dự án Xcode và Capacitor (`apps/admin-web/ios`) |
| `cloud-api` | Worker và D1 (`apps/cloud-api`) |
| `design-system` | Token và tài liệu thiết kế |
| `ci` | `.github/workflows` |

Quy tắc:

- Tóm tắt bằng tiếng Anh, thể mệnh lệnh (`add`, không phải `added`), tối đa 72 ký tự, không có dấu chấm cuối.
- Thay đổi phá vỡ tương thích: thêm `!` trước dấu `:` và chân `BREAKING CHANGE: ...`.
- Mỗi commit chỉ một thay đổi có nghĩa. Tách sửa lỗi và đổi định dạng ra hai commit.
- Commit do AI viết có chân `Co-Authored-By:` ghi tên tác nhân.
- Không dùng `--no-verify`, không `--amend` commit đã đẩy, không `push --force` lên `main`.

Ví dụ:

```text
fix(tauri): keep shift variance note when closing offline

The note was dropped when the sync queue retried a closed shift.
Store it with the shift row so the retry sends the same payload.

Closes #12
```

**Không bao giờ commit:** `*.sqlite`, thư mục sao lưu, `cloudflare-free-credentials.txt`, `apps/cloud-api/wrangler.free.jsonc`, `.env`, `.dev.vars`, token, mật khẩu hay dữ liệu khách thật.

## 3. Kiểm tra trước khi đẩy

CI ([windows-ci.yml](.github/workflows/windows-ci.yml)) chạy các bước sau với mọi PR vào `main`. Chạy trước trên máy:

```powershell
cd apps/pos-desktop
npm run lint
npm run typecheck
npm run test
npm run build
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

Đổi Web Admin hoặc app iPhone: chạy thêm `npm --prefix apps/admin-web run typecheck` và `npm --prefix apps/admin-web run test`.

Đổi Cloud: chạy thêm `npm --prefix apps/cloud-api run test`.

Không được xóa test hoặc nới kết quả mong đợi để CI xanh.

## 4. Pull request

- Tiêu đề viết như một commit: `feat(admin-web): ...`. Có thể viết tiếng Việt.
- Điền đủ các mục trong [mẫu PR](.github/pull_request_template.md), nhất là **Cách đã kiểm tra** và **Rủi ro và cần chủ quán duyệt**.
- Đổi giao diện: đính kèm ảnh chụp ở các độ phân giải ghi trong [AGENTS.md](AGENTS.md), chỉ dùng dữ liệu mẫu.
- Nhánh bị cũ so với `main`:
  - nhánh chỉ mình dùng: `git fetch origin` rồi `git rebase origin/main`, sau đó `git push --force-with-lease`;
  - nhánh có người khác cùng làm: `git merge origin/main`, không rebase.

## 5. Gộp vào `main`

- Chỉ gộp khi CI xanh và **chủ dự án đồng ý**. Tác nhân AI không tự gộp.
- Gộp bằng **Create a merge commit** để giữ nguyên lịch sử từng máy.
- PR chạm vào nghiệp vụ bán hàng, công thức tiền, SQLite, migration D1, đồng bộ, sao lưu hoặc phân quyền cần chủ dự án duyệt nội dung, theo [AGENTS.md](AGENTS.md) và [docs/AUTO_ACCEPTANCE_POLICY.md](docs/AUTO_ACCEPTANCE_POLICY.md).
- Deploy lên Cloudflare thật là một bước riêng, cũng cần chủ dự án duyệt.

## 6. Skill dành cho tác nhân AI

Các skill trong `.agents/skills/` mô tả từng bước của quy trình trên:

| Skill | Dùng khi |
| --- | --- |
| [git-commit](.agents/skills/git-commit/SKILL.md) | Tạo commit |
| [conventional-branch](.agents/skills/conventional-branch/SKILL.md) | Đặt tên và tạo nhánh |
| [make-repo-contribution](.agents/skills/make-repo-contribution/SKILL.md) | Đi từ nhánh, commit đến PR |
| [rebase-current-branch](.agents/skills/rebase-current-branch/SKILL.md) | Cập nhật nhánh theo `main` |

Các skill này chép từ [github/awesome-copilot](https://github.com/github/awesome-copilot) (MIT). Nguồn và mã SHA-256 ghi trong `SOURCE.md` của từng thư mục. Khi skill khác với tài liệu này, làm theo tài liệu này.
