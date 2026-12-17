import { describe, expect, it } from 'vitest';
import { buildVietQrImageDataUrl, buildVietQrPayload, crc16Ccitt } from './vietQrOffline';
import { DEFAULT_STORE_SETTINGS } from '../settings/storeSettings';

describe('offline VietQR', () => {
  const settings = { ...DEFAULT_STORE_SETTINGS, bankCode: 'VCB', bankAccountNumber: '1031234567' };

  it('matches the CRC16-CCITT-FALSE check value and encodes a complete transfer', () => {
    expect(crc16Ccitt('123456789')).toBe('29B1');
    expect(buildVietQrPayload(settings, 50000, 'BEEPAYHD123')).toBe(
      '00020101021238540010A00000072701240006970436011010312345670208QRIBFTTA5204000053037045405500005802VN62180814TT BEEPAYHD123630497A9',
    );
  });

  it('embeds the QR image locally and preserves the order reference', () => {
    const dataUrl = buildVietQrImageDataUrl(settings, 63000, 'ord-0023-1797494011477');
    expect(dataUrl).toMatch(/^data:image\/svg\+xml,/);
    expect(decodeURIComponent(dataUrl!.split(',')[1])).toContain('<svg ');
    expect(buildVietQrPayload(settings, 63000, 'ord-0023-1797494011477')).toContain('TT ORD00231797494011477');
  });

  it('refuses invalid transfer details instead of drawing a misleading QR', () => {
    expect(buildVietQrPayload({ ...settings, bankCode: 'UNKNOWN' }, 50000, 'OR001')).toBeNull();
    expect(buildVietQrPayload({ ...settings, bankAccountNumber: 'ABC' }, 50000, 'OR001')).toBeNull();
    expect(buildVietQrPayload(settings, 0, 'OR001')).toBeNull();
    expect(buildVietQrPayload(settings, 50000, 'order-reference-is-too-long-to-fit')).toBeNull();
  });
});
