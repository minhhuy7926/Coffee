import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { setActiveSession } from '../../data/auth/authService';
import {
  LoyaltyStorageError,
  sqliteLoyaltyService,
  type LoyaltyCustomerDto,
  type LoyaltyMemberCardDto,
  type LoyaltyOrderSelectionDto,
  type LoyaltyRuleDto,
  type LoyaltyRuleStateDto,
  type LoyaltyServicePort,
  type LoyaltySyncStatusDto,
} from '../../data/loyalty';
import { photodataMenu, type CatalogSnapshotResponseDto } from '../../data/menu';
import type {
  OrderDetailDto,
  SalesHistorySummaryDto,
  SaveOrderInputDto,
} from '../../data/orders';
import { DEFAULT_STORE_SETTINGS } from '../../data/settings/storeSettings';
import { POSShellPage, type OrderServicePort } from '../../pages/POSShellPage';
import { LoyaltyRedeemControl } from './LoyaltyRedeemControl';
import { SalesHistoryDialog } from './SalesHistoryDialog';

function buildSqliteCatalogResponse(): CatalogSnapshotResponseDto {
  return {
    available: true,
    error: null,
    snapshot: {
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
        base_price_vnd: item.priceVnd,
        currency: item.currency,
        image_path: item.rawImagePath,
        image_width: item.imageWidth,
        image_height: item.imageHeight,
        image_source: item.imageSource,
        ai_generated: item.aiGenerated,
        is_active: true,
        is_available: true,
        sort_order: index,
        updated_at: '2026-12-16T00:00:00Z',
      })),
      state: {
        seed_state: 'seeded',
        seed_version: '1.0',
        seed_source: 'photodata_initial_seed',
        seeded_at: '2026-12-16T00:00:00Z',
        total_categories: 10,
        active_categories: 10,
        total_products: 55,
        active_products: 55,
      },
    },
  };
}

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'get_catalog_snapshot') {
      return buildSqliteCatalogResponse();
    }
    if (cmd === 'list_unpaid_orders') {
      return { available: true, orders: [], error: null };
    }
    throw new Error(`Unexpected command ${cmd}`);
  }),
}));

const STANDARD_RULES: LoyaltyRuleDto = {
  rule_version: 1,
  earn_unit_vnd: 10000,
  point_value_vnd: 500,
  min_redeem_points: 20,
  max_redeem_percent: 100,
  expiry_months: 12,
};

function createFakeOrderService(overrides: Partial<OrderServicePort> = {}): OrderServicePort {
  let seq = 0;
  const orders = new Map<string, OrderDetailDto>();
  return {
    saveOrder: vi.fn(async (input: SaveOrderInputDto): Promise<OrderDetailDto> => {
      const orderId = input.order_id ?? `ord-loyalty-${++seq}`;
      const existing = orders.get(orderId);
      const revision = existing ? existing.revision + 1 : 1;
      const lines = input.lines.map((line, idx) => {
        const modTotal = line.modifiers.reduce(
          (sum, mod) => sum + mod.price_snapshot_vnd * mod.quantity,
          0,
        );
        const unitPrice =
          line.base_price_snapshot_vnd + line.size_adjustment_snapshot_vnd + modTotal;
        const lineTotal = unitPrice * line.quantity;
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
          modifiers: [],
        };
      });
      const subtotalVnd = lines.reduce((sum, l) => sum + l.line_total_vnd, 0);
      const saved: OrderDetailDto = {
        order_id: orderId,
        order_code: existing?.order_code ?? `ORD-00${seq}`,
        status: 'OPEN',
        revision,
        currency: 'VND',
        line_count: lines.length,
        total_quantity: lines.reduce((sum, l) => sum + l.quantity, 0),
        subtotal_vnd: subtotalVnd,
        discount_vnd: input.discount_vnd,
        total_vnd: subtotalVnd - input.discount_vnd,
        note: input.note,
        service_mode: input.service_mode ?? 'TAKEAWAY',
        table_id: input.table_id ?? null,
        table_name_snapshot: '',
        client_save_key: input.client_save_key,
        created_at: '2026-12-16T08:00:00Z',
        updated_at: '2026-12-16T08:01:00Z',
        lines,
      };
      orders.set(orderId, saved);
      return saved;
    }),
    listUnpaidOrders: vi.fn(async () => []),
    getOrderDetail: vi.fn(async (orderId: string) => {
      const found = orders.get(orderId);
      if (!found) throw new Error(`Missing ${orderId}`);
      return found;
    }),
    confirmCashPayment: vi.fn(async (input) => ({
      payment_id: 'pay-loyalty-1',
      order_id: input.order_id,
      order_revision: input.expected_revision + 1,
      amount_vnd: input.tendered_vnd === 0 ? 0 : 70000,
      tendered_vnd: input.tendered_vnd,
      change_vnd: 0,
      ledger_event_id: 'evt-loyalty-1',
      outbox_status: 'PENDING_SYNC',
    })),
    ...overrides,
  };
}

function createFakeLoyaltyService(options: {
  rules?: LoyaltyRuleDto | null;
  ruleStatus?: LoyaltyRuleStateDto['status'];
  customers?: LoyaltyCustomerDto[];
  syncStatus?: LoyaltySyncStatusDto;
  subtotalVnd?: number;
  memberCard?: LoyaltyMemberCardDto;
} = {}): LoyaltyServicePort {
  const rules = options.rules === undefined ? STANDARD_RULES : options.rules;
  const customers = new Map<string, LoyaltyCustomerDto>();
  const byId = new Map<string, LoyaltyCustomerDto>();

  const seedList = options.customers ?? [
    {
      customer_id: 'cust-sample-a',
      display_name: 'Khách mẫu A',
      phone_masked: '09•• ••• 123',
      balance: 120,
      cloud_confirmed: true,
    },
  ];
  for (const cust of seedList) {
    customers.set('0900000123', cust);
    byId.set(cust.customer_id, cust);
  }

  let attachedCustomerId: string | null = null;
  let currentRevision = 1;
  const subtotalVnd = options.subtotalVnd ?? 30000;

  return {
    getRules: vi.fn(async (): Promise<LoyaltyRuleStateDto> => ({ status: options.ruleStatus ?? (rules ? 'active' : 'not_configured'), rule: rules })),
    lookupCustomer: vi.fn(async (phone: string) => customers.get(phone) ?? null),
    createCustomer: vi.fn(async (phone: string, displayName?: string | null) => {
      const created: LoyaltyCustomerDto = {
        customer_id: 'cust-created-1',
        display_name: displayName?.trim() || null,
        phone_masked: `0${phone.slice(1, 2)}•• ••• ${phone.slice(-3)}`,
        balance: 0,
        cloud_confirmed: false,
      };
      customers.set(phone, created);
      byId.set(created.customer_id, created);
      return created;
    }),
    attachCustomer: vi.fn(async (orderId: string, customerId: string | null) => {
      attachedCustomerId = customerId;
      return {
        order_id: orderId,
        customer_id: customerId,
        redeem_points: 0,
        redeem_value_vnd: 0,
        discount_label: null,
        order_revision: currentRevision,
        total_vnd: subtotalVnd,
      };
    }),
    setRedeem: vi.fn(async (orderId: string, points: number): Promise<LoyaltyOrderSelectionDto> => {
      if (!rules) {
        throw new LoyaltyStorageError('ValidationFailed', 'Chưa cấu hình quy tắc tích điểm');
      }
      const customer = attachedCustomerId ? byId.get(attachedCustomerId) : null;
      if (!customer) {
        throw new LoyaltyStorageError('ValidationFailed', 'Chưa gắn khách tích điểm');
      }
      if (points > 0 && points < rules.min_redeem_points) {
        throw new LoyaltyStorageError('ValidationFailed', 'Chưa đủ số điểm đổi tối thiểu');
      }
      if (points > customer.balance) {
        throw new LoyaltyStorageError('ValidationFailed', 'Số điểm không đủ');
      }
      const redeemValue = points * rules.point_value_vnd;
      if (redeemValue > subtotalVnd) {
        throw new LoyaltyStorageError('ValidationFailed', 'Điểm vượt giới hạn giảm giá');
      }
      currentRevision += 1;
      return {
        order_id: orderId,
        customer_id: attachedCustomerId,
        redeem_points: points,
        redeem_value_vnd: redeemValue,
        discount_label: points > 0 ? 'Đổi điểm' : null,
        order_revision: currentRevision,
        total_vnd: subtotalVnd - redeemValue,
      };
    }),
    getMemberCard: vi.fn(
      async (customerId: string): Promise<LoyaltyMemberCardDto> =>
        options.memberCard ?? {
          customer: byId.get(customerId) ?? seedList[0],
          entries: [
            {
              kind: 'EARN',
              points: 15,
              order_id: 'ORD-0012',
              occurred_at_epoch: 1765800000,
              sync_status: 'ACKNOWLEDGED',
            },
            {
              kind: 'REDEEM',
              points: -20,
              order_id: 'ORD-0008',
              occurred_at_epoch: 1765700000,
              sync_status: 'PENDING',
            },
          ],
        },
    ),
    getSyncStatus: vi.fn(
      async (): Promise<LoyaltySyncStatusDto> =>
        options.syncStatus ?? {
          pending: 0,
          acknowledged: 2,
          rejected: 0,
          needs_reconciliation: 0,
          rules_configured: rules !== null,
        },
    ),
  };
}

describe('BrewPOS Loyalty Checkout & 0 VND Receipt Integration', () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'get_catalog_snapshot') {
        return buildSqliteCatalogResponse();
      }
      if (cmd === 'list_unpaid_orders') {
        return { available: true, orders: [], error: null };
      }
      throw new Error(`Unexpected command ${cmd}`);
    });
    setActiveSession({
      session_token: 'test-session-token',
      staff_id: 'thungan01',
      display_name: 'Thu ngân mẫu',
      role: 'STAFF',
    });
  });

  afterEach(() => {
    setActiveSession(null);
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.clearAllMocks();
  });

  it('invokes exact Tauri loyalty commands with sessionToken', async () => {
    const mockInvoke = vi.mocked(invoke);
    mockInvoke.mockImplementation(async (cmd: string) => {
      switch (cmd) {
        case 'loyalty_get_rules':
          return { status: 'active', rule: STANDARD_RULES };
        case 'loyalty_lookup_customer':
          return {
            customer_id: 'c1',
            display_name: 'Khách mẫu A',
            phone_masked: '09•• ••• 123',
            balance: 80,
            cloud_confirmed: true,
          };
        case 'loyalty_create_customer':
          return {
            customer_id: 'c2',
            display_name: null,
            phone_masked: '09•• ••• 888',
            balance: 0,
            cloud_confirmed: false,
          };
        case 'loyalty_attach_customer':
        case 'loyalty_set_redeem':
          return {
            order_id: 'ord-1',
            customer_id: 'c1',
            redeem_points: 60,
            redeem_value_vnd: 30000,
            discount_label: 'Đổi điểm',
            order_revision: 2,
            total_vnd: 0,
          };
        case 'loyalty_member_card':
          return {
            customer: {
              customer_id: 'c1',
              display_name: 'Khách mẫu A',
              phone_masked: '09•• ••• 123',
              balance: 80,
              cloud_confirmed: true,
            },
            entries: [],
          };
        case 'loyalty_sync_status':
          return {
            pending: 1,
            acknowledged: 2,
            rejected: 0,
            needs_reconciliation: 0,
            rules_configured: true,
          };
        default:
          throw new Error(`Unexpected command ${cmd}`);
      }
    });

    await expect(sqliteLoyaltyService.getRules()).resolves.toEqual({ status: 'active', rule: STANDARD_RULES });
    await sqliteLoyaltyService.lookupCustomer('0900000123');
    await sqliteLoyaltyService.createCustomer('0900000888', '  ');
    await sqliteLoyaltyService.attachCustomer('ord-1', 'c1');
    await sqliteLoyaltyService.setRedeem('ord-1', 60);
    await sqliteLoyaltyService.getMemberCard('c1');
    await sqliteLoyaltyService.getSyncStatus();

    expect(mockInvoke).toHaveBeenCalledWith('loyalty_get_rules', {
      sessionToken: 'test-session-token',
    });
    expect(mockInvoke).toHaveBeenCalledWith('loyalty_lookup_customer', {
      sessionToken: 'test-session-token',
      phone: '0900000123',
    });
    expect(mockInvoke).toHaveBeenCalledWith('loyalty_create_customer', {
      sessionToken: 'test-session-token',
      phone: '0900000888',
      displayName: null,
    });
    expect(mockInvoke).toHaveBeenCalledWith('loyalty_attach_customer', {
      sessionToken: 'test-session-token',
      orderId: 'ord-1',
      customerId: 'c1',
    });
    expect(mockInvoke).toHaveBeenCalledWith('loyalty_set_redeem', {
      sessionToken: 'test-session-token',
      orderId: 'ord-1',
      points: 60,
    });
    expect(mockInvoke).toHaveBeenCalledWith('loyalty_member_card', {
      sessionToken: 'test-session-token',
      customerId: 'c1',
    });
    expect(mockInvoke).toHaveBeenCalledWith('loyalty_sync_status', {
      sessionToken: 'test-session-token',
    });
  });

  it('asks loyalty prompt and continues normal cash checkout when customer declines', async () => {
    const loyaltyService = createFakeLoyaltyService();
    const orderService = createFakeOrderService();

    render(
      <POSShellPage
        demoCartSeed="tc07"
        loyaltyService={loyaltyService}
        orderService={orderService}
      />,
    );
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(70\.000/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Khách có muốn tích điểm không?')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Không, thanh toán luôn' }));
    expect(loyaltyService.lookupCustomer).not.toHaveBeenCalled();
    expect(loyaltyService.attachCustomer).not.toHaveBeenCalled();

    const tenderInput = await within(dialog).findByLabelText('Tiền khách đưa (VND)');
    fireEvent.change(tenderInput, { target: { value: '100000' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận thanh toán' }));
    });
    expect(orderService.confirmCashPayment).toHaveBeenCalledWith(
      expect.objectContaining({ tendered_vnd: 100000 }),
    );
  });

  it('validates invalid phone format immediately and supports creating new customer with optional name', async () => {
    const loyaltyService = createFakeLoyaltyService();
    const orderService = createFakeOrderService();

    render(
      <POSShellPage
        demoCartSeed="single"
        loyaltyService={loyaltyService}
        orderService={orderService}
      />,
    );
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(30\.000/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Có, nhập số điện thoại' }));

    expect(
      within(dialog).getByText(/SQLite cục bộ/i),
    ).toBeInTheDocument();

    const phoneInput = within(dialog).getByLabelText(/Số điện thoại khách hàng/);
    fireEvent.change(phoneInput, { target: { value: '09123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tra cứu' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/10 chữ số/);
    expect(loyaltyService.lookupCustomer).not.toHaveBeenCalled();

    fireEvent.change(phoneInput, { target: { value: '09abc' } });
    expect(within(dialog).getByRole('alert')).toBeInTheDocument();

    // Not found -> create new customer without mandatory display name
    fireEvent.change(phoneInput, { target: { value: '0900000999' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Tra cứu' }));
    });
    expect(await within(dialog).findByText('Chưa có hồ sơ trên máy quầy')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole('button', { name: /Tạo hồ sơ & gắn vào đơn/ }),
      );
    });
    expect(loyaltyService.createCustomer).toHaveBeenCalledWith('0900000999', null);
    expect(loyaltyService.attachCustomer).toHaveBeenCalled();
  });

  it('allows the cashier to clear previously applied points when the rule is withdrawn', () => {
    const onClearRedeem = vi.fn(async () => {});
    render(<LoyaltyRedeemControl variant="dialog" rules={null}
      customer={{ customer_id: 'sample', display_name: null, phone_masked: '•••', balance: 80, cloud_confirmed: true }}
      selection={{ order_id: 'test-order', customer_id: 'sample', redeem_points: 60, redeem_value_vnd: 30000,
        discount_label: 'Đổi điểm', order_revision: 2, total_vnd: 0 }}
      onApplyRedeem={vi.fn()} onClearRedeem={onClearRedeem} />);
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ đổi điểm' }));
    expect(onClearRedeem).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Áp dụng điểm' })).not.toBeInTheDocument();
  });

  it.each([
    ['not_configured', null, 'Chưa cài quy tắc tích điểm. Quản trị viên vào Quản trị → Tích điểm.'],
    ['unsupported', null, 'Cloud chưa được cập nhật tính năng tích điểm.'],
    ['offline', null, 'Mất kết nối Cloud. Máy chưa có quy tắc tích điểm đã lưu.'],
    ['offline', STANDARD_RULES, 'Mất kết nối Cloud, đang dùng quy tắc đã lưu.'],
  ] as const)('shows rule status %s and permits checkout', async (ruleStatus, rules, message) => {
    const loyaltyService = createFakeLoyaltyService({ rules, ruleStatus });
    const orderService = createFakeOrderService();

    render(
      <POSShellPage
        demoCartSeed="tc07"
        loyaltyService={loyaltyService}
        orderService={orderService}
      />,
    );
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(70\.000/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(message)).toBeVisible();
    if (rules) {
      expect(within(dialog).getByText('Khách có muốn tích điểm không?')).toBeVisible();
      fireEvent.click(within(dialog).getByRole('button', { name: /Không, thanh toán luôn/ }));
    }
    expect(await screen.findByLabelText('Tiền khách đưa (VND)')).toBeInTheDocument();
  });

  it('shows error when customer has insufficient points or below min redeem', async () => {
    const loyaltyService = createFakeLoyaltyService({
      customers: [
        {
          customer_id: 'cust-low',
          display_name: 'Khách ít điểm',
          phone_masked: '09•• ••• 123',
          balance: 10,
          cloud_confirmed: true,
        },
      ],
    });
    const orderService = createFakeOrderService();

    render(
      <POSShellPage
        demoCartSeed="single"
        loyaltyService={loyaltyService}
        orderService={orderService}
      />,
    );
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(30\.000/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Có, nhập số điện thoại' }));
    fireEvent.change(within(dialog).getByLabelText(/Số điện thoại khách hàng/), {
      target: { value: '0900000123' },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Tra cứu' }));
    });
    expect(within(dialog).getByText('09•• ••• 123')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Đúng khách/ }));
    });

    expect(
      within(dialog).getByText(/cần tối thiểu 20 điểm để đổi/i),
    ).toBeInTheDocument();

    // Now test backend error when customer has balance >= 20 but tries redeeming more than balance
    const richLoyalty = createFakeLoyaltyService({
      customers: [
        {
          customer_id: 'cust-40',
          display_name: 'Khách 40 điểm',
          phone_masked: '09•• ••• 123',
          balance: 40,
          cloud_confirmed: true,
        },
      ],
    });
    const view2 = render(
      <POSShellPage
        demoCartSeed="single"
        loyaltyService={richLoyalty}
        orderService={createFakeOrderService()}
      />,
    );
    await waitFor(() => expect(richLoyalty.getRules).toHaveBeenCalled());
    const payButtons = view2.getAllByRole('button', { name: /Thanh toán \(30\.000/ });
    fireEvent.click(payButtons[payButtons.length - 1]);
    const dialogs = screen.getAllByRole('dialog');
    const dialog2 = dialogs[dialogs.length - 1];
    fireEvent.click(within(dialog2).getByRole('button', { name: 'Có, nhập số điện thoại' }));
    fireEvent.change(within(dialog2).getByLabelText(/Số điện thoại khách hàng/), {
      target: { value: '0900000123' },
    });
    await act(async () => {
      fireEvent.click(within(dialog2).getByRole('button', { name: 'Tra cứu' }));
    });
    await act(async () => {
      fireEvent.click(within(dialog2).getByRole('button', { name: /Đúng khách/ }));
    });
    const redeemInput2 = within(dialog2).getByLabelText('Số điểm muốn dùng');
    fireEvent.change(redeemInput2, { target: { value: '60' } });
    await act(async () => {
      fireEvent.click(within(dialog2).getByRole('button', { name: 'Áp dụng điểm' }));
    });
    expect(await within(dialog2).findByText('Số điểm không đủ')).toBeInTheDocument();
    expect(redeemInput2).toHaveValue('60');
  });

  it('completes 0 VND full-point order, blocks double-click, retries with same idempotency_key, shows pending sync and truthful receipt', async () => {
    let resolveConfirm!: (value: {
      payment_id: string;
      order_id: string;
      order_revision: number;
      amount_vnd: number;
      tendered_vnd: number;
      change_vnd: number;
      ledger_event_id: string;
      outbox_status: string;
    }) => void;

    const confirmCashPayment = vi
      .fn()
      .mockRejectedValueOnce(new Error('SQLITE_BUSY simulated'))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveConfirm = resolve;
          }),
      );

    const loyaltyService = createFakeLoyaltyService({ subtotalVnd: 30000 });
    const orderService = createFakeOrderService({ confirmCashPayment });

    render(
      <POSShellPage
        demoCartSeed="single"
        loyaltyService={loyaltyService}
        orderService={orderService}
      />,
    );
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(30\.000/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Có, nhập số điện thoại' }));
    fireEvent.change(within(dialog).getByLabelText(/Số điện thoại khách hàng/), {
      target: { value: '0900000123' },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Tra cứu' }));
    });
    expect(within(dialog).getByText('Khách mẫu A')).toBeInTheDocument();
    expect(within(dialog).getByText('09•• ••• 123')).toBeInTheDocument();
    expect(within(dialog).getByText('120 điểm')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Đúng khách/ }));
    });

    const redeemInput = within(dialog).getByLabelText('Số điểm muốn dùng');
    fireEvent.change(redeemInput, { target: { value: '60' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Áp dụng điểm' }));
    });

    // Zero total branch: no cash tender input, no QR radio, primary CTA is Chốt đơn 0 ₫ (trả bằng điểm)
    expect(within(dialog).queryByLabelText('Tiền khách đưa (VND)')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: /Chuyển khoản QR/ })).not.toBeInTheDocument();
    const zeroBtn = within(dialog).getByRole('button', {
      name: 'Chốt đơn 0 ₫ (trả bằng điểm)',
    });

    // Attempt 1 fails -> keeps order, does NOT show Đã chốt
    await act(async () => {
      fireEvent.click(zeroBtn);
    });
    expect(await within(dialog).findByText('SQLITE_BUSY simulated')).toBeInTheDocument();
    expect(within(dialog).queryByText('Đã chốt')).not.toBeInTheDocument();
    const firstCallArg = confirmCashPayment.mock.calls[0][0];
    expect(firstCallArg).toMatchObject({
      tendered_vnd: 0,
      expected_revision: 2,
    });

    // Attempt 2: rapid double click -> calls only once and uses the SAME idempotency_key
    fireEvent.click(zeroBtn);
    fireEvent.click(zeroBtn);
    await waitFor(() => expect(confirmCashPayment).toHaveBeenCalledTimes(2));
    const secondCallArg = confirmCashPayment.mock.calls[1][0];
    expect(secondCallArg.idempotency_key).toBe(firstCallArg.idempotency_key);
    expect(secondCallArg.tendered_vnd).toBe(0);
    expect(secondCallArg.expected_revision).toBe(2);

    // Not resolved yet -> must NOT show Đã chốt
    expect(screen.queryByRole('heading', { name: /Đã chốt/ })).not.toBeInTheDocument();

    await act(async () => {
      resolveConfirm({
        payment_id: 'evt-zero-1',
        order_id: firstCallArg.order_id,
        order_revision: 3,
        amount_vnd: 0,
        tendered_vnd: 0,
        change_vnd: 0,
        ledger_event_id: 'evt-zero-1',
        outbox_status: 'PENDING_SYNC',
      });
    });

    expect(
      await screen.findByRole('heading', { name: 'Đã chốt đơn 0 ₫ (trả bằng điểm)' }),
    ).toBeInTheDocument();
    const receipt = screen.getByRole('region', { name: /Hóa đơn/ });
    expect(within(receipt).getByText('Chờ đồng bộ lên Cloud')).toBeInTheDocument();
    expect(within(receipt).getByText('Tạm tính')).toBeInTheDocument();
    expect(
      within(receipt).getAllByText('30.000\u00A0₫', { normalizer: (s) => s }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(within(receipt).getByText('Đổi điểm (60 điểm)')).toBeInTheDocument();
    expect(
      within(receipt).getByText('−30.000\u00A0₫', { normalizer: (s) => s }),
    ).toBeInTheDocument();
    expect(within(receipt).getByText('Khách trả')).toBeInTheDocument();
    expect(
      within(receipt).getByText('0\u00A0₫', { normalizer: (s) => s }),
    ).toBeInTheDocument();
    expect(within(receipt).getByText('Chưa tạo lệnh in (print_job)')).toBeInTheDocument();
    expect(within(receipt).queryByText('Đã in')).not.toBeInTheDocument();
  });

  it('keeps Cash/SePay QR flow when remaining balance > 0 and only confirms QR from backend', async () => {
    const loyaltyService = createFakeLoyaltyService({ subtotalVnd: 70000 });
    const verifySepayQrPayment = vi.fn(async () => ({
      status: 'PENDING' as const,
      message: 'Chưa thấy giao dịch trên SePay.',
      matched_reference: null,
      observed_amount_vnd: null,
      payment: null,
    }));
    const orderService = createFakeOrderService({ verifySepayQrPayment });

    render(
      <POSShellPage
        demoCartSeed="tc07"
        loyaltyService={loyaltyService}
        orderService={orderService}
        sepayStatusOverride={{
          configured: true,
          enabled: true,
          account_number: '668885555',
          token_hint: '••••7890',
        }}
      />,
    );
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(70\.000/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Có, nhập số điện thoại' }));
    fireEvent.change(within(dialog).getByLabelText(/Số điện thoại khách hàng/), {
      target: { value: '0900000123' },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Tra cứu' }));
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Đúng khách/ }));
    });
    fireEvent.change(within(dialog).getByLabelText('Số điểm muốn dùng'), {
      target: { value: '40' },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Áp dụng điểm' }));
    });

    // Remaining due = 50.000 ₫ -> Cash and QR options still active
    expect(
      within(dialog).getByText('50.000\u00A0₫', { normalizer: (s) => s }),
    ).toBeInTheDocument();
    const qrRadio = within(dialog).getByRole('radio', { name: /Chuyển khoản QR/ });
    expect(qrRadio).toBeEnabled();
    await act(async () => {
      fireEvent.click(qrRadio);
    });
    expect(within(dialog).queryByRole('heading', { name: 'Thanh toán thành công' })).not.toBeInTheDocument();
  });

  it('shows honest offline/pending loyalty sync badge, opens dark Member Card, and respects Vietnamese IME + Esc', async () => {
    const loyaltyService = createFakeLoyaltyService({
      syncStatus: {
        pending: 3,
        acknowledged: 5,
        rejected: 0,
        needs_reconciliation: 0,
        rules_configured: true,
      },
    });

    render(
      <POSShellPage
        demoCartSeed="single"
        loyaltyService={loyaltyService}
        orderService={createFakeOrderService()}
      />,
    );
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');
    expect(await screen.findByText('Điểm: Chờ 3 đồng bộ')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(30\.000/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Có, nhập số điện thoại' }));

    const phoneInput = within(dialog).getByLabelText(/Số điện thoại khách hàng/);
    // IME composition should prevent Enter from triggering lookup prematurely
    fireEvent.compositionStart(phoneInput);
    fireEvent.change(phoneInput, { target: { value: '0900000123' } });
    fireEvent.keyDown(phoneInput, { key: 'Enter', keyCode: 229 });
    expect(loyaltyService.lookupCustomer).not.toHaveBeenCalled();

    fireEvent.compositionEnd(phoneInput);
    await act(async () => {
      fireEvent.keyDown(phoneInput, { key: 'Enter' });
    });
    expect(loyaltyService.lookupCustomer).toHaveBeenCalledWith('0900000123');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Thẻ thành viên' }));
    expect(await screen.findByText('Thẻ thành viên BrewPOS')).toBeInTheDocument();
    // The dialog title renders before the member card finishes loading, so wait for the history row.
    expect(await screen.findByText('Tích điểm')).toBeInTheDocument();
    expect(screen.getByText('+15 điểm')).toBeInTheDocument();

    // Esc closes MemberCardDialog cleanly
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByText('Thẻ thành viên BrewPOS')).not.toBeInTheDocument(),
    );
  });

  it('reopens sample 0 VND receipt from SalesHistoryDialog and handles missing historical points honestly', async () => {
    const summary: SalesHistorySummaryDto = {
      today_gross_sales_vnd: 0,
      today_refunds_vnd: 0,
      today_net_sales_vnd: 0,
      today_order_count: 0,
      all_time_net_sales_vnd: 0,
      recent_orders: [
        {
          order_id: 'ord-hist-01',
          order_code: 'ORD-0030',
          status: 'PAID',
          total_quantity: 1,
          total_vnd: 0,
          refunded_vnd: 0,
          payment_method: 'LOYALTY_POINTS',
          paid_at: '2026-12-16T09:00:00Z',
          service_mode: 'TAKEAWAY',
        },
        {
          order_id: 'ord-hist-02',
          order_code: 'ORD-0031',
          status: 'PAID',
          total_quantity: 1,
          total_vnd: 0,
          refunded_vnd: 0,
          payment_method: 'LOYALTY_POINTS',
          paid_at: '2026-12-16T09:10:00Z',
          service_mode: 'TAKEAWAY',
        },
      ],
    };

    const orderDetailLoader = vi.fn(async (orderId: string): Promise<OrderDetailDto> => {
      if (orderId === 'ord-hist-01') {
        return {
          order_id: 'ord-hist-01',
          order_code: 'ORD-0030',
          status: 'PAID',
          revision: 3,
          currency: 'VND',
          line_count: 1,
          total_quantity: 1,
          subtotal_vnd: 30000,
          discount_vnd: 30000,
          total_vnd: 0,
          note: '',
          service_mode: 'TAKEAWAY',
          table_id: null,
          table_name_snapshot: '',
          client_save_key: null,
          created_at: '2026-12-16T09:00:00Z',
          updated_at: '2026-12-16T09:00:00Z',
          lines: [
            {
              order_line_id: 'l1',
              line_seq: 1,
              product_id: 'coffee_01',
              product_name_snapshot: 'Đen đá',
              image_src_snapshot: '',
              base_price_snapshot_vnd: 30000,
              size_id_snapshot: null,
              size_label_snapshot: null,
              size_adjustment_snapshot_vnd: 0,
              modifier_total_snapshot_vnd: 0,
              unit_price_snapshot_vnd: 30000,
              quantity: 1,
              line_total_vnd: 30000,
              note: '',
              configuration_key: 'coffee_01',
              modifiers: [],
            },
          ],
          loyalty: {
            customer_id: 'cust-sample-a',
            display_name: 'Khách mẫu A',
            phone_masked: '09•• ••• 123',
            redeem_points: 60,
            redeem_value_vnd: 30000,
          },
        };
      }
      return {
        order_id: 'ord-hist-02',
        order_code: 'ORD-0031',
        status: 'PAID',
        revision: 3,
        currency: 'VND',
        line_count: 1,
        total_quantity: 1,
        subtotal_vnd: 30000,
        discount_vnd: 30000,
        total_vnd: 0,
        note: '',
        service_mode: 'TAKEAWAY',
        table_id: null,
        table_name_snapshot: '',
        client_save_key: null,
        created_at: '2026-12-16T09:10:00Z',
        updated_at: '2026-12-16T09:10:00Z',
        lines: [],
      };
    });

    render(
      <SalesHistoryDialog
        open
        isAdmin
        onClose={() => {}}
        demoSummary={summary}
        orderDetailLoader={orderDetailLoader}
      />,
    );

    expect(screen.getAllByText('Trả hết bằng điểm')).toHaveLength(2);
    const viewButtons = screen.getAllByRole('button', { name: 'Xem hóa đơn' });
    await act(async () => {
      fireEvent.click(viewButtons[0]);
    });

    expect(await screen.findByText('Đổi điểm (60 điểm)')).toBeInTheDocument();
    expect(screen.getByText('−30.000\u00A0₫', { normalizer: (s) => s })).toBeInTheDocument();
    expect(screen.getByText('Khách trả')).toBeInTheDocument();
    expect(screen.getByText('Chưa tạo lệnh in (print_job)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Quay lại danh sách' }));
    const viewButtonsAfter = screen.getAllByRole('button', { name: 'Xem hóa đơn' });
    await act(async () => {
      fireEvent.click(viewButtonsAfter[1]);
    });

    expect(await screen.findByText('Thiếu dữ liệu điểm lịch sử từ SQLite')).toBeInTheDocument();
    expect(screen.queryByText(/60 điểm/)).not.toBeInTheDocument();
  });
});

export { DEFAULT_STORE_SETTINGS };
