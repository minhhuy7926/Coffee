# BrewPOS — Quy trình & chuẩn kiểm thử nghiệm thu (V2)

**Mục tiêu:** định nghĩa test case có thể lặp lại, minh chứng kiểm thử và ranh giới nghiệm thu cho 33 bước BP-00..BP-32.

## Phân loại

- **P0 / Blocking:** sai có thể dẫn tới lỗi tiền, lỗi dữ liệu, lỗi quyền hoặc không đủ khả năng chạy phần thiết yếu; bắt buộc có kết quả PASS để đóng cổng giai đoạn liên quan. Nếu thiếu thiết bị hoặc quyền, ghi `UNVERIFIED/BLOCKED` và không tuyên bố đã kiểm tra thành công.
- **P1 / Quan trọng:** khả dụng và chất lượng; cần PASS hoặc ghi rõ ngoại lệ được chủ dự án chấp thuận bằng văn bản; không được ngầm xem là PASS.
- **AUTO:** unit/integration/E2E tự động thực sự chạy. **MANUAL:** thao tác trên Windows/thiết bị thật. **HYBRID:** kết hợp code assertion và kiểm tra thủ công. **REVIEW:** đối chiếu tài liệu, lệnh kiểm kê hoặc code review.

## Vòng đời test

`NOT_RUN → PASS | FAIL | BLOCKED | UNVERIFIED`. Sau khi sửa lỗi phải chạy lại ca bị ảnh hưởng và regression. Các test trong tài liệu là **kế hoạch**, hoàn toàn chưa có test nào được thực hiện.

- Chỉ chạy các test thuộc bước BP-NN **đang được chủ dự án cấp quyền**; được tham chiếu/đọc các test của bước sau nhưng không triển khai bước sau.
- Test cần dữ liệu tạo sẵn dùng DB/tài khoản test riêng, không đụng dữ liệu khách/production. Kiểm tra lỗi ổ đĩa, crash, xóa DB chỉ trong môi trường disposable có backup.
- Mỗi test phải có: ID, mô tả, tiền điều kiện, thao tác, kết quả kỳ vọng, bằng chứng, kết quả thực tế, môi trường và người thực hiện.
- Không ghi PASS nếu chỉ đọc mã, chưa chạy lệnh; không đổi UNVERIFIED thành PASS chỉ vì agent viết test.
- Kết thúc mỗi bước: xuất báo cáo theo `docs/ACCEPTANCE_TEMPLATE.md`, có bảng đủ ID test case và bằng chứng, status `AWAITING_OWNER_ACCEPTANCE`.
- Lệnh `DUYET BP-NN` **chỉ duyệt bước đó**, không mở bước tiếp theo. `BAT DAU BP-NN+1` mới cấp quyền thực hiện bước kế.
- Bất kỳ `FAIL` P0 nào chặn nghiệm thu bước. Phần P0 không thể kiểm chứng vì thiếu hardware/account cần được ghi là BLOCKED/UNVERIFIED và chuyển điều kiện thực chứng sang cổng tích hợp trước go-live; không được diễn giải là an toàn.

## Chứng cứ tối thiểu

- **AUTO:** câu lệnh, kết quả stdout/stderr, exit code, test fixture/seed, thời điểm, git revision.
- **MANUAL:** môi trường (Windows version, DPI, máy in), thao tác, ảnh hoặc video kèm thời gian, kết quả kiểm tra của chủ quán.
- **DB/Financial:** query kết quả count/sum, event IDs đã ẩn thông tin nhạy cảm, thông tin transaction/outbox, before/after.
- **Backup/restore:** checksum, integrity_check, vị trí bản sao, phép đối soát và báo cáo chạy restore trên môi trường tách biệt.

## Thứ tự độ ưu tiên

1. Không mất/sai/nhân đôi tiền: P0.
2. Không vượt quyền admin/đưa secrets ra ngoài: P0.
3. Không mất đơn khi offline và hỏng kết nối: P0.
4. Không tuyên bố backup an toàn khi chưa test restore: P0.
5. Khả dụng UI, tương thích độ phân giải và chất lượng báo cáo: P1 trừ các luồng thanh toán và khả năng thao tác thiết yếu là P0.

## Cổng nghiệm thu giai đoạn

| Giai đoạn | BP | Điều kiện quyết định | File test cases |
|---|---|---|---|
| 0: Chuẩn bị & xác minh môi trường | BP-00–BP-02 | Báo cáo môi trường có bằng chứng; yêu cầu nghiệp vụ rõ; ứng dụng mẫu chạy trên Windows và test nền tảng thực thi được. | [PHASE_0.md](testcases/PHASE_0.md) |
| 1: Giao diện POS bằng dữ liệu DEMO | BP-03–BP-07 | Toàn bộ kịch bản UI phải thể hiện DEMO, phép tính tiền nguyên VND đúng và không phát sinh giao dịch tài chính thật. | [PHASE_1.md](testcases/PHASE_1.md) |
| 2: POS tài chính chạy offline | BP-08–BP-15 | Các test P0 về SQLite, thanh toán, ledger, outbox, chốt ca và giả lập lỗi phải PASS trên môi trường phù hợp. | [PHASE_2.md](testcases/PHASE_2.md) |
| 3: Cloudflare & đồng bộ | BP-16–BP-20 | Sync không trùng tiền, hoạt động khi Cloud lỗi, backlog khôi phục, 1.000 sự kiện đối soát đúng; không deploy production khi chưa duyệt. | [PHASE_3.md](testcases/PHASE_3.md) |
| 4: Admin quản lý | BP-21–BP-26 | Báo cáo tính từ ledger, phân quyền Admin/Staff đúng, dữ liệu chưa đồng bộ có cảnh báo, báo cáo xuất ra khớp. | [PHASE_4.md](testcases/PHASE_4.md) |
| 5: Backup & khôi phục | BP-27–BP-29 | Có bản sao lưu hợp lệ và khôi phục thử thành công không ghi đè sự kiện mới; R2 tùy chọn không chặn POS. | [PHASE_5.md](testcases/PHASE_5.md) |
| 6: An toàn, đóng gói & chạy thử | BP-30–BP-32 | Bảo mật không còn lỗi nghiêm trọng, máy Windows cài đặt/nâng cấp đúng, người sở hữu nghiệm thu end-to-end trước khi bán tiền thật. | [PHASE_6.md](testcases/PHASE_6.md) |

## Tập mẫu tài chính dùng lại

- **Giỏ hàng:** 2 × (30.000đ cà phê + 5.000đ topping) = **70.000đ**; nhận 100.000đ → tiền thừa **30.000đ**.
- **Chốt ca:** tiền đầu ca 200.000 + CASH SALE 90.000 - CASH OUT 30.000 - CASH REFUND 10.000 + CASH IN 20.000 = **270.000đ**; đếm thực tế 260.000đ → chênh lệch **-10.000đ**.
- **Không đếm chuyển khoản vào két tiền mặt:** chuyển khoản 80.000đ không làm thay đổi expected cash.
- **Đồng bộ:** 1.000 sự kiện với ID duy nhất; kiểm tra `COUNT(DISTINCT event_id)` và tổng ledger local–cloud theo cùng bộ seed; không chỉ so sánh số HTTP 200.

Mọi tiền tệ ở các kịch bản là số nguyên VND. Đây là **dữ liệu kiểm thử**, tuyệt đối không coi là doanh thu thật.


## V3: skill-aware QA (no changes to existing 100 TC IDs)

- User-installed UI/UX skills inform implementation and review; they do NOT certify functional, financial, backup or security correctness.
- For each UI-affecting step check the approved token sources and applicable visual/accessibility checks in `docs/UI_BASELINE_INTEGRATION.md`; attach actual evidence only.
- Missing Python 3 means UI/UX Pro Max CLI tests are `BLOCKED` or `NOT_APPLICABLE`, not fabricated PASS. Reading its docs is allowed.
- Impeccable command-line engine and automation hooks remain disabled; static reference review does not count as automated scan.
- Tests defined in the V2 TC catalog stay unchanged; extra skill/UI checks are recorded separately in the acceptance report.

## V4: Auto Acceptance có kiểm soát (`docs/AUTO_ACCEPTANCE_POLICY.md`)

- Từ `BP-09` trở đi, các bước nằm trong Allowlist tại [AUTO_ACCEPTANCE_POLICY.md](AUTO_ACCEPTANCE_POLICY.md) có thể được chuyển sang `APPROVED (AUTO)` nếu thỏa 100% điều kiện kiểm chứng tự động (không có `P0 FAIL`, không có `UNVERIFIED` thiếu ngoại lệ được chủ dự án duyệt). Mọi bước rủi ro cao vẫn bắt buộc dừng chờ `DUYET BP-NN` và không bước nào được tự động khởi chạy bước kế tiếp.
