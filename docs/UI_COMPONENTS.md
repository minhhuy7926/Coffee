# BrewPOS V1 — Thư viện UI Primitives & Hệ thống Typography (`UI_COMPONENTS.md`)

- **Phiên bản tài liệu:** `1.0 (BP-03)`
- **Ngày cập nhật:** `2026-11-30 (+07:00)`
- **Nguồn Design Tokens duy nhất:** [`design-system/tokens.json`](../design-system/tokens.json) · [`design-system/tokens.css`](../design-system/tokens.css) (`148` biến `--*` gốc được bảo toàn 100%)
- **Tài liệu chuẩn liên quan:** [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md) · [`UI_GUIDELINES.md`](../UI_GUIDELINES.md)

---

## 1. Hệ thống Font Self-Hosted (Offline-First)

| Họ font | Gói npm & Giấy phép | Weights tích hợp (`src/styles/fonts.ts`) | Mục đích sử dụng |
|---|---|---|---|
| **Be Vietnam Pro** | `@fontsource/be-vietnam-pro` `5.3.0` (**SIL OFL 1.1**) | `400`, `500`, `600`, `700` (`.woff2` Vietnamese/Latin bundled offline) | Font chính cho toàn bộ nhãn, tiêu đề, nút, input, cảnh báo tiếng Việt; fallback `'Segoe UI', system-ui, sans-serif` |
| **JetBrains Mono** | `@fontsource/jetbrains-mono` `5.3.0` (**SIL OFL 1.1**) | `400`, `500`, `600` (`.woff2` bundled offline) | Chỉ dùng cho mã đơn (`#BP-...`), SKU, mã giao dịch, phím tắt và định danh kỹ thuật |

- **Không phụ thuộc Google Fonts CDN** khi chạy offline tại quán.
- Các lớp Typography chuẩn định nghĩa tại [`apps/pos-desktop/src/styles/typography.css`](../apps/pos-desktop/src/styles/typography.css):
  - `.type-app-title`, `.type-page-title`, `.type-section-heading`, `.type-card-title`, `.type-body`, `.type-secondary`, `.type-form-label`, `.type-helper`, `.type-error`, `.type-amount`, `.type-amount-lg`, `.type-caption`, `.type-code`.

---

## 2. Danh mục UI Primitives (`apps/pos-desktop/src/components/ui/`)

Tất cả CSS trong `primitives.css` dùng **100% CSS Custom Properties** từ `design-system/tokens.css` (`0` mã màu hex hardcode, `0` `transition: all`, tối thiểu `44×44px` vùng chạm cho control chính).

| Component | File | Variants / Props chính | Trạng thái & A11y đã cài đặt |
|---|---|---|---|
| **`Button`** | `Button.tsx` | `variant`: `primary \| secondary \| outline \| ghost \| destructive`; `size`: `sm \| md \| lg`; `loading`, `loadingText`, `leadingIcon` | Default, Hover, `:focus-visible`, Active (`scale(0.99)`), Disabled, Loading (`aria-busy="true"`, spinner `Loader2`, chặn bấm trùng) |
| **`Input`** | `Input.tsx` | `label` (bắt buộc), `helperText`, `error`, `leadingIcon`, `onEnterSafe` | Gắn `<label htmlFor>` qua `useId()`, lỗi `role="alert"` + `aria-invalid`, không chặn `onPaste`, an toàn **IME tiếng Việt** (`onCompositionStart`/`End` + `isComposing` + `keyCode !== 229`) |
| **`Dialog`** | `Dialog.tsx` | `open`, `onClose`, `title`, `description`, `primaryAction`, `secondaryAction`, `dismissible`, `busy` | Focus phần tử đầu tiên khi mở, trap `Tab`/`Shift+Tab`, `Esc` đóng khi cho phép, trả focus về trigger khi đóng; `busy`/`!dismissible` chặn đóng ngoài ý muốn; `overscroll-behavior: contain` |
| **`Badge`** | `Badge.tsx` | `variant`: `default \| success \| warning \| error \| info \| neutral`; `icon` | Luôn có **icon Lucide SVG (`strokeWidth={1.75}`) + nhãn chữ** (không dùng màu làm tín hiệu duy nhất) |
| **`Card` & `Divider`** | `Card.tsx` | `title`, `description`, `headerAction` | Bề mặt `--card-bg`, viền `1px` `--card-border`, phân cấp phẳng chuẩn Linear |
| **`Alert`** | `Alert.tsx` | `variant`: `info \| success \| warning \| error`; `title`, `message`, `action` | `role="alert"` (error/warning) hoặc `role="status"` (info/success), đầy đủ icon + viền 4 cạnh |
| **`StatusIndicator`** | `StatusIndicator.tsx` | `status`: `online \| offline \| syncing \| error`; `label` | Chấm trạng thái + Icon Lucide + Nhãn chữ trung thực |
| **`Skeleton`** | `Skeleton.tsx` | `width`, `height` | Placeholder ổn định không giật layout, tắt animation khi `prefers-reduced-motion` |
| **`EmptyState`** | `EmptyState.tsx` | `icon`, `title`, `description`, `action` | Hướng dẫn hành động rõ ràng khi danh sách trống |
| **`MoneyDisplay`** | `MoneyDisplay.tsx` | `amountVnd` (safe integer), `size`: `sm \| md \| lg`, `alignRight` | Gọi [`formatVnd`](../apps/pos-desktop/src/utils/formatMoney.ts) (`Intl.NumberFormat('vi-VN')` + `\u00A0₫`), `tabular-nums`; **chỉ trình bày**, từ chối số thập phân (`RangeError`) |

---

## 3. Ví dụ Sử dụng Nhanh

```tsx
import { Button, Input, MoneyDisplay, Badge } from '../components/ui';

<Badge variant="warning">DEVELOPMENT / DEMO — Không có giao dịch thật</Badge>
<Input label="Tìm món" placeholder="Cà phê sữa…" onEnterSafe={(q) => console.log(q)} />
<MoneyDisplay amountVnd={65000} size="md" alignRight />
<Button variant="primary" loading={false}>Xác nhận mẫu</Button>
```

---

## 4. Ghi chú về Design Tokens (`BP-03`)
- Toàn bộ **148 biến CSS** trong `design-system/tokens.css` đáp ứng đủ mọi primitive ở `BP-03`; **không phát sinh thiếu token** và không cần chỉnh sửa `tokens.json` hay `tokens.css`.
- Khi bước sang `BP-04` (3-column POS shell), nếu cần bổ sung token chuyên biệt cho layout (vd: chiều cao topbar POS hoặc số cột lưới món), sẽ ghi thành đề xuất riêng trước khi áp dụng.
