import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POSShellPage, type OrderServicePort } from '../../pages/POSShellPage';
import { mapCatalogSnapshotToMenu, photodataMenu, type CatalogSnapshotDto } from '../menu';
import {
  OrderStorageError,
  mapOrderDetailToCartState,
  saveOrderToSqlite,
  type OrderDetailDto,
  type OrderSummaryDto,
  type SaveOrderInputDto,
} from './index';

function buildCatalogSnapshot(denDaPriceVnd: number): CatalogSnapshotDto {
  return {
    categories: photodataMenu.categories.map((cat, index) => ({
      id: cat.id,
      name: cat.name,
      sort_order: index,
      is_active: true,
      product_count: cat.count,
    })),
    products: photodataMenu.items.map((item, index) => ({
      id: item.id,
      category_id: item.categoryId,
      category_name: item.categoryName,
      name: item.name,
      base_price_vnd: item.id === 'coffee_01' ? denDaPriceVnd : item.priceVnd,
      currency: item.currency,
      image_path: item.rawImagePath,
      image_width: item.imageWidth,
      image_height: item.imageHeight,
      image_source: item.imageSource,
      ai_generated: item.aiGenerated,
      is_active: true,
      is_available: true,
      sort_order: index,
      updated_at: '2026-11-30T00:00:00Z',
    })),
    state: {
      seed_state: 'seeded',
      seed_version: '1.0',
      seed_source: 'photodata_initial_seed',
      seeded_at: '2026-11-30T00:00:00Z',
      total_categories: 10,
      active_categories: 10,
      total_products: 55,
      active_products: 55,
    },
  };
}

describe('Order Persistence Service & POS Save/Restore UI (BP-10)', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('throws OrderStorageError outside Tauri runtime instead of faking local persistence', async () => {
    await expect(
      saveOrderToSqlite({
        order_id: null,
        expected_revision: null,
        client_save_key: 'k1',
        target_status: 'OPEN',
        note: '',
        discount_vnd: 0,
        lines: [],
      }),
    ).rejects.toMatchObject({
      name: 'OrderStorageError',
      code: 'TAURI_UNAVAILABLE',
    });
  });

  it('saves an OPEN order, preserves 30.000 VND snapshot after catalog price becomes 35.000 VND, protects unsaved edits, and preserves cart on save failure', async () => {
    const storedOrders = new Map<string, OrderDetailDto>();
    let seq = 0;

    const fakeOrderService: OrderServicePort = {
      saveOrder: vi.fn(async (input: SaveOrderInputDto) => {
        const isUpdate = Boolean(input.order_id);
        const existing = input.order_id ? storedOrders.get(input.order_id) : undefined;
        const orderId = existing ? existing.order_id : `ord-000${++seq}`;
        const orderCode = existing ? existing.order_code : `ORD-000${seq}`;
        const revision = existing ? existing.revision + 1 : 1;

        let totalQty = 0;
        let subtotal = 0;
        const lines = input.lines.map((line, idx) => {
          const modTotal = line.modifiers.reduce(
            (sum, mod) => sum + mod.price_snapshot_vnd * mod.quantity,
            0,
          );
          const unitPrice =
            line.base_price_snapshot_vnd + line.size_adjustment_snapshot_vnd + modTotal;
          const lineTotal = unitPrice * line.quantity;
          totalQty += line.quantity;
          subtotal += lineTotal;
          return {
            order_line_id: `${orderId}-L${idx + 1}`,
            line_seq: idx + 1,
            product_id: line.product_id,
            product_name_snapshot: line.product_name_snapshot,
            image_src_snapshot: line.image_src_snapshot,
            base_price_snapshot_vnd: line.base_price_snapshot_vnd,
            size_id_snapshot: line.size_id_snapshot,
            size_label_snapshot: line.size_label_snapshot,
            size_adjustment_snapshot_vnd: line.size_adjustment_snapshot_vnd,
            modifier_total_snapshot_vnd: modTotal,
            unit_price_snapshot_vnd: unitPrice,
            quantity: line.quantity,
            line_total_vnd: lineTotal,
            note: line.note,
            configuration_key: line.configuration_key,
            modifiers: line.modifiers.map((mod, mIdx) => ({
              order_line_modifier_id: `${orderId}-L${idx + 1}-M${mIdx + 1}`,
              modifier_seq: mIdx + 1,
              modifier_id: mod.modifier_id,
              group_id: mod.group_id,
              name_snapshot: mod.name_snapshot,
              price_snapshot_vnd: mod.price_snapshot_vnd,
              quantity: mod.quantity,
              origin: mod.origin,
            })),
          };
        });

        const saved: OrderDetailDto = {
          order_id: orderId,
          order_code: orderCode,
          status: isUpdate && existing ? existing.status : input.target_status,
          revision,
          currency: 'VND',
          line_count: lines.length,
          total_quantity: totalQty,
          subtotal_vnd: subtotal,
          discount_vnd: input.discount_vnd,
          total_vnd: subtotal - input.discount_vnd,
          note: input.note,
          service_mode: input.service_mode ?? 'TAKEAWAY',
          table_id: input.table_id ?? null,
          table_name_snapshot: '',
          client_save_key: input.client_save_key,
          created_at: existing?.created_at ?? '2026-11-30T08:00:00Z',
          updated_at: '2026-11-30T08:01:00Z',
          lines,
        };
        storedOrders.set(orderId, saved);
        return saved;
      }),
      listUnpaidOrders: vi.fn(async (): Promise<readonly OrderSummaryDto[]> => {
        return Array.from(storedOrders.values()).filter((o) => o.status === 'DRAFT' || o.status === 'OPEN').map((o) => ({
          order_id: o.order_id,
          order_code: o.order_code,
          status: o.status,
          revision: o.revision,
          currency: o.currency,
          line_count: o.line_count,
          total_quantity: o.total_quantity,
          subtotal_vnd: o.subtotal_vnd,
          discount_vnd: o.discount_vnd,
          total_vnd: o.total_vnd,
          note: o.note,
          service_mode: o.service_mode,
          table_id: o.table_id,
          table_name_snapshot: o.table_name_snapshot,
          created_at: o.created_at,
          updated_at: o.updated_at,
        }));
      }),
      getOrderDetail: vi.fn(async (orderId) => {
        const found = storedOrders.get(orderId);
        if (!found) {
          throw new OrderStorageError('NOT_FOUND', `Missing ${orderId}`);
        }
        return found;
      }),
      cancelUnpaidOrder: vi.fn(async (orderId, expectedRevision) => {
        const found = storedOrders.get(orderId);
        if (!found || found.revision !== expectedRevision || !['DRAFT', 'OPEN'].includes(found.status)) {
          throw new OrderStorageError('REVISION_CONFLICT', 'Đơn đã thay đổi, hãy tải lại.');
        }
        storedOrders.set(orderId, { ...found, status: 'CANCELLED', revision: found.revision + 1 });
      }),
    };

    const loaderV1 = vi.fn(async () => mapCatalogSnapshotToMenu(buildCatalogSnapshot(30000)));
    const loaderV2 = vi.fn(async () => mapCatalogSnapshotToMenu(buildCatalogSnapshot(35000)));

    const { rerender } = render(
      <POSShellPage catalogLoader={loaderV1} orderService={fakeOrderService} />,
    );

    // 1. Add Đen đá (30.000 ₫) & Trà sữa + modifier + note, then Save Order
    fireEvent.click(await screen.findByRole('button', { name: 'Chọn món Đen đá' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Thêm vào đơn — 30\.000/ }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Chọn món Trà sữa trân châu đường đen' }),
    );
    const customizeDialog = screen.getByRole('dialog');
    fireEvent.click(within(customizeDialog).getByRole('button', { name: /Trân châu dẻo/ }));
    fireEvent.change(within(customizeDialog).getByLabelText(/Ghi chú món/), {
      target: { value: 'Ít đá' },
    });
    fireEvent.click(within(customizeDialog).getByRole('button', { name: /Thêm vào đơn/ }));

    const orderPanel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
    fireEvent.click(within(orderPanel).getByRole('button', { name: 'Lưu đơn' }));

    expect(
      await within(orderPanel).findByText('Đã lưu đơn ORD-0001 (lần 1)'),
    ).toBeInTheDocument();
    expect(within(orderPanel).getByText('Đã lưu · OPEN')).toBeInTheDocument();
    expect(within(orderPanel).getByRole('button', { name: 'Đơn chờ (1)' })).toBeInTheDocument();

    // 2. Start a new empty order and reload catalog with new Đen đá price = 35.000 ₫
    fireEvent.click(within(orderPanel).getByRole('button', { name: 'Đơn mới' }));
    rerender(<POSShellPage catalogLoader={loaderV2} orderService={fakeOrderService} />);
    await screen.findByRole('button', { name: 'Chọn món Đen đá' });
    fireEvent.click(screen.getByRole('button', { name: 'Chọn món Đen đá' }));
    expect(
      await within(screen.getByRole('dialog')).findByRole('button', {
        name: /Thêm vào đơn — 35\.000/,
      }),
    ).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy' }));

    // 3. Reopen ORD-0001 from Unpaid Orders dialog (via catalog toolbar button when rail is hidden) -> snapshot stays 30.000 + 47.000 = 77.000 ₫
    fireEvent.click(screen.getByRole('button', { name: 'Đơn chờ (1)' }));
    const unpaidDialog = await screen.findByRole('dialog');
    expect(within(unpaidDialog).getByText('ORD-0001')).toBeInTheDocument();
    fireEvent.click(within(unpaidDialog).getByRole('button', { name: 'Mở đơn' }));

    const reopenedPanel = await screen.findByRole('complementary', { name: 'Giỏ hàng' });
    expect(
      await within(reopenedPanel).findByText(
        /Đã mở đơn ORD-0001 \(2 món · giữ nguyên giá lúc lưu\)/,
      ),
    ).toBeInTheDocument();
    expect(
      within(reopenedPanel).getAllByText('77.000\u00A0₫', { normalizer: (s) => s }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(within(reopenedPanel).getByText(/Ghi chú: Ít đá/)).toBeInTheDocument();

    // 4. Modify quantity -> marks Chưa lưu thay đổi and blocks accidental switch via confirmation dialog
    fireEvent.click(within(reopenedPanel).getByRole('button', { name: 'Tăng số lượng Đen đá' }));
    expect(within(reopenedPanel).getByText('Chưa lưu thay đổi')).toBeInTheDocument();

    fireEvent.click(within(reopenedPanel).getByRole('button', { name: 'Đơn mới' }));
    const guardDialog = screen.getByRole('dialog');
    expect(within(guardDialog).getByText('Giỏ hiện tại có thay đổi chưa lưu')).toBeInTheDocument();
    fireEvent.click(within(guardDialog).getByRole('button', { name: 'Quay lại lưu đơn' }));

    // 5. Simulate SQLite save failure -> displays error and preserves cart items on screen for retry
    vi.mocked(fakeOrderService.saveOrder).mockRejectedValueOnce(
      new OrderStorageError('QUERY_FAILED', 'SQLITE_BUSY simulated'),
    );
    fireEvent.click(within(reopenedPanel).getByRole('button', { name: 'Lưu đơn' }));
    expect(await within(reopenedPanel).findByText('SQLITE_BUSY simulated')).toBeInTheDocument();
    expect(within(reopenedPanel).getByText('Đen đá')).toBeInTheDocument();

    // Retry succeeds -> total becomes 2*30000 + 47000 = 107.000 VND (snapshot 30.000 preserved)
    fireEvent.click(within(reopenedPanel).getByRole('button', { name: 'Lưu đơn' }));
    expect(
      await within(reopenedPanel).findByText('Đã lưu đơn ORD-0001 (lần 2)'),
    ).toBeInTheDocument();
    const mappedBack = mapOrderDetailToCartState(storedOrders.get('ord-0001')!);
    expect(mappedBack.cart.lines[0].basePriceVnd).toBe(30000);
    expect(storedOrders.get('ord-0001')!.total_vnd).toBe(107000);

    fireEvent.click(within(reopenedPanel).getByRole('button', { name: 'Đơn chờ (1)' }));
    const listDialog = await screen.findByRole('dialog');
    fireEvent.click(within(listDialog).getByRole('button', { name: 'Xóa đơn chờ ORD-0001' }));
    const deleteDialog = screen.getByRole('dialog');
    expect(within(deleteDialog).getByText('Xóa đơn chờ ORD-0001?')).toBeInTheDocument();
    fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Giữ đơn' }));
    expect(storedOrders.get('ord-0001')?.status).toBe('OPEN');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa đơn chờ ORD-0001' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa đơn chờ' }));
    expect(await screen.findByText('Đã xóa đơn chờ ORD-0001')).toBeInTheDocument();
    expect(storedOrders.get('ord-0001')?.status).toBe('CANCELLED');
    expect(await screen.findByText('Chưa có đơn chưa thanh toán')).toBeInTheDocument();
  }, 20_000);

  it('keeps cart edits made while a save response is pending', async () => {
    let resolveFirst!: (order: OrderDetailDto) => void;
    const firstResponse = new Promise<OrderDetailDto>((resolve) => {
      resolveFirst = resolve;
    });
    const makeOrder = (input: SaveOrderInputDto, revision: number): OrderDetailDto => {
      const line = input.lines[0];
      return {
        order_id: 'ord-race', order_code: 'ORD-0001', status: 'OPEN', revision,
        currency: 'VND', line_count: 1, total_quantity: line.quantity,
        subtotal_vnd: line.base_price_snapshot_vnd * line.quantity,
        discount_vnd: 0, total_vnd: line.base_price_snapshot_vnd * line.quantity,
        note: '',
        service_mode: input.service_mode ?? 'TAKEAWAY',
        table_id: input.table_id ?? null,
        table_name_snapshot: '',
        client_save_key: input.client_save_key,
        created_at: '2026-11-30T08:00:00Z', updated_at: '2026-11-30T08:01:00Z',
        lines: [{
          order_line_id: 'ord-race-L1', line_seq: 1, product_id: line.product_id,
          product_name_snapshot: line.product_name_snapshot,
          image_src_snapshot: line.image_src_snapshot,
          base_price_snapshot_vnd: line.base_price_snapshot_vnd,
          size_id_snapshot: line.size_id_snapshot, size_label_snapshot: line.size_label_snapshot,
          size_adjustment_snapshot_vnd: 0, modifier_total_snapshot_vnd: 0,
          unit_price_snapshot_vnd: line.base_price_snapshot_vnd,
          quantity: line.quantity, line_total_vnd: line.base_price_snapshot_vnd * line.quantity,
          note: line.note, configuration_key: line.configuration_key, modifiers: [],
        }],
      };
    };
    let callCount = 0;
    const saveOrder = vi.fn((input: SaveOrderInputDto) => {
      callCount += 1;
      return callCount === 1 ? firstResponse : Promise.resolve(makeOrder(input, 2));
    });
    const service: OrderServicePort = {
      saveOrder,
      listUnpaidOrders: vi.fn(async () => []),
      getOrderDetail: vi.fn(async () => { throw new Error('not used'); }),
    };
    render(<POSShellPage catalogLoader={async () => mapCatalogSnapshotToMenu(buildCatalogSnapshot(30000))} orderService={service} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chọn món Đen đá' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Thêm vào đơn — 30\.000/ }),
    );
    const panel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Lưu đơn' }));
    const firstInput = saveOrder.mock.calls[0][0];
    fireEvent.click(within(panel).getByRole('button', { name: 'Tăng số lượng Đen đá' }));
    await act(async () => { resolveFirst(makeOrder(firstInput, 1)); });
    expect(within(panel).getByText('Chưa lưu thay đổi')).toBeInTheDocument();
    expect(within(panel).getByText(/giỏ hiện tại còn thay đổi chưa lưu/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Lưu đơn' }));
    });
    expect(saveOrder.mock.calls[1][0]).toMatchObject({
      order_id: 'ord-race', expected_revision: 1,
      lines: [{ quantity: 2 }],
    });
  });
});
