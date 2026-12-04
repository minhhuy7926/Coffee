import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photodataMenu, type CatalogSnapshotResponseDto } from '../../data/menu';
import { calculateCartTotal, createSeededDemoCart } from '../../domain/cart';
import { DEFAULT_STORE_SETTINGS } from '../../data/settings/storeSettings';
import { POSShellPage, type OrderServicePort } from '../../pages/POSShellPage';
import { CheckoutDialog, type CheckoutSuccessResult } from './CheckoutDialog';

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

describe('BrewPOS Cash Checkout UI & SQLite Payment Integration', () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('opens cash checkout for 70.000 VND cart, computes 30.000 VND change for 100.000 VND & supports Vừa đủ', async () => {
    render(<POSShellPage demoCartSeed="tc07" />);
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    const orderPanel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
    const checkoutCta = within(orderPanel).getByRole('button', {
      name: /Thanh toán \(70\.000/,
    });
    expect(checkoutCta).toBeEnabled();

    fireEvent.click(checkoutCta);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Thanh toán' })).toBeInTheDocument();
    expect(
      within(dialog).getByText('70.000\u00A0₫', { normalizer: (s) => s }),
    ).toBeInTheDocument();

    const qrRadio = within(dialog).getByRole('radio', { name: /Chuyển khoản QR/ });
    expect(qrRadio).toBeEnabled();

    const tenderInput = within(dialog).getByLabelText('Tiền khách đưa (VND)');
    fireEvent.change(tenderInput, { target: { value: '100000' } });
    expect(
      within(dialog).getByText('30.000\u00A0₫', { normalizer: (s) => s }),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Vừa đủ' }));
    expect(tenderInput).toHaveValue('70000');
    expect(
      within(dialog).getByText('0\u00A0₫', { normalizer: (s) => s }),
    ).toBeInTheDocument();
  });

  it('blocks confirmation on insufficient tender and invalid/negative/decimal/overflow inputs', async () => {
    render(<POSShellPage demoCartSeed="tc07" />);
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(70\.000/ }));
    const dialog = screen.getByRole('dialog');
    const tenderInput = within(dialog).getByLabelText('Tiền khách đưa (VND)');
    const confirmBtn = within(dialog).getByRole('button', {
      name: 'Xác nhận thanh toán',
    });

    expect(confirmBtn).toBeDisabled();

    fireEvent.change(tenderInput, { target: { value: '50000' } });
    expect(within(dialog).getByText('Khách đưa chưa đủ tiền')).toBeInTheDocument();
    expect(within(dialog).getByText(/Thiếu 20\.000/)).toBeInTheDocument();
    expect(confirmBtn).toBeDisabled();

    for (const invalidVal of ['abc', '-50000', '70000.5', '100,000', '0.500', '9007199254740992']) {
      fireEvent.change(tenderInput, { target: { value: invalidVal } });
      expect(within(dialog).getByRole('alert')).toBeInTheDocument();
      expect(confirmBtn).toBeDisabled();
    }
  });

  it('prevents duplicate submission on rapid clicks and displays real payment confirmation', async () => {
    let resolvePayment!: (res: CheckoutSuccessResult) => void;
    const confirmSpy = vi.fn(
      () =>
        new Promise<CheckoutSuccessResult>((resolve) => {
          resolvePayment = resolve;
        }),
    );

    const tc07Cart = createSeededDemoCart('tc07');
    const totals = calculateCartTotal(tc07Cart.lines, tc07Cart.discount);

    render(
      <CheckoutDialog
        open
        cartOrderCode="ORD-0001"
        totals={totals}
        onClose={() => {}}
        onConfirmCashPayment={confirmSpy}
      />,
    );

    const tenderInput = screen.getByLabelText('Tiền khách đưa (VND)');
    fireEvent.change(tenderInput, { target: { value: '100.000' } });

    const confirmBtn = screen.getByRole('button', { name: 'Xác nhận thanh toán' });
    expect(confirmBtn).toBeEnabled();

    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith(100000);

    await act(async () => {
      resolvePayment({
        orderCode: 'ORD-0001',
        paymentId: 'pay-001',
        amountVnd: 70000,
        tenderedVnd: 100000,
        changeVnd: 30000,
      });
    });

    expect(screen.getByRole('heading', { name: 'Thanh toán thành công' })).toBeInTheDocument();
    expect(screen.getByText('Tiền thừa trả khách')).toBeInTheDocument();
    expect(
      screen.getByText('30.000\u00A0₫', { normalizer: (s) => s }),
    ).toBeInTheDocument();
  });

  it('requires Admin statement review before confirming QR and reports automatic bill dispatch', async () => {
    const cart = createSeededDemoCart('tc07');
    const totals = calculateCartTotal(cart.lines, cart.discount);
    const storeSettings = {
      ...DEFAULT_STORE_SETTINGS,
      bankAccountNumber: '123456789',
      bankAccountName: 'BREWPOS TEST',
    };
    const confirmQr = vi.fn(async (): Promise<CheckoutSuccessResult> => ({
      orderCode: 'ORD-QR-1',
      paymentId: 'pay-qr-1',
      method: 'BANK_TRANSFER_QR',
      amountVnd: totals.totalVnd,
      tenderedVnd: totals.totalVnd,
      changeVnd: 0,
      printStatus: 'PRINTED',
    }));
    const staffView = render(
      <CheckoutDialog open cartOrderCode="ORD-QR-1" totals={totals}
        storeSettings={storeSettings} operatorRole="STAFF" onClose={() => {}}
        onConfirmQrPayment={confirmQr} />,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Chuyển khoản QR/ }));
    expect(screen.getByText('Cần quản trị viên xác nhận')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận đã nhận chuyển khoản' })).toBeDisabled();
    staffView.unmount();

    render(
      <CheckoutDialog open cartOrderCode="ORD-QR-1" totals={totals}
        storeSettings={storeSettings} operatorRole="ADMIN" onClose={() => {}}
        onConfirmQrPayment={confirmQr} />,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Chuyển khoản QR/ }));
    const confirmButton = screen.getByRole('button', { name: 'Xác nhận đã nhận chuyển khoản' });
    expect(confirmButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Mã giao dịch trên sao kê/), {
      target: { value: 'BANK-TX-001' },
    });
    expect(confirmButton).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đã đối chiếu đúng giao dịch/ }));
    expect(confirmButton).toBeEnabled();
    await act(async () => fireEvent.click(confirmButton));
    expect(confirmQr).toHaveBeenCalledWith('BANK-TX-001');
    expect(await screen.findByText('Đã gửi lệnh in bill')).toBeInTheDocument();
  });

  it('saves unsaved cart and confirms cash payment via OrderServicePort, then clears cart for next customer', async () => {
    const saveOrder = vi.fn(async () => ({
      order_id: 'ord-pay-1',
      order_code: 'ORD-0099',
      status: 'OPEN' as const,
      revision: 1,
      currency: 'VND',
      line_count: 2,
      total_quantity: 3,
      subtotal_vnd: 70000,
      discount_vnd: 0,
      total_vnd: 70000,
      note: '',
      client_save_key: 'k1',
      created_at: '2026-12-01T08:00:00Z',
      updated_at: '2026-12-01T08:00:00Z',
      lines: [],
    }));
    const confirmCashPayment = vi.fn(async () => ({
      payment_id: 'pay-99',
      order_id: 'ord-pay-1',
      order_revision: 2,
      amount_vnd: 70000,
      tendered_vnd: 100000,
      change_vnd: 30000,
      ledger_event_id: 'led-99',
      outbox_status: 'PENDING',
    }));
    const orderService: OrderServicePort = {
      saveOrder,
      listUnpaidOrders: vi.fn(async () => []),
      getOrderDetail: vi.fn(async () => {
        throw new Error('unused');
      }),
      confirmCashPayment,
    };

    render(<POSShellPage demoCartSeed="tc07" orderService={orderService} />);
    await screen.findByText('Lưu trên máy · 10 nhóm · 55 món');

    fireEvent.click(screen.getByRole('button', { name: /Thanh toán \(70\.000/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Tiền khách đưa (VND)'), {
      target: { value: '100000' },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận thanh toán' }));
    });

    expect(saveOrder).toHaveBeenCalledTimes(1);
    expect(confirmCashPayment).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('heading', { name: 'Thanh toán thành công' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Đơn tiếp theo' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Chưa có món trong đơn')).toBeInTheDocument();
  });

  it('auto-saves unsaved cart for unique VietQR order code and verifies real SePay transfer for STAFF', async () => {
    const tc07Cart = createSeededDemoCart('tc07');
    const totals = calculateCartTotal(tc07Cart.lines, tc07Cart.discount);
    const prepareQrOrder = vi.fn(async () => ({
      orderId: 'ord-qr-7',
      orderCode: 'ORD-0007',
      revision: 1,
      totalVnd: totals.totalVnd,
    }));
    const verifySepay = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'AMOUNT_MISMATCH',
        message: 'SePay ghi nhận 50.000 ₫ nhưng đơn cần 70.000 ₫.',
        observedAmountVnd: 50000,
      })
      .mockResolvedValueOnce({
        status: 'CONFIRMED',
        message: 'SePay đã xác nhận nhận đúng 70.000 ₫.',
        matchedReference: 'SEPAY:88001',
        observedAmountVnd: 70000,
        completedPayment: {
          orderCode: 'ORD-0007',
          paymentId: 'pay-sepay-7',
          method: 'BANK_TRANSFER_QR',
          amountVnd: 70000,
          tenderedVnd: 70000,
          changeVnd: 0,
          printStatus: 'PRINTED',
          printError: null,
          bankReference: 'SEPAY:88001',
          verificationSource: 'SEPAY',
        },
      });

    render(
      <CheckoutDialog
        open
        cartOrderCode="ĐƠN MỚI"
        totals={totals}
        operatorRole="STAFF"
        storeSettings={{ ...DEFAULT_STORE_SETTINGS, bankCode: 'MB', bankAccountNumber: '668885555' }}
        sepayStatus={{
          configured: true,
          enabled: true,
          account_number: '668885555',
          token_hint: '••••7890',
        }}
        onClose={() => {}}
        onPrepareQrOrder={prepareQrOrder}
        onVerifySepayQrPayment={verifySepay}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Chuyển khoản QR/ }));
    });

    expect(prepareQrOrder).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('TT ORD0007')).toBeInTheDocument();
    expect(screen.queryByText('TT ĐƠN MỚI')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Mã giao dịch trên sao kê/)).not.toBeInTheDocument();

    const checkNowBtn = screen.getByRole('button', { name: 'Kiểm tra ngay' });
    await waitFor(() => expect(checkNowBtn).toBeEnabled());
    await act(async () => {
      fireEvent.click(checkNowBtn);
    });
    expect(await screen.findByText('Số tiền chuyển khoản chưa khớp')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Thanh toán thành công' })).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Kiểm tra ngay' })).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra ngay' }));
    });
    expect(await screen.findByRole('heading', { name: 'Thanh toán thành công' })).toBeInTheDocument();
    expect(screen.getByText('SePay đã xác nhận chuyển khoản thật')).toBeInTheDocument();
    expect(screen.getByText(/SEPAY:88001/)).toBeInTheDocument();
    expect(screen.getByText('Đã gửi lệnh in bill')).toBeInTheDocument();
  });

  it('creates dynamic payOS VietQR and confirms real bank payment for STAFF without manual input', async () => {
    const tc07Cart = createSeededDemoCart('tc07');
    const totals = calculateCartTotal(tc07Cart.lines, tc07Cart.discount);
    const prepareQrOrder = vi.fn(async () => ({
      orderId: 'ord-qr-9',
      orderCode: 'ORD-0009',
      revision: 1,
      totalVnd: totals.totalVnd,
    }));
    const createPayosQrLink = vi.fn(async () => ({
      order_id: 'ord-qr-9',
      order_code: 'ORD-0009',
      payos_order_code: 1796200009,
      payment_link_id: 'plink-9',
      bin: '970422',
      account_number: '668885555',
      account_name: 'NGUYEN MINH HUY',
      amount_vnd: totals.totalVnd,
      description: 'CSK123 ORD0009',
      qr_code: '000201010212',
      checkout_url: 'https://pay.payos.vn/web/plink-9',
      expired_at: 9999999999,
    }));
    const verifyPayos = vi.fn(async () => ({
      status: 'CONFIRMED' as const,
      message: 'payOS đã xác nhận nhận đúng 70.000 ₫.',
      matchedReference: 'PAYOS:1796200009:FT999',
      observedAmountVnd: 70000,
      completedPayment: {
        orderCode: 'ORD-0009',
        paymentId: 'pay-payos-9',
        method: 'BANK_TRANSFER_QR' as const,
        amountVnd: 70000,
        tenderedVnd: 70000,
        changeVnd: 0,
        printStatus: 'PRINTED',
        printError: null,
        bankReference: 'PAYOS:1796200009:FT999',
        verificationSource: 'PAYOS' as const,
      },
    }));

    render(
      <CheckoutDialog
        open
        cartOrderCode="ĐƠN MỚI"
        totals={totals}
        operatorRole="STAFF"
        payosStatus={{
          configured: true,
          enabled: true,
          client_id_hint: '••••1234',
          api_key_hint: '••••5678',
          checksum_key_hint: '••••cdef',
        }}
        onClose={() => {}}
        onPrepareQrOrder={prepareQrOrder}
        onCreatePayosQrLink={createPayosQrLink}
        onVerifyPayosQrPayment={verifyPayos}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Chuyển khoản QR/ }));
    });

    expect(prepareQrOrder).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('CSK123 ORD0009')).toBeInTheDocument();
    expect(createPayosQrLink).toHaveBeenCalledTimes(1);

    const checkNowBtn = screen.getByRole('button', { name: 'Kiểm tra ngay' });
    await waitFor(() => expect(checkNowBtn).toBeEnabled());
    await act(async () => {
      fireEvent.click(checkNowBtn);
    });

    expect(verifyPayos).toHaveBeenCalledWith(
      { orderId: 'ord-qr-9', orderCode: 'ORD-0009', revision: 1, totalVnd: 70000 },
      1796200009,
    );
    expect(await screen.findByRole('heading', { name: 'Thanh toán thành công' })).toBeInTheDocument();
    expect(screen.getByText('payOS đã xác nhận chuyển khoản thật')).toBeInTheDocument();
    expect(screen.getByText(/PAYOS:1796200009:FT999/)).toBeInTheDocument();
  });
});
