import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { isLowStock, stockPercent } from './inventoryStock';
import { IngredientsPanel } from './IngredientsPanel';
import { GuidePanel } from './GuidePanel';

const ADMIN = 'A'.repeat(43);

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem('brewpos.admin.access', ADMIN);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('inventoryStock helper', () => {
  it('alerts strictly below 20% and excludes exact 20%', () => {
    expect(isLowStock(19.9, 100)).toBe(true);
    expect(isLowStock(20, 100)).toBe(false);
    expect(isLowStock(0.6, 3)).toBe(false);
    expect(isLowStock(0.599, 3)).toBe(true);
    expect(stockPercent(19.9, 100)).toBe(19.9);
    expect(stockPercent(4, 20)).toBe(20);
  });
});

describe('IngredientsPanel & GuidePanel', () => {
  it('renders 19.9% as Sắp hết and 20% as Đủ dùng, and requires Sheet success before updating stock on priced import', async () => {
    let importCalls = 0;
    const sentKeys: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/inventory/stock')) {
          return new Response(
            JSON.stringify({
              low_stock_threshold_percent: 20,
              items: [
                {
                  item_id: 'stk-1',
                  name: 'Sữa tươi',
                  category: 'INGREDIENTS',
                  unit: 'hộp',
                  current_stock: 1.99,
                  max_stock: 10,
                  last_unit_cost_vnd: 35000,
                  supplier: 'NCC Mẫu',
                  updated_at_epoch: 1797400000,
                },
                {
                  item_id: 'stk-2',
                  name: 'Cà phê hạt',
                  category: 'INGREDIENTS',
                  unit: 'kg',
                  current_stock: 2,
                  max_stock: 10,
                  last_unit_cost_vnd: 240000,
                  supplier: 'Xưởng rang',
                  updated_at_epoch: 1797400000,
                },
              ],
              movements: [],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/inventory/stock/stk-1/movements')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            kind: string;
            quantity: number;
            unit_cost_vnd: number;
            idempotency_key: string;
          };
          sentKeys.push(body.idempotency_key);
          importCalls += 1;
          if (importCalls === 1) {
            return new Response(
              JSON.stringify({
                error: { code: 'SHEET_WRITE_FAILED', message: 'Không ghi được vào Google Sheet.' },
              }),
              { status: 502 },
            );
          }
          return new Response(
            JSON.stringify({
              status: 'saved',
              item: {
                item_id: 'stk-1',
                name: 'Sữa tươi',
                category: 'INGREDIENTS',
                unit: 'hộp',
                current_stock: 6.99,
                max_stock: 10,
                last_unit_cost_vnd: 35000,
                supplier: 'NCC Mẫu',
                updated_at_epoch: 1797400100,
              },
              movement: {
                movement_id: 'mov-1',
                item_id: 'stk-1',
                item_name: 'Sữa tươi',
                unit: 'hộp',
                kind: 'IMPORT',
                quantity: 5,
                unit_cost_vnd: 35000,
                total_vnd: 175000,
                note: 'Nhập kho bổ sung',
                sheet_updated_range: "'Sổ mua hàng (Nguyên liệu)'!A10:F10",
                created_at_epoch: 1797400100,
              },
              sheet_range: "'Sổ mua hàng (Nguyên liệu)'!A10:F10",
            }),
            { status: 201 },
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    render(<IngredientsPanel />);
    expect(await screen.findByText('Sữa tươi')).toBeVisible();
    expect(screen.getByText('Còn 1.99 / 10 hộp (19.9%)')).toBeVisible();
    expect(screen.getByText('Còn 2 / 10 kg (20%)')).toBeVisible();
    expect(screen.getAllByText('Sắp hết')).toHaveLength(1);
    expect(screen.getAllByText('Đủ dùng')).toHaveLength(1);

    // Filter to < 20% only
    fireEvent.click(screen.getByRole('button', { name: /Sắp hết \(< 20%\)/ }));
    expect(screen.queryByText('Cà phê hạt')).not.toBeInTheDocument();
    expect(screen.getByText('Sữa tươi')).toBeVisible();

    // Open Nhập kho -> fails when Sheet fails (stock remains 1.99), retries with same idempotency_key -> succeeds
    fireEvent.click(screen.getByRole('button', { name: 'Nhập kho' }));
    const confirmBtn = await screen.findByRole('button', { name: 'Xác nhận nhập kho' });
    fireEvent.click(confirmBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent('Không ghi được vào Google Sheet.');
    expect(screen.getByText('Còn 1.99 / 10 hộp (19.9%)')).toBeVisible();

    fireEvent.click(confirmBtn);
    await waitFor(() => expect(screen.getByText(/và ghi lên Google Sheet/)).toBeVisible());
    expect(screen.getByRole('button', { name: 'Sắp hết (< 20%) (0)' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Tất cả (2)' }));
    expect(screen.getByText('Còn 6.99 / 10 hộp (69.9%)')).toBeVisible();
    expect(sentKeys).toHaveLength(2);
    expect(sentKeys[0]).toBe(sentKeys[1]);
  });

  it('renders up-to-date Vietnamese GuidePanel sections', () => {
    render(<GuidePanel />);
    expect(screen.getByText(/Hướng dẫn nhanh BrewPOS/)).toBeVisible();
    expect(screen.getByText(/Đăng nhập Admin Cloud duy nhất/)).toBeVisible();
    expect(screen.getByText(/dưới 20% mức tối đa/)).toBeVisible();
    expect(screen.getAllByText(/demochitieu/).length).toBeGreaterThanOrEqual(2);
  });
});
