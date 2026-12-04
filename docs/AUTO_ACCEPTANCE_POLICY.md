# BrewPOS — Chính sách Tự động Nghiệm thu Kỹ thuật Có Kiểm soát (`AUTO_ACCEPTANCE_POLICY`)

- **Policy Version:** `1.0.0`
- **Effective Date:** `2026-11-30`
- **Approval Authority:** `OWNER_DELEGATED_POLICY` (Ủy quyền giới hạn của chủ dự án từ `BP-09` trở đi)
- **Phạm vi:** Thay thế việc chờ lệnh `DUYET BP-NN` thủ công đối với các bước nằm trong **Allowlist** khi và chỉ khi toàn bộ tiêu chí kiểm chứng tự động đều đạt `PASS` với bằng chứng thực tế.

> **Ranh giới tuyệt đối:** Chính sách này **KHÔNG** cấp quyền:
> - Tự ý bắt đầu `BP-(NN+1)` khi chưa có lệnh `BAT DAU BP-(NN+1)` hoặc chưa kết thúc cổng hiện tại.
> - Bỏ qua bất kỳ test bắt buộc nào, sửa/làm yếu expected results của bộ `100 Test Cases`, hay tự tạo ngoại lệ mới để lách cổng nghiệm thu.
> - Chấp thuận nhận tiền thật hoặc triển khai production (`BP-32`).

---

## 1. Phân loại Quyền Nghiệm thu (`Allowlist` vs `OWNER_APPROVAL_REQUIRED`)

### A. Danh sách được phép Tự động Nghiệm thu (`AUTO_ACCEPTANCE_ALLOWED`)
Chỉ các bước sau mới đủ điều kiện chuyển sang `APPROVED (AUTO)` khi đạt 100% điều kiện tại Mục 3:
- **`BP-09`** — Persisted Product Catalog & Safe Initial Seed
- **`BP-16`** — Cloudflare Workers + D1 Development Skeleton *(chỉ dev skeleton, tuyệt đối không deploy production)*
- **`BP-19`** — Menu / Config Pull with Revisions
- **`BP-21`** — Admin Web Login & Responsive Shell *(sau khi đã kiểm chứng auth ở `BP-17`)*
- **`BP-22`** — Menu Administration UI & Persistence
- **`BP-23`** — Revenue Dashboard from Ledger
- **`BP-24`** — Order History & Detail
- **`BP-26`** — Reports & CSV/PDF Exports
- **`BP-29`** — Optional R2 Backup & Health Center *(chỉ phần trạng thái/tùy chọn không chặn POS; thao tác restore thật vẫn do `BP-28`)*

*(Mọi bước bổ sung vào Allowlist phải được chủ dự án phê duyệt trước bằng văn bản sau khi rà soát rủi ro theo `docs/ROADMAP.md`.)*

### B. Danh sách BẮT BUỘC Chủ dự án Nghiệm thu (`OWNER_APPROVAL_REQUIRED`)
Các bước rủi ro cao dưới đây **luôn dừng ở `AWAITING_OWNER_ACCEPTANCE`** và chờ lệnh `DUYET BP-NN` trực tiếp của chủ dự án:
- **`BP-10`** — Draft & Open Orders (lưu và khôi phục đơn hàng)
- **`BP-11`** — Atomic Cash Payment & Immutable Event Ledger
- **`BP-12`** — Cash Shift Opening & Reconciliation
- **`BP-13`** — Offline Staff Access & RBAC Authorization
- **`BP-14`** — Windows Receipt Printing Adapter
- **`BP-15`** — Local Financial Fault-Injection Tests
- **`BP-17`** — Admin / Device Authentication API
- **`BP-18`** — Idempotent Push Sync & ACK Handling
- **`BP-20`** — Cloud Failure & 1,000-Event Reconciliation
- **`BP-25`** — Cancel / Refund Authorization & Compensating Ledger
- **`BP-27`** — Local SQLite Backup Scheduler
- **`BP-28`** — Guided Restore & Anti-Overwrite Checks
- **`BP-30`** — Security, Quality & Financial Audit
- **`BP-31`** — Windows Installer & Update Safety
- **`BP-32`** — Controlled Single-Store Pilot & Production Signoff

---

## 2. Pipeline Kiểm thử & Xác minh Tự động 12 Bước

Trước khi đánh giá nghiệm thu bất kỳ BP nào trong Allowlist, Agent bắt buộc thực thi đủ 12 bước và thu chứng cứ thật (exit code, stdout/stderr, DB queries, ảnh chụp / log runtime):

1. Chạy toàn bộ Test Cases chính thức (`TC-BPNN-*`) trong `docs/testcases/PHASE_N.md`.
2. Chạy unit tests liên quan.
3. Chạy integration tests liên quan.
4. Chạy regression tests cho các phân hệ có thể bị ảnh hưởng.
5. Chạy frontend `npm run lint` và `npm run typecheck`.
6. Build frontend (`npm run build`).
7. Kiểm tra Rust/Cargo (`cargo fmt --check`, `cargo check`, `cargo clippy -- -D warnings`, `cargo test`) nếu bước có mã Rust.
8. Kiểm tra toàn vẹn SQLite (`PRAGMA integrity_check`, `PRAGMA foreign_key_check`, WAL/FULL/FK) nếu bước có DB.
9. Kiểm tra danh sách tệp thay đổi để bảo đảm không đụng mã nguồn ngoài phạm vi BP hiện tại.
10. Kiểm tra SHA-256 của các tài sản bảo vệ (`DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `design-system/tokens.*`, `.impeccable/config.json`, `photodata/manifest.json`, `AGENTS.md`).
11. Xác minh từng bằng chứng thực sự được tạo ra từ lệnh vừa chạy (không suy diễn từ browser mock sang native Tauri, không coi Mac PASS là Windows PASS).
12. Tổng hợp kết quả vào `docs/test-results/BP-NN.md` và `docs/acceptance/BP-NN.md`.

---

## 3. Điều kiện Auto Approval (`APPROVED (AUTO)`)

Chỉ được ghi `BP-NN = APPROVED` (với `approval_mode: AUTO`) khi đồng thời thỏa **tất cả 9 điều kiện**:

1. Tất cả Test Cases bắt buộc của `BP-NN` đều đạt `PASS`.
2. Không có bất kỳ lỗi `P0` nào.
3. Không có kiểm chứng bắt buộc (kể cả `WINDOWS_CI` / `WINDOWS_REAL` khi test yêu cầu môi trường Windows) bị `BLOCKED` hoặc `UNVERIFIED` mà **chưa có ngoại lệ được chủ dự án phê duyệt trước**. *(Agent tuyệt đối không tự tạo ngoại lệ mới để hợp thức hóa `UNVERIFIED`.)*
4. Không có regression nghiêm trọng ở các luồng đã duyệt trước đó.
5. Không phát hiện nguy cơ mất dữ liệu, ghi đè dữ liệu người dùng hoặc sai lệch số nguyên VND.
6. Không sửa trái phép các tệp bảo vệ, không tự mở rộng phạm vi ngoài `BP-NN`.
7. Không thay đổi nghiệp vụ tài chính ngoài phạm vi đã chốt.
8. Có đầy đủ bằng chứng thực thi thực tế được lưu trong `docs/evidence/BP-NN/`.
9. `BP-NN` nằm trong danh sách `AUTO_ACCEPTANCE_ALLOWED` ở Mục 1.A.

### Quy tắc Metadata khi `APPROVED (AUTO)`
Hồ sơ `docs/acceptance/BP-NN.md` và `docs/PROGRESS.md` phải ghi rõ:
- `status: APPROVED (AUTO)`
- `approval_mode: AUTO`
- `approval_authority: OWNER_DELEGATED_POLICY`
- `policy_version: 1.0.0`
- `test_results`, `evidence_paths`, `source_revision` (Git HEAD/hash hoặc ghi `UNCOMMITTED_WORKSPACE` nếu chưa commit)
- `approved_at`, `remaining_limitations`

### Quy tắc khi KHÔNG đạt đủ điều kiện Auto Approval
- Có bất kỳ `FAIL` ở test `P0` → đặt **`BLOCKED`**, ghi rõ lỗi và dừng.
- Thiếu bằng chứng thực thi, có hạng mục `UNVERIFIED` chưa có ngoại lệ được chủ dự án duyệt trước, hoặc cần quyết định nghiệp vụ/ngoại lệ của chủ dự án → giữ nguyên **`AWAITING_OWNER_ACCEPTANCE`**, **tuyệt đối không chuyển sang `APPROVED`**.
