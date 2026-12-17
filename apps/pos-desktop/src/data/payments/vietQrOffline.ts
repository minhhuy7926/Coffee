import QRCode from 'qrcode';
import { formatVietQrTransferCode, normalizeAccountDigits, type StoreSettings } from '../settings/storeSettings';

// NAPAS bank BINs for the banks offered in StoreSettingsDialog.
const BANK_BINS: Readonly<Record<string, string>> = {
  VCB: '970436', MB: '970422', TCB: '970407', ACB: '970416',
  BIDV: '970418', ICB: '970415', VPB: '970432', TPB: '970423',
  STB: '970403', VIB: '970441', SHB: '970443', OCB: '970448',
};

function field(id: string, value: string): string {
  if (value.length > 99) throw new Error('VietQR field exceeds 99 characters');
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

export function crc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let index = 0; index < input.length; index += 1) {
    crc ^= input.charCodeAt(index) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** A NAPAS 247 transfer-to-account payload. Never generates a QR with a partial order reference. */
export function buildVietQrPayload(settings: Pick<StoreSettings, 'bankCode' | 'bankAccountNumber'>, amountVnd: number, orderCode: string): string | null {
  const bankBin = BANK_BINS[settings.bankCode.trim().toUpperCase()];
  const account = normalizeAccountDigits(settings.bankAccountNumber);
  const memo = `TT ${formatVietQrTransferCode(orderCode)}`;
  if (!bankBin || !account || account !== settings.bankAccountNumber.trim() || account.length > 32 ||
      !Number.isSafeInteger(amountVnd) || amountVnd <= 0 || memo.length > 25 ||
      !/^TT [A-Z0-9]+$/.test(memo)) return null;

  const beneficiary = field('00', bankBin) + field('01', account);
  const merchant = field('00', 'A000000727') + field('01', beneficiary) + field('02', 'QRIBFTTA');
  const payload = field('00', '01') + field('01', '12') + field('38', merchant) +
    field('52', '0000') + field('53', '704') + field('54', String(amountVnd)) +
    field('58', 'VN') + field('62', field('08', memo)) + '6304';
  return payload + crc16Ccitt(payload);
}

/** Self-contained SVG data URL: rendering and scanning need no network request. */
export function buildVietQrImageDataUrl(settings: Pick<StoreSettings, 'bankCode' | 'bankAccountNumber'>, amountVnd: number, orderCode: string): string | null {
  const payload = buildVietQrPayload(settings, amountVnd, orderCode);
  if (!payload) return null;
  const modules = QRCode.create(payload, { errorCorrectionLevel: 'M' }).modules;
  const quietZone = 4;
  const dimension = modules.size + quietZone * 2;
  const squares: string[] = [];
  for (let row = 0; row < modules.size; row += 1) {
    for (let column = 0; column < modules.size; column += 1) {
      if (modules.get(row, column)) squares.push(`M${column + quietZone} ${row + quietZone}h1v1h-1z`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dimension} ${dimension}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${dimension}v${dimension}H0z"/><path fill="#000" d="${squares.join('')}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
