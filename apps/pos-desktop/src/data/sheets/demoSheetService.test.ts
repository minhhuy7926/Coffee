import { describe, expect, it } from 'vitest';
import {
  DEMO_SHEET_ID,
  detectDemoSheetTabKind,
  parseCsvRows,
  parseDemoSheetCsvTabs,
  parseVndCell,
} from './demoSheetService';

describe('demoSheetService (read-only demochitieu CSV parser & provisional profit rules)', () => {
  it('parses RFC-4180 CSV with Vietnamese quotes and VND numbers cleanly', () => {
    const rows = parseCsvRows('Ngày,Tên hàng,Thành tiền\n02/12/2026,"Cà phê hạt, rang mộc","1.850.000 ₫"');
    expect(rows).toHaveLength(2);
    expect(rows[1][1]).toBe('Cà phê hạt, rang mộc');
    expect(parseVndCell(rows[1][2])).toBe(1_850_000);
    expect(parseVndCell('-50000')).toBeNull();
  });

  it('separates multi-period assets from consumables and uses ONLY Column J net salary without double-counting daily salary', () => {
    const ingredientsCsv = [
      'Ngày,Tên nguyên liệu,Số lượng,Đơn giá,Thành tiền,Ghi chú',
      '01/12/2026,Cà phê hạt Arabica,5,240.000,1.200.000,NCC Đà Lạt',
      '02/12/2026,Sữa tươi thanh trùng,20,32.000,640.000,',
      'Tổng cộng,,,,1.840.000,',
    ].join('\n');

    const suppliesCsv = [
      'Ngày,Tên đồ dùng,Thành tiền,Ghi chú',
      '01/12/2026,Ly nhựa 500ml và nắp cầu,450.000,Tiêu hao',
      '01/12/2026,Máy xay cà phê quầy bar,4.500.000,Thiết bị bền nhiều kỳ',
    ].join('\n');

    const salaryCsv = [
      'STT,Họ tên,Chức vụ,Ngày công,Lương CB,Phụ cấp,Thưởng,Phạt,Ứng,Thực nhận',
      '1,Nhân sự A,Pha chế,26,5.000.000,0,0,0,500.000,4.500.000',
      'Tổng cộng,,,,,,,,,4.500.000',
    ].join('\n');

    const dailySalaryCsv = [
      'Ngày,Nhân viên,Thành tiền',
      '01/12/2026,Nhân sự A,4.200.000',
    ].join('\n');

    const parsed = parseDemoSheetCsvTabs({
      ingredientsCsv,
      suppliesCsv,
      salaryCsv,
      dailySalaryCsv,
      sourceMode: 'CSV_IMPORT',
      syncedAt: '2026-12-02T14:00:00Z',
    });

    expect(parsed.spreadsheetId).toBe(DEMO_SHEET_ID);
    expect(parsed.ingredientPurchasesVnd).toBe(1_840_000);
    expect(parsed.consumableSuppliesVnd).toBe(450_000);
    expect(parsed.assetMultiPeriodVnd).toBe(4_500_000);
    expect(parsed.salaryNetPayableVnd).toBe(4_500_000);
    expect(parsed.dailySalaryCrosscheckVnd).toBe(4_200_000);
    expect(parsed.salaryCrosscheckDiffVnd).toBe(300_000);
    expect(parsed.warnings.length).toBeGreaterThanOrEqual(1);
  });

  it('auto-detects demochitieu tab kinds from Vietnamese filenames and headers', () => {
    expect(detectDemoSheetTabKind('demochitieu - Sổ mua hàng (Nguyên liệu).csv', '')).toBe('ingredients');
    expect(detectDemoSheetTabKind('demochitieu - Mua đồ dùng.csv', '')).toBe('supplies');
    expect(detectDemoSheetTabKind('demochitieu - Bảng tính lương.csv', '')).toBe('salary');
    expect(detectDemoSheetTabKind('demochitieu - Lương theo ngày.csv', '')).toBe('daily_salary');
  });
});
