import { formatShiftTypeLabel, type CashShiftDto, type ShiftSummaryDto } from '../../data/shifts';
import { formatVnd } from '../../utils/formatMoney';

/** Data for the A4 cash-shift handover report ("Biên bản bàn giao & kiểm đếm tiền mặt"). */
export interface ShiftReportData {
  readonly storeName: string;
  readonly storeAddress?: string;
  readonly storePhone?: string;
  readonly summary: ShiftSummaryDto;
  /** Present once the shift has been closed; otherwise the report is a draft. */
  readonly closedShift?: CashShiftDto | null;
  readonly countedCashVnd: number;
  readonly denominations: readonly { readonly value: number; readonly count: number }[];
  readonly handoverRecipient: string;
  readonly handoverByBook: boolean;
  readonly note: string;
  readonly printedAt?: Date;
}

const esc = (raw: string | null | undefined): string =>
  (raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return typeof value === 'string' ? value : '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

function signedVnd(amount: number): string {
  if (amount > 0) return `+${formatVnd(amount)}`;
  return formatVnd(amount);
}

function varianceLabel(amount: number): string {
  if (amount === 0) return 'Khớp sổ';
  return amount > 0 ? 'Thừa so với sổ' : 'Thiếu so với sổ';
}

/** Builds a self-contained A4 HTML document; rendered to PDF by the POS backend. */
export function buildShiftReportHtml(data: ShiftReportData): string {
  const { summary, closedShift } = data;
  const shift = closedShift ?? summary.shift;
  const isFinal = Boolean(closedShift);
  const expected = closedShift?.expected_cash_vnd ?? summary.expected_cash_vnd;
  const counted = closedShift?.counted_cash_vnd ?? data.countedCashVnd;
  const variance = closedShift?.variance_vnd ?? counted - expected;
  const netRevenue = summary.cash_sales_vnd + summary.confirmed_qr_vnd - summary.cash_refunds_vnd;
  const shiftCode = shift.shift_code || shift.shift_id.slice(0, 8);
  const shiftType = formatShiftTypeLabel(shift.shift_type ?? 'KHAC');
  const onDuty =
    shift.closed_by_name_snapshot ||
    shift.current_staff_name_snapshot ||
    shift.opened_by_name_snapshot ||
    'Quản trị viên';
  const denomRows = data.denominations
    .map(
      (d) => `<tr><td>${esc(new Intl.NumberFormat('vi-VN').format(d.value))} ₫</td>` +
        `<td class="num">${d.count}</td><td class="num">${esc(formatVnd(d.value * d.count))}</td></tr>`,
    )
    .join('');
  const denomTotal = data.denominations.reduce((sum, d) => sum + d.value * d.count, 0);
  const contact = [data.storeAddress, data.storePhone ? `ĐT: ${data.storePhone}` : '']
    .filter((s) => s && s.trim())
    .map(esc)
    .join(' · ');

  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>Biên bản ca ${esc(shiftCode)}</title>
<style>
@page { size: A4; margin: 9mm 12mm 9mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; font-size: 9pt; line-height: 1.3; color: #1a1a1a; }
.head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5pt solid #1a1a1a; padding-bottom: 5pt; }
.store { font-size: 12pt; font-weight: 700; }
.contact { color: #555; font-size: 8.5pt; margin-top: 1pt; }
.meta { text-align: right; font-size: 8.5pt; color: #555; }
.meta strong { color: #1a1a1a; font-size: 9.5pt; }
h1 { text-align: center; font-size: 13pt; letter-spacing: .3pt; margin: 7pt 0 2pt; text-transform: uppercase; }
.subtitle { text-align: center; color: #555; font-size: 8.5pt; margin: 0 0 2pt; }
.draft { text-align: center; margin: 4pt auto 0; padding: 2.5pt 8pt; border: 1pt dashed #b45309; color: #92400e; width: fit-content; font-size: 8.5pt; font-weight: 600; }
h2 { font-size: 9pt; text-transform: uppercase; margin: 7pt 0 3pt; letter-spacing: .2pt; }
table { width: 100%; border-collapse: collapse; }
th, td { border: .75pt solid #bdbdbd; padding: 2pt 5pt; text-align: left; vertical-align: top; }
th { background: #f2f2f2; font-weight: 600; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.info td:first-child { width: 34%; color: #444; }
.total td { font-weight: 700; background: #fafafa; }
.cols { display: flex; gap: 10pt; align-items: flex-start; }
.cols > div { flex: 1; }
.result td { font-size: 9.5pt; }
.variance td { font-weight: 700; }
.note { border: .75pt solid #bdbdbd; padding: 3.5pt 6pt; min-height: 18pt; white-space: pre-wrap; font-size: 9pt; }
.sign { display: flex; justify-content: space-between; margin-top: 10pt; text-align: center; page-break-inside: avoid; break-inside: avoid; }
.sign > div { width: 32%; }
.sign strong { display: block; }
.sign em { display: block; color: #666; font-size: 8.5pt; font-style: italic; }
.sign .name { margin-top: 34pt; font-weight: 600; }
.foot { margin-top: 8pt; border-top: .75pt solid #d0d0d0; padding-top: 4pt; color: #777; font-size: 8pt; display: flex; justify-content: space-between; page-break-before: avoid; break-before: avoid; }
</style></head>
<body>
  <div class="head">
    <div>
      <div class="store">${esc(data.storeName)}</div>
      ${contact ? `<div class="contact">${contact}</div>` : ''}
    </div>
    <div class="meta">Số biên bản<br><strong>${esc(shiftCode)}</strong></div>
  </div>

  <h1>Biên bản bàn giao &amp; kiểm đếm tiền mặt</h1>
  <p class="subtitle">${esc(shiftType)} · ${esc(formatDateTime(shift.opened_at))} – ${esc(
    isFinal ? formatDateTime(shift.closed_at) : 'đang mở',
  )}</p>
  ${isFinal ? '' : '<div class="draft">BẢN NHÁP — CA CHƯA CHỐT, SỐ LIỆU CÓ THỂ THAY ĐỔI</div>'}

  <h2>I. Thông tin ca</h2>
  <table class="info">
    <tr><td>Mã ca</td><td>${esc(shiftCode)} · ${esc(shiftType)}</td></tr>
    <tr><td>Mở ca lúc</td><td>${esc(formatDateTime(shift.opened_at))} · ${esc(shift.opened_by_name_snapshot || 'Quản trị viên')}</td></tr>
    <tr><td>Chốt ca lúc</td><td>${esc(isFinal ? formatDateTime(shift.closed_at) : 'Chưa chốt')}</td></tr>
    <tr><td>Người giao ca</td><td>${esc(onDuty)}</td></tr>
    <tr><td>Người nhận bàn giao</td><td>${esc(data.handoverRecipient || '—')}${
      data.handoverRecipient ? ` (${data.handoverByBook ? 'nhận theo sổ' : 'nhận theo thực tế trong két'})` : ''
    }</td></tr>
  </table>

  <h2>II. Đối soát doanh thu</h2>
  <table>
    <tr><th>Khoản mục</th><th class="num">Số tiền</th></tr>
    <tr><td>Tiền đầu ca</td><td class="num">${esc(formatVnd(shift.opening_float_vnd))}</td></tr>
    <tr><td>Doanh thu tiền mặt</td><td class="num">${esc(formatVnd(summary.cash_sales_vnd))}</td></tr>
    <tr><td>Thu khác vào két</td><td class="num">${esc(formatVnd(summary.cash_in_vnd))}</td></tr>
    <tr><td>Chi ra từ két</td><td class="num">${esc(formatVnd(summary.cash_out_vnd))}</td></tr>
    <tr><td>Hoàn tiền mặt cho khách</td><td class="num">${esc(formatVnd(summary.cash_refunds_vnd))}</td></tr>
    <tr class="total"><td>Tiền mặt phải có trong két (theo sổ)</td><td class="num">${esc(formatVnd(expected))}</td></tr>
    <tr><td>Chuyển khoản QR đã xác nhận (không nằm trong két)</td><td class="num">${esc(formatVnd(summary.confirmed_qr_vnd))}</td></tr>
    <tr class="total"><td>Doanh thu thuần của ca</td><td class="num">${esc(formatVnd(netRevenue))}</td></tr>
  </table>

  <div class="cols">
  <div>
  <h2>III. Kiểm đếm theo mệnh giá</h2>
  <table>
    <tr><th>Mệnh giá</th><th class="num">Số tờ</th><th class="num">Thành tiền</th></tr>
    ${denomRows || '<tr><td colspan="3">Chưa có số liệu kiểm đếm theo tờ.</td></tr>'}
    <tr class="total"><td colspan="2">Tổng kiểm đếm</td><td class="num">${esc(formatVnd(denomTotal))}</td></tr>
  </table>
  </div>
  <div>
  <h2>IV. Kết quả đối chiếu</h2>
  <table class="result">
    <tr><td>Tiền mặt theo sổ</td><td class="num">${esc(formatVnd(expected))}</td></tr>
    <tr><td>Tiền mặt thực đếm</td><td class="num">${esc(formatVnd(counted))}</td></tr>
    <tr class="variance"><td>Chênh lệch<br><small>${esc(varianceLabel(variance))}</small></td><td class="num">${esc(signedVnd(variance))}</td></tr>
  </table>
  </div>
  </div>

  <h2>V. Ghi chú</h2>
  <div class="note">${esc(data.note || 'Không có.')}</div>

  <div class="sign">
    <div><strong>Người giao ca</strong><em>(Ký, ghi rõ họ tên)</em><div class="name">${esc(onDuty)}</div></div>
    <div><strong>Người nhận ca</strong><em>(Ký, ghi rõ họ tên)</em><div class="name">${esc(data.handoverRecipient)}</div></div>
    <div><strong>Quản lý xác nhận</strong><em>(Ký, ghi rõ họ tên)</em><div class="name"></div></div>
  </div>

  <div class="foot">
    <span>Lập từ BrewPOS · dữ liệu ca trên máy bán hàng</span>
    <span>In lúc ${esc(formatDateTime(data.printedAt ?? new Date()))}</span>
  </div>
</body></html>`;
}
