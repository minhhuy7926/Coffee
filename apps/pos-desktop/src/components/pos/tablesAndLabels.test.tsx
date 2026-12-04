import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { POSShellPage, type OrderServicePort } from '../../pages/POSShellPage';
import { mapCatalogSnapshotToMenu, photodataMenu, type CatalogSnapshotDto } from '../../data/menu';
import type { OrderDetailDto } from '../../data/orders';
import type { TableCacheStatusDto } from '../../data/tables/tableService';
import type { LabelPrintJobDto } from '../../data/printing/labelService';

function buildSnapshot(): CatalogSnapshotDto {
  return {
    categories: photodataMenu.categories.slice(0, 2).map((cat, idx) => ({
      id: cat.id,
      name: cat.name,
      sort_order: idx,
      is_active: true,
      product_count: cat.count,
    })),
    products: photodataMenu.items.slice(0, 4).map((item, idx) => ({
      id: item.id,
      category_id: item.categoryId,
      category_name: item.categoryName,
      name: item.name,
      base_price_vnd: item.priceVnd,
      currency: item.currency,
      image_path: item.rawImagePath,
      image_width: item.imageWidth,
      image_height: item.imageHeight,
      image_source: item.imageSource,
      ai_generated: item.aiGenerated,
      is_active: true,
      is_available: true,
      sort_order: idx,
      updated_at: '2026-12-03T00:00:00Z',
    })),
    variants: [],
    state: {
      seed_state: 'seeded',
      seed_version: '1.0',
      seed_source: 'photodata',
      seeded_at: '2026-12-03T00:00:00Z',
      total_categories: 2,
      active_categories: 2,
      total_products: 4,
      active_products: 4,
    },
  };
}

describe('Slice 1C POS Dining Tables & 50x30 mm Cup Label Preview UI', () => {
  it('supports Tại quán table selection, preserves disabled table on old unpaid order, and opens 50x30 mm label preview without Đã in', async () => {
    const savedPayloads: unknown[] = [];
    const oldDineInOrder: OrderDetailDto = {
      order_id: 'ord-old-b01',
      order_code: 'ORD-0099',
      status: 'OPEN',
      revision: 1,
      currency: 'VND',
      line_count: 1,
      total_quantity: 1,
      subtotal_vnd: 30_000,
      discount_vnd: 0,
      total_vnd: 30_000,
      note: '',
      service_mode: 'DINE_IN',
      table_id: 'tbl_b01',
      table_name_snapshot: 'Bàn 01',
      client_save_key: 'old-key',
      created_at: '2026-12-03T00:00:00Z',
      updated_at: '2026-12-03T00:00:00Z',
      lines: [
        {
          order_line_id: 'ord-old-b01-L1',
          line_seq: 1,
          product_id: 'coffee_01',
          product_name_snapshot: 'Đen đá',
          image_src_snapshot: '',
          base_price_snapshot_vnd: 30_000,
          size_id_snapshot: null,
          size_label_snapshot: null,
          size_adjustment_snapshot_vnd: 0,
          modifier_total_snapshot_vnd: 0,
          unit_price_snapshot_vnd: 30_000,
          quantity: 1,
          line_total_vnd: 30_000,
          note: '',
          configuration_key: 'coffee_01__no-size',
          modifiers: [],
        },
      ],
    };

    const orderService: OrderServicePort = {
      saveOrder: vi.fn(async (input) => {
        savedPayloads.push(input);
        return {
          ...oldDineInOrder,
          order_id: input.order_id ?? 'ord-new-1c',
          order_code: input.order_id ? oldDineInOrder.order_code : 'ORD-0100',
          revision: (input.expected_revision ?? 0) + 1,
          service_mode: input.service_mode ?? 'TAKEAWAY',
          table_id: input.table_id ?? null,
          table_name_snapshot:
            input.table_id === 'tbl_b02'
              ? 'Bàn 02 - Sân vườn'
              : input.table_id === 'tbl_b01'
                ? 'Bàn 01'
                : '',
        };
      }),
      listUnpaidOrders: vi.fn(async () => [
        {
          order_id: oldDineInOrder.order_id,
          order_code: oldDineInOrder.order_code,
          status: 'OPEN' as const,
          revision: 1,
          currency: 'VND',
          line_count: 1,
          total_quantity: 1,
          subtotal_vnd: 30_000,
          discount_vnd: 0,
          total_vnd: 30_000,
          note: '',
          service_mode: 'DINE_IN',
          table_id: 'tbl_b01',
          table_name_snapshot: 'Bàn 01',
          created_at: '2026-12-03T00:00:00Z',
          updated_at: '2026-12-03T00:00:00Z',
        },
        {
          order_id: 'ord-legacy-unknown',
          order_code: 'ORD-0005',
          status: 'OPEN' as const,
          revision: 1,
          currency: 'VND',
          line_count: 1,
          total_quantity: 1,
          subtotal_vnd: 30_000,
          discount_vnd: 0,
          total_vnd: 30_000,
          note: '',
          service_mode: 'UNKNOWN',
          table_id: null,
          table_name_snapshot: '',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        },
      ]),
      getOrderDetail: vi.fn(async (id: string) =>
        id === 'ord-legacy-unknown'
          ? {
              ...oldDineInOrder,
              order_id: 'ord-legacy-unknown',
              order_code: 'ORD-0005',
              service_mode: 'UNKNOWN',
              table_id: null,
              table_name_snapshot: '',
            }
          : oldDineInOrder,
      ),
    };

    const tableCacheStatus: TableCacheStatusDto = {
      last_checked_at: '2026-12-03T01:00:00Z',
      last_error: 'Không kết nối được Cloud — dùng bộ đệm bàn offline',
      stale: true,
      tables: [
        {
          table_id: 'tbl_b01',
          table_code: 'B01',
          name: 'Bàn 01 (Đã tắt)',
          sort_order: 1,
          is_active: false,
          updated_at_epoch: 1764723600,
        },
        {
          table_id: 'tbl_b02',
          table_code: 'B02',
          name: 'Bàn 02 - Sân vườn',
          sort_order: 2,
          is_active: true,
          updated_at_epoch: 1764723600,
        },
      ],
    };

    let labels: LabelPrintJobDto[] = [
      {
        labelJobId: 'lbl-1',
        paymentId: 'pay-1',
        orderId: 'ord-1',
        orderLineId: 'ord-1-L1',
        unitIndex: 1,
        unitTotal: 2,
        idempotencyKey: 'label:pay-1:ord-1-L1:1',
        status: 'LABEL_PENDING_PREVIEW',
        labelWidthMm: 50,
        labelHeightMm: 30,
        payload: {
          orderCode: 'ORD-0099',
          paidAt: '2026-12-03T01:10:00.000Z',
          serviceMode: 'DINE_IN',
          tableNameSnapshot: 'Bàn 01',
          serviceLabel: 'Tại quán · Bàn 01',
          productNameSnapshot: 'Đen đá',
          sizeLabelSnapshot: 'Size L',
          sugarLabel: '50% đường',
          iceLabel: 'Ít đá',
          toppings: ['Trân châu đen'],
          note: 'Ít bọt',
          unitIndex: 1,
          unitTotal: 2,
          orderUnitIndex: 1,
          orderUnitTotal: 2,
        },
        lastError: '',
        previewedAt: null,
        createdAt: '2026-12-03T01:10:00.000Z',
        updatedAt: '2026-12-03T01:10:00.000Z',
      },
    ];

    const listLabelsFn = vi.fn(async () => labels);
    const markPreviewedFn = vi.fn(async (id: string) => {
      labels = labels.map((j) =>
        j.labelJobId === id
          ? { ...j, status: 'LABEL_PREVIEWED', previewedAt: '2026-12-03T01:11:00.000Z' }
          : j,
      );
      return labels[0]!;
    });

    const catalog = mapCatalogSnapshotToMenu(buildSnapshot());

    render(
      <POSShellPage
        catalogLoader={async () => catalog}
        menuCacheLoader={async () => null}
        tableCacheStatusOverride={tableCacheStatus}
        labelJobsLoader={listLabelsFn}
        labelMarkPreviewedFn={markPreviewedFn}
        orderService={orderService}
      />,
    );

    // 1. Add item and switch to Tại quán -> require explicit table choice; disabled Bàn 01 is unavailable.
    fireEvent.click(await screen.findByRole('button', { name: /Đen đá/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Thêm vào đơn/i }));

    fireEvent.click(screen.getByRole('button', { name: /Tại quán/i }));
    const select = screen.getByLabelText(/Bàn phục vụ/i) as HTMLSelectElement;
    expect(within(select).queryByText(/Bàn 01 \(Đã tắt\)/i)).toBeNull();
    expect(select.value).toBe('');
    expect(screen.getByRole('button', { name: /Lưu đơn/i })).toBeDisabled();

    // Selecting empty table option blocks save & checkout
    fireEvent.change(select, { target: { value: '' } });
    expect(screen.getByRole('button', { name: /Lưu đơn/i })).toBeDisabled();
    expect(
      screen.getByText(/Vui lòng chọn bàn đang bật trước khi lưu hoặc thanh toán/i),
    ).toBeInTheDocument();

    // Select Bàn 02 and save -> payload has DINE_IN + tbl_b02
    fireEvent.change(select, { target: { value: 'tbl_b02' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu đơn/i }));
    await waitFor(() => expect(savedPayloads.length).toBe(1));
    expect(savedPayloads[0]).toMatchObject({
      service_mode: 'DINE_IN',
      table_id: 'tbl_b02',
    });

    // 2. Open unpaid orders -> pre-v14 UNKNOWN order shows 'Chưa rõ (đơn cũ)' (NOT Mang đi!),
    //    and disabled Bàn 01 order preserves 'Bàn 01' snapshot!
    fireEvent.click(screen.getByRole('button', { name: /Đơn chờ/i }));
    expect(await screen.findByText(/Tại quán · Bàn 01/i)).toBeInTheDocument();
    expect(screen.getByText('Chưa rõ (đơn cũ)')).toBeInTheDocument();

    const openBtns = screen.getAllByRole('button', { name: /Mở đơn/i });
    fireEvent.click(openBtns[1]!);
    await waitFor(() =>
      expect(screen.getByText(/Đang chỉnh sửa đơn ORD-0005/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/Đơn cũ trước cập nhật/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Lưu đơn/i })).toBeDisabled();

    // Open ORD-0099 (disabled Bàn 01) -> preserves 'Bàn 01' snapshot!
    fireEvent.click(screen.getByRole('button', { name: /Đơn chờ/i }));
    const openBtnsAfter = await screen.findAllByRole('button', { name: /Mở đơn/i });
    fireEvent.click(openBtnsAfter[0]!);
    await waitFor(() =>
      expect(screen.getByText(/Đang chỉnh sửa đơn ORD-0099/i)).toBeInTheDocument(),
    );
    expect(
      within(screen.getByLabelText(/Bàn phục vụ/i)).getByText(/Bàn 01 \(đã tắt · giữ đơn cũ\)/i),
    ).toBeInTheDocument();

    // 3. Open Tem ly (50x30) dialog -> shows Chờ in tem -> Đánh dấu đã xem trước -> Đã xem trước (NEVER Đã in!)
    fireEvent.click(screen.getByRole('button', { name: /Xem trước tem ly 50×30 mm/i }));
    const labelDialog = await screen.findByRole('dialog');
    expect(within(labelDialog).getByText(/Quán chưa lắp máy in tem chuyên dụng/i)).toBeInTheDocument();
    expect(within(labelDialog).getByText('Khổ tem 50×30 mm')).toBeInTheDocument();
    expect(within(labelDialog).getAllByText('Chờ in tem').length).toBeGreaterThan(0);
    expect(within(labelDialog).queryByText('Đã in')).toBeNull();

    fireEvent.click(within(labelDialog).getByRole('button', { name: /Đánh dấu đã xem trước/i }));
    await waitFor(() =>
      expect(within(labelDialog).getAllByText('Đã xem trước').length).toBeGreaterThan(0),
    );
    expect(within(labelDialog).queryByText('Đã in')).toBeNull();
  });
});
