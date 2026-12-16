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

describe('Unified POS checkout without table/service selector & 50x30 mm Cup Label Preview UI', () => {
  it('merges Mang đi / Tại quán into direct save/checkout, keeps legacy unpaid orders openable without service prompts, and preserves 50x30 mm label preview without Đã in', async () => {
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
          table_name_snapshot: '',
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
      last_error: '',
      stale: false,
      tables: [
        {
          table_id: 'tbl_b02',
          table_code: 'B02',
          name: 'Bàn 02',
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

    // 1. Neither Mang đi, Tại quán, nor table selector appears; unified save/checkout works directly
    fireEvent.click(await screen.findByRole('button', { name: /Đen đá/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Thêm vào đơn/i }));

    expect(screen.queryByRole('button', { name: /Mang đi/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tại quán/i })).toBeNull();
    expect(screen.queryByLabelText(/Bàn phục vụ/i)).toBeNull();

    const saveBtn = screen.getByRole('button', { name: /Lưu đơn/i });
    expect(saveBtn).toBeEnabled();
    fireEvent.click(saveBtn);
    await waitFor(() => expect(savedPayloads.length).toBe(1));
    expect(savedPayloads[0]).toMatchObject({
      service_mode: 'TAKEAWAY',
      table_id: null,
    });

    // 2. Open unpaid orders -> no Mang đi/Tại quán badges; opening legacy UNKNOWN order works cleanly without errors
    fireEvent.click(screen.getByRole('button', { name: /Đơn chờ/i }));
    expect(screen.queryByText(/Tại quán · Bàn 01/i)).toBeNull();
    expect(screen.queryByText('Chưa rõ (đơn cũ)')).toBeNull();

    const openBtns = screen.getAllByRole('button', { name: /Mở đơn/i });
    fireEvent.click(openBtns[1]!);
    await waitFor(() =>
      expect(screen.getByText(/Đang chỉnh sửa đơn ORD-0005/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Đơn cũ trước cập nhật/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Thanh toán/i })).toBeEnabled();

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
