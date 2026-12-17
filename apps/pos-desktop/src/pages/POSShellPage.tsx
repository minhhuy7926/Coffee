import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CategorySidebar,
  CashShiftDialog,
  LabelQueueDialog,
  MemberCardDialog,
  MenuManagerDialog,
  PrintQueueDialog,
  SalesHistoryDialog,
  StoreSettingsDialog,
  CheckoutDialog,
  OrderPanel,
  POSHeader,
  POSLayout,
  ProductCatalog,
  ProductCustomizeDialog,
  UnpaidOrdersDialog,
  type CheckoutFlowStep,
  type CheckoutSuccessResult,
  type CustomizeResult,
  type OrderSaveNotice,
  type PreparedQrOrder,
  type ReceiptLinePreview,
  type SepayCheckoutCheckResult,
} from '../components/pos';
import {
  ALL_CATEGORY_ID,
  demoAvailabilityById,
  filterMenuItems,
  isItemSoldOutDemo,
  isTauriRuntime,
  loadCatalogFromSqlite,
  loadMenuCacheStatus,
  photodataMenu,
  subscribeMenuCacheUpdates,
  type DemoAvailabilityStatus,
  type LoadedCatalog,
  type MenuCacheStatusDto,
  type MenuCategory,
  type MenuItem,
} from '../data/menu';
import {
  createDemoLoyaltyService,
  loyaltyRuleNotice,
  sqliteLoyaltyService,
  type LoyaltyCustomerDto,
  type LoyaltyOrderSelectionDto,
  type LoyaltyRuleDto,
  type LoyaltyServicePort,
  type LoyaltySyncStatusDto,
} from '../data/loyalty';
import {
  cancelUnpaidOrderInSqlite,
  confirmCashPaymentInSqlite,
  confirmQrPaymentInSqlite,
  createClientSaveKey,
  createPaymentIdempotencyKey,
  getOrderDetailFromSqlite,
  listUnpaidOrdersFromSqlite,
  mapCartToSaveOrderInput,
  mapOrderDetailToCartState,
  saveOrderToSqlite,
  type ActivePersistedOrderMeta,
  type ConfirmCashPaymentInputDto,
  type ConfirmCashPaymentResultDto,
  type OrderDetailDto,
  type OrderServiceSelection,
  type OrderSummaryDto,
  type SalesHistorySummaryDto,
  type SaveOrderInputDto,
} from '../data/orders';
import type { TableCacheStatusDto } from '../data/tables/tableService';
import type { LabelPrintJobDto } from '../data/printing/labelService';
import {
  EMPTY_SEPAY_STATUS,
  getSepayStatus,
  verifySepayQrPayment as verifySepayQrPaymentViaTauri,
  type SepayConfigStatusDto,
  type VerifySepayQrInputDto,
  type VerifySepayQrResultDto,
} from '../data/payments/sepayService';
import {
  loadStoreSettings,
  loadStoreSettingsFromSqlite,
  type StoreSettings,
} from '../data/settings/storeSettings';
import { sqliteCashShiftService, type CashShiftServicePort } from '../data/shifts';
import {
  getCloudSyncIndicator,
  type CloudSyncIndicatorDto,
} from '../data/sync/cloudSyncService';
import {
  addCartItem,
  calculateCartTotal,
  calculateLineTotal,
  CartDomainError,
  clearCart,
  createEmptyCart,
  createSeededDemoCart,
  removeCartItem,
  updateCartItemModifiers,
  updateCartItemNote,
  updateCartItemQuantity,
  type CartLine,
  type CartState,
  type DemoCartSeedPreset,
  type SizeOption,
} from '../domain/cart';
import { Alert, Dialog } from '../components/ui';
import {
  applyRecipeStockConsumption,
  loadDismissedLowStock,
  saveDismissedLowStock,
  type LowStockAlertDto,
} from '../data/inventory/recipeStockService';
import type { SoldLine } from '../domain/inventory/recipes';
import { BackupDialog } from '../components/backup/BackupDialog';
import { POS_TOUR_STEPS, ProductTour } from '../components/tour/ProductTour';
import type { BackupServicePort } from '../data/backup/backupService';

function toSoldLines(lines: readonly CartLine[]): SoldLine[] {
  return lines.map((line) => ({
    productId: line.productId,
    quantity: line.quantity,
    modifiers: line.modifiers.map((m) => ({ id: m.id, quantity: m.quantity ?? 1 })),
  }));
}

export interface OrderServicePort {
  readonly saveOrder: (input: SaveOrderInputDto) => Promise<OrderDetailDto>;
  readonly listUnpaidOrders: () => Promise<readonly OrderSummaryDto[]>;
  readonly getOrderDetail: (orderId: string) => Promise<OrderDetailDto>;
  readonly cancelUnpaidOrder?: (orderId: string, expectedRevision: number) => Promise<void>;
  readonly confirmCashPayment?: (
    input: ConfirmCashPaymentInputDto,
  ) => Promise<ConfirmCashPaymentResultDto>;
  readonly confirmQrPayment?: (
    input: ConfirmCashPaymentInputDto,
    bankReference: string,
  ) => Promise<ConfirmCashPaymentResultDto>;
  readonly verifySepayQrPayment?: (
    input: VerifySepayQrInputDto,
  ) => Promise<VerifySepayQrResultDto>;
}

const DEFAULT_ORDER_SERVICE: OrderServicePort = {
  saveOrder: saveOrderToSqlite,
  listUnpaidOrders: listUnpaidOrdersFromSqlite,
  getOrderDetail: getOrderDetailFromSqlite,
  cancelUnpaidOrder: cancelUnpaidOrderInSqlite,
  confirmCashPayment: confirmCashPaymentInSqlite,
  confirmQrPayment: confirmQrPaymentInSqlite,
  verifySepayQrPayment: verifySepayQrPaymentViaTauri,
};

const BACKUP_PREVIEW_SERVICE: BackupServicePort = {
  getHealth: async () => ({
    status: 'NOT_CONFIGURED',
    destination: null,
    last_backup_id: null,
    last_backup_at: null,
    last_backup_at_epoch: null,
    last_error: null,
    same_volume: null,
    physical_drive_verified: false,
  }),
  configure: async () => {
    throw new Error('Bản xem trước không thể cấu hình sao lưu.');
  },
  run: async () => {
    throw new Error('Bản xem trước không thể sao lưu.');
  },
  restorePreview: async () => {
    throw new Error('Bản xem trước không thể phục hồi.');
  },
  getEncryptionStatus: async () => ({
    armed_for_this_launch: false,
    status: 'PASSPHRASE_REQUIRED',
    last_encrypted_backup_id: null,
    last_error: null,
    cloud_status: 'R2_NOT_CONFIGURED',
    cloud_last_uploaded_id: null,
    cloud_last_error: null,
  }),
  armEncryption: async () => {
    throw new Error('Bản xem trước không thể bật mã hóa.');
  },
};

const UNIFIED_SERVICE_SELECTION: OrderServiceSelection = {
  serviceMode: 'TAKEAWAY',
  tableId: null,
  tableNameSnapshot: '',
};

export interface PosDraftSnapshot {
  readonly cart: CartState;
  readonly activeOrder: ActivePersistedOrderMeta | null;
  readonly hasUnsavedChanges: boolean;
  readonly clientSaveKey: string;
  readonly loyaltyDecision: 'undecided' | 'declined' | 'attached';
  readonly loyaltyCustomer: LoyaltyCustomerDto | null;
  readonly loyaltySelection: LoyaltyOrderSelectionDto | null;
}

export interface POSShellPageProps {
  readonly initialCategoryId?: string;
  readonly initialSearchQuery?: string;
  readonly demoCartSeed?: DemoCartSeedPreset;
  readonly status?: 'ready' | 'loading' | 'error';
  readonly errorMessage?: string;
  readonly categoriesOverride?: readonly MenuCategory[];
  readonly itemsOverride?: readonly MenuItem[];
  readonly availabilityMapOverride?: Readonly<Record<string, DemoAvailabilityStatus>>;
  readonly catalogLoader?: () => Promise<LoadedCatalog>;
  readonly menuCacheLoader?: () => Promise<MenuCacheStatusDto | null>;
  readonly menuCachePollMs?: number;
  readonly menuCacheStatusOverride?: MenuCacheStatusDto;
  readonly tableCacheLoader?: () => Promise<TableCacheStatusDto | null>;
  readonly tableCacheStatusOverride?: TableCacheStatusDto;
  readonly labelJobsLoader?: (limit?: number) => Promise<readonly LabelPrintJobDto[]>;
  readonly labelMarkPreviewedFn?: (labelJobId: string) => Promise<LabelPrintJobDto>;
  readonly orderService?: OrderServicePort;
  readonly shiftService?: CashShiftServicePort;
  readonly loyaltyService?: LoyaltyServicePort;
  readonly loyaltyRulesOverride?: LoyaltyRuleDto | null;
  readonly loyaltySyncOverride?: LoyaltySyncStatusDto | null;
  readonly salesHistoryLoader?: () => Promise<SalesHistorySummaryDto>;
  readonly orderDetailLoader?: (orderId: string) => Promise<OrderDetailDto>;
  readonly operatorName?: string;
  readonly onLock?: () => void;
  readonly onOpenAdminHome?: () => void;
  readonly onManageStaff?: () => void;
  readonly onOpenBackup?: () => void;
  readonly operatorRole?: 'STAFF' | 'ADMIN';
  readonly sepayStatusOverride?: SepayConfigStatusDto;
  readonly initialDraftSnapshot?: PosDraftSnapshot | null;
  readonly draftRestoredNotice?: string | null;
  readonly onDraftSnapshotChange?: (snapshot: PosDraftSnapshot | null) => void;
  readonly onShiftClosedLogout?: () => void;
}

type DemoLoyaltyMode =
  | 'prompt'
  | 'lookup'
  | 'zero'
  | 'receipt'
  | 'member'
  | 'no-rules'
  | 'offline';

function readUrlOption(param: string): string | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return null;
  }
  return new URLSearchParams(window.location.search).get(param);
}

function readDemoLoyaltyMode(): DemoLoyaltyMode | null {
  const raw = readUrlOption('demoLoyalty');
  if (
    raw === 'prompt' ||
    raw === 'lookup' ||
    raw === 'zero' ||
    raw === 'receipt' ||
    raw === 'member' ||
    raw === 'no-rules' ||
    raw === 'offline'
  ) {
    return raw;
  }
  return null;
}

function createSampleZeroCart(): CartState {
  const sampleItem =
    photodataMenu.items.find((item) => item.id === 'coffee_01') ?? photodataMenu.items[0];
  let cart = createEmptyCart('ORD-0030');
  if (sampleItem) {
    cart = addCartItem(cart, {
      productId: sampleItem.id,
      productName: sampleItem.name,
      imageSrc: sampleItem.imageSrc,
      basePriceVnd: 30000,
      quantity: 1,
      size: null,
      soldOutDemo: false,
    });
  }
  return cart;
}

function resolveInitialCategory(
  requested: string | undefined,
  categories: readonly MenuCategory[],
): string {
  const candidate = requested ?? readUrlOption('cat') ?? ALL_CATEGORY_ID;
  if (
    candidate === ALL_CATEGORY_ID ||
    categories.some((category) => category.id === candidate)
  ) {
    return candidate;
  }
  return ALL_CATEGORY_ID;
}

function resolveInitialSearch(requested: string | undefined): string {
  return requested ?? readUrlOption('q') ?? '';
}

function resolveInitialCart(
  requestedSeed?: DemoCartSeedPreset,
  demoLoyalty?: DemoLoyaltyMode | null,
): CartState {
  if (demoLoyalty) {
    return createSampleZeroCart();
  }
  const seed = requestedSeed ?? readUrlOption('demoCart');
  if (seed === 'single' || seed === 'many' || seed === 'tc07') {
    return createSeededDemoCart(seed);
  }
  return createEmptyCart('ĐƠN MỚI');
}

function resolveInitialCustomizeItem(items: readonly MenuItem[]): MenuItem | null {
  if (readUrlOption('demoDialog') === 'customize') {
    return items.find((item) => item.id === 'milk_tea_02') ?? items[0] ?? null;
  }
  return null;
}

function resolveInitialClearDialogOpen(cart: CartState): boolean {
  return readUrlOption('demoDialog') === 'clear' && cart.lines.length > 0;
}

function resolveInitialCheckoutDialogOpen(
  cart: CartState,
  demoLoyalty?: DemoLoyaltyMode | null,
): boolean {
  if (
    demoLoyalty === 'prompt' ||
    demoLoyalty === 'lookup' ||
    demoLoyalty === 'zero' ||
    demoLoyalty === 'receipt' ||
    demoLoyalty === 'no-rules'
  ) {
    return true;
  }
  return readUrlOption('demoDialog') === 'checkout' && cart.lines.length > 0;
}

function mapCartLinesToReceiptPreview(lines: readonly CartLine[]): ReceiptLinePreview[] {
  return lines.map((line) => ({
    lineId: line.lineId,
    productName: line.productName,
    quantity: line.quantity,
    lineTotalVnd: calculateLineTotal(
      line.basePriceVnd,
      line.quantity,
      line.size,
      line.modifiers,
    ),
    sizeLabel: line.size?.label ?? null,
    modifierNames: line.modifiers.map((m) => ((m.quantity ?? 1) > 1 ? `${m.name} ×${m.quantity}` : m.name)),
    note: line.note,
  }));
}

export function POSShellPage({
  initialCategoryId,
  initialSearchQuery,
  demoCartSeed,
  status,
  errorMessage,
  categoriesOverride,
  itemsOverride,
  availabilityMapOverride,
  catalogLoader = loadCatalogFromSqlite,
  menuCacheLoader = loadMenuCacheStatus,
  menuCachePollMs = 15_000,
  menuCacheStatusOverride,
  labelJobsLoader,
  labelMarkPreviewedFn,
  orderService = DEFAULT_ORDER_SERVICE,
  shiftService = sqliteCashShiftService,
  loyaltyService,
  loyaltyRulesOverride,
  loyaltySyncOverride,
  salesHistoryLoader,
  orderDetailLoader,
  operatorName,
  onLock,
  onOpenAdminHome,
  onManageStaff,
  onOpenBackup,
  operatorRole,
  sepayStatusOverride,
  initialDraftSnapshot,
  draftRestoredNotice,
  onDraftSnapshotChange,
  onShiftClosedLogout,
}: POSShellPageProps) {
  const demoLoyaltyMode = useMemo(() => (isTauriRuntime() ? null : readDemoLoyaltyMode()), []);
  const hasRestoredDraft = Boolean(
    initialDraftSnapshot &&
      (initialDraftSnapshot.cart.lines.length > 0 || initialDraftSnapshot.activeOrder !== null),
  );

  const demoOrderService = useMemo<OrderServicePort | null>(() => {
    if (!demoLoyaltyMode || orderService !== DEFAULT_ORDER_SERVICE) return null;
    return {
      saveOrder: async (input) => ({
        order_id: input.order_id ?? 'ord-demo-0030',
        order_code: 'ORD-0030',
        status: 'OPEN',
        revision: (input.expected_revision ?? 0) + 1,
        currency: 'VND',
        line_count: input.lines.length,
        total_quantity: input.lines.reduce((sum, l) => sum + l.quantity, 0),
        subtotal_vnd: 30000,
        discount_vnd: input.discount_vnd,
        total_vnd: 30000 - input.discount_vnd,
        note: input.note,
        service_mode: input.service_mode ?? 'TAKEAWAY',
        table_id: input.table_id ?? null,
        table_name_snapshot: '',
        client_save_key: input.client_save_key,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        lines: [],
      }),
      listUnpaidOrders: async () => [],
      getOrderDetail: async () => {
        throw new Error('Không dùng trong chế độ xem trước.');
      },
      cancelUnpaidOrder: async () => {
        throw new Error('Không dùng trong chế độ xem trước.');
      },
      confirmCashPayment: async (input) => ({
        payment_id: 'pay-demo-0030',
        order_id: input.order_id,
        order_revision: input.expected_revision + 1,
        amount_vnd: input.tendered_vnd === 0 ? 0 : 30000,
        tendered_vnd: input.tendered_vnd,
        change_vnd: 0,
        ledger_event_id: 'evt-demo-0030',
        outbox_status: 'PENDING_SYNC',
      }),
    };
  }, [demoLoyaltyMode, orderService]);

  const effectiveOrderService = demoOrderService ?? orderService;

  const effectiveLoyaltyService = useMemo<LoyaltyServicePort | null>(() => {
    if (loyaltyService) return loyaltyService;
    if (isTauriRuntime()) return sqliteLoyaltyService;
    if (demoLoyaltyMode) {
      return createDemoLoyaltyService(
        demoLoyaltyMode === 'no-rules'
          ? 'no-rules'
          : demoLoyaltyMode === 'offline'
            ? 'offline'
            : 'standard',
      );
    }
    return null;
  }, [demoLoyaltyMode, loyaltyService]);

  const hasExplicitSource =
    categoriesOverride !== undefined ||
    itemsOverride !== undefined ||
    status === 'loading' ||
    status === 'error';

  const [sqliteCatalog, setSqliteCatalog] = useState<LoadedCatalog | null>(null);
  const [sqliteStatus, setSqliteStatus] = useState<'ready' | 'loading' | 'error'>(() =>
    hasExplicitSource ? (status ?? 'ready') : 'loading',
  );
  const [sqliteError, setSqliteError] = useState<string | undefined>(errorMessage);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [cloudSyncIndicator, setCloudSyncIndicator] = useState<CloudSyncIndicatorDto | null>(() =>
    demoLoyaltyMode === 'offline'
      ? {
          configured: true,
          autoSyncEnabled: true,
          inFlight: false,
          pendingCount: 2,
          pendingShiftCount: 0,
          syncedCount: 3,
          failedCount: 0,
          conflictCount: 0,
          lastSyncAt: null,
          lastShiftSyncAt: null,
          lastError: 'Mất kết nối Cloud · Đang lưu trên SQLite cục bộ',
        }
      : null,
  );
  const [menuCacheStatus, setMenuCacheStatus] = useState<MenuCacheStatusDto | null>(() =>
    !isTauriRuntime() && readUrlOption('demoMenuStale') === '1'
      ? {
          applied_revision: 2,
          last_checked_at: null,
          last_error: 'Không thể cập nhật thực đơn từ Cloud. Đang dùng menu trên máy.',
          stale: true,
        }
      : null,
  );

  const [loyaltyRules, setLoyaltyRules] = useState<LoyaltyRuleDto | null>(() => {
    if (loyaltyRulesOverride !== undefined) return loyaltyRulesOverride;
    if (
      demoLoyaltyMode === 'prompt' ||
      demoLoyaltyMode === 'lookup' ||
      demoLoyaltyMode === 'zero' ||
      demoLoyaltyMode === 'receipt' ||
      demoLoyaltyMode === 'member' ||
      demoLoyaltyMode === 'offline'
    ) {
      return {
        rule_version: 1,
        earn_unit_vnd: 10000,
        point_value_vnd: 500,
        min_redeem_points: 20,
        max_redeem_percent: 100,
        expiry_months: 12,
      };
    }
    return null;
  });
  const [rulesNotice, setRulesNotice] = useState<string | null>(
    () =>
      loyaltyRulesOverride === null || demoLoyaltyMode === 'no-rules'
        ? loyaltyRuleNotice({ status: 'not_configured', rule: null })
        : null,
  );
  const [loyaltySyncStatus, setLoyaltySyncStatus] = useState<LoyaltySyncStatusDto | null>(() => {
    if (loyaltySyncOverride !== undefined) return loyaltySyncOverride;
    if (demoLoyaltyMode === 'offline') {
      return {
        pending: 2,
        acknowledged: 3,
        rejected: 0,
        needs_reconciliation: 0,
        rules_configured: true,
      };
    }
    return null;
  });

  const latestRulesRequest = useRef(0);
  const refreshLoyaltyConfigAndSync = useCallback(async () => {
    if (!effectiveLoyaltyService) return;
    const request = ++latestRulesRequest.current;
    if (loyaltyRulesOverride === undefined) {
      try {
        const state = await effectiveLoyaltyService.getRules();
        if (request !== latestRulesRequest.current) return;
        setLoyaltyRules(state.rule);
        setRulesNotice(loyaltyRuleNotice(state));
      } catch {
        if (request !== latestRulesRequest.current) return;
        setLoyaltyRules(null);
        setRulesNotice(loyaltyRuleNotice({ status: 'unavailable', rule: null }));
      }
    }
    if (loyaltySyncOverride === undefined) {
      try {
        const sync = await effectiveLoyaltyService.getSyncStatus();
        setLoyaltySyncStatus(sync);
      } catch {
        // Non-fatal
      }
    }
  }, [effectiveLoyaltyService, loyaltyRulesOverride, loyaltySyncOverride]);

  useEffect(() => {
    void refreshLoyaltyConfigAndSync();
  }, [refreshLoyaltyConfigAndSync]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    const refreshIndicator = (includeLoyalty = true) => {
      void getCloudSyncIndicator()
        .then((indicator) => {
          if (!cancelled) setCloudSyncIndicator(indicator);
        })
        .catch(() => {
          // Non-fatal: offline or locked session keeps last known honest state
        });
      if (includeLoyalty) void refreshLoyaltyConfigAndSync();
    };
    refreshIndicator(false);
    const timer = window.setInterval(refreshIndicator, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshLoyaltyConfigAndSync]);

  const appliedMenuRevisionRef = useRef<number | null>(null);
  const handleMenuStatusObserved = useCallback(
    (next: MenuCacheStatusDto | null) => {
      if (!next) return;
      setMenuCacheStatus(next);
      const prevRevision = appliedMenuRevisionRef.current;
      appliedMenuRevisionRef.current = next.applied_revision;
      if (
        !hasExplicitSource &&
        prevRevision !== null &&
        next.applied_revision > prevRevision
      ) {
        void catalogLoader()
          .then((loaded) => {
            setSqliteCatalog(loaded);
            setSqliteStatus('ready');
            setFeedbackMessage(
              `Thực đơn vừa cập nhật từ Cloud (bản #${next.applied_revision}); đơn đang mở giữ nguyên giá cũ.`,
            );
          })
          .catch(() => {
            // Keep currently displayed SQLite catalog intact on transient read error
          });
      }
    },
    [catalogLoader, hasExplicitSource],
  );

  useEffect(() => {
    if (menuCacheStatusOverride) return;
    const usingDefaultLoader = menuCacheLoader === loadMenuCacheStatus;
    if (usingDefaultLoader && !isTauriRuntime()) return;

    let cancelled = false;
    const checkStatus = () => {
      menuCacheLoader()
        .then((loaded) => {
          if (!cancelled) {
            handleMenuStatusObserved(loaded);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setMenuCacheStatus({
              applied_revision: appliedMenuRevisionRef.current ?? 0,
              last_checked_at: null,
              last_error:
                'Không đọc được trạng thái cập nhật thực đơn. Cần kiểm tra kết nối dữ liệu trên máy.',
              stale: true,
            });
          }
        });
    };

    checkStatus();
    const unlisten = usingDefaultLoader
      ? subscribeMenuCacheUpdates((next) => {
          if (!cancelled) {
            handleMenuStatusObserved(next);
          }
        })
      : () => {};
    const timer =
      menuCachePollMs > 0
        ? window.setInterval(checkStatus, menuCachePollMs)
        : null;

    return () => {
      cancelled = true;
      unlisten();
      if (timer !== null) {
        window.clearInterval(timer);
      }
    };
  }, [
    handleMenuStatusObserved,
    menuCacheLoader,
    menuCachePollMs,
    menuCacheStatusOverride,
    reloadNonce,
  ]);

  useEffect(() => {
    if (hasExplicitSource) {
      return;
    }

    let cancelled = false;
    setSqliteStatus('loading');
    setSqliteError(undefined);

    catalogLoader()
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setSqliteCatalog(loaded);
        setSqliteStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Không thể đọc danh sách món trên máy.';
        setSqliteCatalog(null);
        setSqliteError(message);
        setSqliteStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [catalogLoader, hasExplicitSource, reloadNonce]);

  const categories = useMemo(
    () => categoriesOverride ?? sqliteCatalog?.categories ?? [],
    [categoriesOverride, sqliteCatalog],
  );
  const itemsSource = useMemo(
    () => itemsOverride ?? sqliteCatalog?.items ?? [],
    [itemsOverride, sqliteCatalog],
  );
  const effectiveStatus = status ?? (hasExplicitSource ? 'ready' : sqliteStatus);
  const effectiveErrorMessage = errorMessage ?? sqliteError;
  const effectiveMenuCacheStatus = menuCacheStatusOverride ?? menuCacheStatus;
  const menuWarning = effectiveMenuCacheStatus?.stale
    ? effectiveMenuCacheStatus.last_error ||
      'Chưa kiểm tra được bản thực đơn mới từ Cloud. Có thể tiếp tục bán theo thực đơn trên máy.'
    : null;
  const availabilityMap = useMemo(
    () => availabilityMapOverride ?? (isTauriRuntime() ? {} : demoAvailabilityById),
    [availabilityMapOverride],
  );

  const [activeCategoryId, setActiveCategoryId] = useState<string>(() =>
    resolveInitialCategory(initialCategoryId, categories),
  );
  const [searchInput, setSearchInput] = useState<string>(() =>
    resolveInitialSearch(initialSearchQuery),
  );
  const [committedQuery, setCommittedQuery] = useState<string>(() =>
    resolveInitialSearch(initialSearchQuery),
  );

  const [cart, setCart] = useState<CartState>(() =>
    hasRestoredDraft && initialDraftSnapshot
      ? initialDraftSnapshot.cart
      : resolveInitialCart(demoCartSeed, demoLoyaltyMode),
  );
  const [customizeTarget, setCustomizeTarget] = useState<{
    readonly item: MenuItem;
    readonly editingLine: CartLine | null;
  } | null>(() => {
    const initialItem = resolveInitialCustomizeItem(itemsSource);
    return initialItem ? { item: initialItem, editingLine: null } : null;
  });
  const initialCustomizeAppliedRef = useRef<boolean>(customizeTarget !== null);

  useEffect(() => {
    if (categories.length > 0 && initialCategoryId === undefined) {
      const urlCat = readUrlOption('cat');
      if (urlCat && categories.some((category) => category.id === urlCat)) {
        setActiveCategoryId(urlCat);
      }
    }
    if (!initialCustomizeAppliedRef.current && itemsSource.length > 0) {
      const initialItem = resolveInitialCustomizeItem(itemsSource);
      if (initialItem) {
        initialCustomizeAppliedRef.current = true;
        setCustomizeTarget({ item: initialItem, editingLine: null });
      }
    }
  }, [categories, initialCategoryId, itemsSource]);

  const handleRetryLoadCatalog = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);
  const [clearDialogOpen, setClearDialogOpen] = useState<boolean>(() =>
    resolveInitialClearDialogOpen(resolveInitialCart(demoCartSeed, demoLoyaltyMode)),
  );
  const [checkoutDialogOpen, setCheckoutDialogOpen] = useState<boolean>(() =>
    resolveInitialCheckoutDialogOpen(
      resolveInitialCart(demoCartSeed, demoLoyaltyMode),
      demoLoyaltyMode,
    ),
  );
  const [checkoutInitialStep, setCheckoutInitialStep] = useState<CheckoutFlowStep | undefined>(() => {
    if (demoLoyaltyMode === 'prompt') return 'loyalty_prompt';
    if (demoLoyaltyMode === 'lookup') return 'loyalty_lookup';
    if (demoLoyaltyMode === 'zero' || demoLoyaltyMode === 'no-rules') return 'payment';
    return undefined;
  });

  const [cashShiftDialogOpen, setCashShiftDialogOpen] = useState(false);
  const [printQueueDialogOpen, setPrintQueueDialogOpen] = useState(false);
  const [labelQueueDialogOpen, setLabelQueueDialogOpen] = useState(false);
  const [menuManagerDialogOpen, setMenuManagerDialogOpen] = useState(false);
  const [salesHistoryDialogOpen, setSalesHistoryDialogOpen] = useState(false);
  const [storeSettingsDialogOpen, setStoreSettingsDialogOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(() => readUrlOption('demoTour') === 'pos');
  const [storeSettings, setStoreSettings] = useState<StoreSettings>(() => loadStoreSettings());
  const [sepayStatus, setSepayStatus] = useState<SepayConfigStatusDto>(
    () => sepayStatusOverride ?? EMPTY_SEPAY_STATUS,
  );

  // Loyalty state for the active order
  const [loyaltyDecision, setLoyaltyDecision] = useState<'undecided' | 'declined' | 'attached'>(
    () =>
      hasRestoredDraft && initialDraftSnapshot
        ? initialDraftSnapshot.loyaltyDecision
        : demoLoyaltyMode === 'zero' || demoLoyaltyMode === 'offline'
          ? 'attached'
          : 'undecided',
  );
  const [loyaltyCustomer, setLoyaltyCustomer] = useState<LoyaltyCustomerDto | null>(() =>
    hasRestoredDraft && initialDraftSnapshot
      ? initialDraftSnapshot.loyaltyCustomer
      : demoLoyaltyMode === 'zero' || demoLoyaltyMode === 'offline'
        ? {
            customer_id: 'demo-cust-a',
            display_name: 'Khách mẫu A',
            phone_masked: '09•• ••• 123',
            balance: 120,
            cloud_confirmed: demoLoyaltyMode !== 'offline',
          }
        : null,
  );
  const [loyaltySelection, setLoyaltySelection] = useState<LoyaltyOrderSelectionDto | null>(() =>
    hasRestoredDraft && initialDraftSnapshot
      ? initialDraftSnapshot.loyaltySelection
      : demoLoyaltyMode === 'zero'
        ? {
            order_id: 'ord-demo-0030',
            customer_id: 'demo-cust-a',
            redeem_points: 60,
            redeem_value_vnd: 30000,
            discount_label: 'Đổi điểm',
            order_revision: 2,
            total_vnd: 0,
          }
        : null,
  );
  const [loyaltyBusy, setLoyaltyBusy] = useState(false);
  const [loyaltyError, setLoyaltyError] = useState<string | null>(null);
  const [memberCardCustomerId, setMemberCardCustomerId] = useState<string | null>(() =>
    demoLoyaltyMode === 'member' ? 'demo-cust-a' : null,
  );
  const pendingBackendRedeemClearRef = useRef(false);

  const demoCompletedReceipt = useMemo<CheckoutSuccessResult | null>(() => {
    if (demoLoyaltyMode !== 'receipt') return null;
    const sampleCart = createSampleZeroCart();
    return {
      orderCode: 'ORD-0030',
      orderId: 'ord-demo-0030',
      paymentId: 'pay-demo-0030',
      method: 'LOYALTY_POINTS',
      subtotalVnd: 30000,
      discountVnd: 30000,
      amountVnd: 0,
      tenderedVnd: 0,
      changeVnd: 0,
      outboxStatus: 'PENDING_SYNC',
      printStatus: null,
      serviceMode: 'TAKEAWAY',
      createdAt: '2026-12-16T10:30:00Z',
      lines: mapCartLinesToReceiptPreview(sampleCart.lines),
      loyalty: {
        customerName: 'Khách mẫu A',
        phoneMasked: '09•• ••• 123',
        redeemPoints: 60,
        redeemValueVnd: 30000,
      },
    };
  }, [demoLoyaltyMode]);

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    let cancelled = false;
    void loadStoreSettingsFromSqlite()
      .then((next) => {
        if (!cancelled) {
          setStoreSettings(next);
        }
      })
      .catch(() => {
        // Keep local mirror when session is not initialized.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (sepayStatusOverride) {
      setSepayStatus(sepayStatusOverride);
      return;
    }
    if (!isTauriRuntime()) {
      return;
    }
    let cancelled = false;
    void getSepayStatus()
      .then((next) => {
        if (!cancelled) {
          setSepayStatus(next);
        }
      })
      .catch(() => {
        // Keep default EMPTY_SEPAY_STATUS if session is not initialized or mocked in unit tests.
      });
    return () => {
      cancelled = true;
    };
  }, [sepayStatusOverride]);

  const [initialCheckoutTender] = useState<string>(() => readUrlOption('demoTender') ?? '');
  const paymentIdempotencyKeyRef = useRef<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(() =>
    hasRestoredDraft && draftRestoredNotice ? draftRestoredNotice : null,
  );
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lowStockAlerts, setLowStockAlerts] = useState<readonly LowStockAlertDto[]>([]);
  const dismissedLowStockRef = useRef<Set<string>>(loadDismissedLowStock());

  /** Trừ kho theo công thức (idempotent) rồi cập nhật cảnh báo nguyên liệu sắp hết. */
  const runRecipeStockConsumption = useCallback(async (soldLines: readonly SoldLine[] = []) => {
    const result = await applyRecipeStockConsumption(soldLines);
    if (!result) return;
    const lowIds = new Set(result.lowStock.map((item) => item.id));
    for (const id of [...dismissedLowStockRef.current]) {
      if (!lowIds.has(id)) dismissedLowStockRef.current.delete(id);
    }
    saveDismissedLowStock(dismissedLowStockRef.current);
    setLowStockAlerts(result.lowStock.filter((item) => !dismissedLowStockRef.current.has(item.id)));
  }, []);

  const handleDismissLowStock = useCallback(() => {
    setLowStockAlerts((current) => {
      for (const item of current) dismissedLowStockRef.current.add(item.id);
      saveDismissedLowStock(dismissedLowStockRef.current);
      return [];
    });
  }, []);

  useEffect(() => {
    void runRecipeStockConsumption();
  }, [runRecipeStockConsumption]);

  const [activeOrder, setActiveOrder] = useState<ActivePersistedOrderMeta | null>(() =>
    hasRestoredDraft && initialDraftSnapshot
      ? initialDraftSnapshot.activeOrder
      : demoLoyaltyMode === 'zero'
        ? {
            orderId: 'ord-demo-0030',
            orderCode: 'ORD-0030',
            status: 'OPEN',
            revision: 2,
            updatedAt: new Date().toISOString(),
            serviceMode: 'TAKEAWAY',
            tableId: null,
            tableNameSnapshot: '',
          }
        : null,
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(() =>
    hasRestoredDraft && initialDraftSnapshot ? initialDraftSnapshot.hasUnsavedChanges : false,
  );
  const [clientSaveKey, setClientSaveKey] = useState<string>(() =>
    hasRestoredDraft && initialDraftSnapshot
      ? initialDraftSnapshot.clientSaveKey
      : createClientSaveKey(),
  );

  useEffect(() => {
    if (!onDraftSnapshotChange) return;
    if (cart.lines.length > 0 || activeOrder !== null) {
      onDraftSnapshotChange({
        cart,
        activeOrder,
        hasUnsavedChanges,
        clientSaveKey,
        loyaltyDecision,
        loyaltyCustomer,
        loyaltySelection,
      });
    } else {
      onDraftSnapshotChange(null);
    }
  }, [
    activeOrder,
    cart,
    clientSaveKey,
    hasUnsavedChanges,
    loyaltyCustomer,
    loyaltyDecision,
    loyaltySelection,
    onDraftSnapshotChange,
  ]);
  const pendingCreatePayloadRef = useRef<SaveOrderInputDto | null>(null);
  const cartVersionRef = useRef(0);
  const cartSessionRef = useRef(0);
  const saveLockRef = useRef(false);
  const [isSavingOrder, setIsSavingOrder] = useState<boolean>(false);
  const [saveNotice, setSaveNotice] = useState<OrderSaveNotice | null>(null);
  const [unpaidOrders, setUnpaidOrders] = useState<readonly OrderSummaryDto[]>([]);
  const [unpaidDialogOpen, setUnpaidDialogOpen] = useState<boolean>(false);
  const [unpaidLoading, setUnpaidLoading] = useState<boolean>(false);
  const [openingOrderId, setOpeningOrderId] = useState<string | null>(null);
  const [unpaidError, setUnpaidError] = useState<string | null>(null);
  const [pendingDeleteOrder, setPendingDeleteOrder] = useState<OrderSummaryDto | null>(null);
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pendingSwitchAction, setPendingSwitchAction] = useState<
    { readonly kind: 'new' } | { readonly kind: 'open'; readonly orderId: string } | null
  >(null);

  const resetLoyaltyOrderState = useCallback(() => {
    setLoyaltyDecision('undecided');
    setLoyaltyCustomer(null);
    setLoyaltySelection(null);
    setLoyaltyError(null);
    pendingBackendRedeemClearRef.current = false;
  }, []);

  const refreshUnpaidOrders = useCallback(async () => {
    setUnpaidLoading(true);
    setUnpaidError(null);
    try {
      const list = await effectiveOrderService.listUnpaidOrders();
      setUnpaidOrders(list);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể đọc danh sách đơn chờ trên máy.';
      setUnpaidError(message);
    } finally {
      setUnpaidLoading(false);
    }
  }, [effectiveOrderService]);

  useEffect(() => {
    if (effectiveOrderService === DEFAULT_ORDER_SERVICE && !isTauriRuntime()) {
      return;
    }
    void refreshUnpaidOrders();
  }, [effectiveOrderService, refreshUnpaidOrders]);

  const cartTotals = useMemo(
    () => calculateCartTotal(cart.lines, cart.discount),
    [cart.lines, cart.discount],
  );

  const activeCategoryName = useMemo(() => {
    if (activeCategoryId === ALL_CATEGORY_ID) {
      return 'Tất cả món';
    }
    return categories.find((cat) => cat.id === activeCategoryId)?.name ?? 'Thực đơn';
  }, [activeCategoryId, categories]);

  const visibleItems = useMemo(
    () =>
      filterMenuItems(itemsSource, {
        categoryId: activeCategoryId,
        query: committedQuery,
      }),
    [itemsSource, activeCategoryId, committedQuery],
  );

  const quantityByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart.lines) {
      map.set(line.productId, (map.get(line.productId) ?? 0) + line.quantity);
    }
    return map;
  }, [cart.lines]);

  const unavailableCatalogIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of itemsSource) {
      if (item.isActive === false || item.isAvailable === false) {
        ids.add(item.id);
      }
    }
    return ids;
  }, [itemsSource]);

  const checkItemSoldOut = useCallback(
    (itemId: string) =>
      unavailableCatalogIds.has(itemId) || isItemSoldOutDemo(itemId, availabilityMap),
    [availabilityMap, unavailableCatalogIds],
  );

  const runCartMutation = useCallback(
    (mutator: (prev: CartState) => CartState, feedback?: string) => {
      try {
        cartVersionRef.current += 1;
        paymentIdempotencyKeyRef.current = null;
        if (loyaltySelection && loyaltySelection.redeem_points > 0) {
          pendingBackendRedeemClearRef.current = true;
          setLoyaltySelection((prev) =>
            prev
              ? {
                  ...prev,
                  redeem_points: 0,
                  redeem_value_vnd: 0,
                  discount_label: null,
                }
              : null,
          );
        }
        setLoyaltyError(null);
        setCart((prev) => mutator(prev));
        setHasUnsavedChanges(true);
        setSaveNotice(null);
        setErrorBanner(null);
        if (feedback) {
          setFeedbackMessage(feedback);
        }
      } catch (error) {
        const message =
          error instanceof CartDomainError
            ? error.message
            : 'Không thể cập nhật giỏ hàng với giá trị vừa chọn.';
        setErrorBanner(message);
      }
    },
    [loyaltySelection],
  );

  const handleSelectCategory = useCallback((categoryId: string) => {
    setActiveCategoryId(categoryId);
  }, []);

  const handleClearSearch = useCallback(() => {
    setSearchInput('');
    setCommittedQuery('');
  }, []);

  const handleResetFilters = useCallback(() => {
    setSearchInput('');
    setCommittedQuery('');
    setActiveCategoryId(ALL_CATEGORY_ID);
  }, []);

  const handleQuickAddItem = useCallback(
    (item: MenuItem, size?: SizeOption | null) => {
      if (checkItemSoldOut(item.id)) {
        return;
      }
      runCartMutation(
        (prev) =>
          addCartItem(prev, {
            productId: item.id,
            productName: item.name,
            imageSrc: item.imageSrc,
            basePriceVnd: item.priceVnd,
            quantity: 1,
            size: size ?? null,
            soldOutDemo: false,
          }),
        size ? `Đã thêm "${item.name} (${size.label})" vào đơn` : `Đã thêm "${item.name}" vào đơn`,
      );
    },
    [checkItemSoldOut, runCartMutation],
  );

  const handleOpenCustomizeItem = useCallback(
    (item: MenuItem) => {
      if (checkItemSoldOut(item.id)) {
        return;
      }
      setCustomizeTarget({ item, editingLine: null });
    },
    [checkItemSoldOut],
  );

  const handleEditCartLine = useCallback(
    (line: CartLine) => {
      const matchedItem = itemsSource.find((item) => item.id === line.productId);
      const snapshotItem: MenuItem = matchedItem
        ? { ...matchedItem, priceVnd: line.basePriceVnd }
        : {
            id: line.productId,
            name: line.productName,
            categoryId: ALL_CATEGORY_ID,
            categoryName: 'Thực đơn',
            priceVnd: line.basePriceVnd,
            currency: 'VND',
            rawImagePath: '',
            imageSrc: line.imageSrc ?? '',
            imageWidth: 640,
            imageHeight: 640,
            imageSource: 'snapshot',
            aiGenerated: true,
          };
      setCustomizeTarget({ item: snapshotItem, editingLine: line });
    },
    [itemsSource],
  );

  const handleConfirmCustomize = useCallback(
    (result: CustomizeResult) => {
      if (!customizeTarget) {
        return;
      }
      const { item, editingLine } = customizeTarget;
      if (editingLine) {
        runCartMutation((prev) => {
          let updated = updateCartItemModifiers(
            prev,
            editingLine.lineId,
            result.size ?? null,
            result.modifiers,
          );
          updated = updateCartItemNote(updated, editingLine.lineId, result.note);
          updated = updateCartItemQuantity(updated, editingLine.lineId, result.quantity);
          return updated;
        }, `Đã cập nhật "${item.name}" trong đơn`);
      } else {
        runCartMutation(
          (prev) =>
            addCartItem(prev, {
              productId: item.id,
              productName: item.name,
              imageSrc: item.imageSrc,
              basePriceVnd: item.priceVnd,
              quantity: result.quantity,
              size: result.size ?? null,
              modifiers: result.modifiers,
              note: result.note,
              soldOutDemo: checkItemSoldOut(item.id),
            }),
          `Đã thêm ${result.quantity} × "${item.name}" vào đơn`,
        );
      }
      setCustomizeTarget(null);
    },
    [checkItemSoldOut, customizeTarget, runCartMutation],
  );

  const handleIncrementLine = useCallback(
    (lineId: string) => {
      runCartMutation((prev) => {
        const line = prev.lines.find((l) => l.lineId === lineId);
        if (!line) {
          return prev;
        }
        return updateCartItemQuantity(prev, lineId, line.quantity + 1);
      });
    },
    [runCartMutation],
  );

  const handleDecrementLine = useCallback(
    (lineId: string) => {
      runCartMutation((prev) => {
        const line = prev.lines.find((l) => l.lineId === lineId);
        if (!line) {
          return prev;
        }
        return updateCartItemQuantity(prev, lineId, line.quantity - 1);
      });
    },
    [runCartMutation],
  );

  const handleRemoveLine = useCallback(
    (lineId: string) => {
      runCartMutation((prev) => removeCartItem(prev, lineId), 'Đã xóa món khỏi đơn');
    },
    [runCartMutation],
  );

  const handleConfirmClearCart = useCallback(() => {
    runCartMutation((prev) => clearCart(prev), 'Đã xóa toàn bộ đơn');
    resetLoyaltyOrderState();
    setClearDialogOpen(false);
  }, [resetLoyaltyOrderState, runCartMutation]);

  const executeStartNewOrder = useCallback(() => {
    cartSessionRef.current += 1;
    cartVersionRef.current += 1;
    pendingCreatePayloadRef.current = null;
    paymentIdempotencyKeyRef.current = null;
    setCart(createEmptyCart('ĐƠN MỚI'));
    setActiveOrder(null);
    resetLoyaltyOrderState();
    setHasUnsavedChanges(false);
    setClientSaveKey(createClientSaveKey());
    setSaveNotice(null);
    setErrorBanner(null);
    setFeedbackMessage('Đã tạo đơn nháp mới');
    setUnpaidDialogOpen(false);
    setPendingSwitchAction(null);
  }, [resetLoyaltyOrderState]);

  const executeOpenOrder = useCallback(
    async (orderId: string) => {
      setOpeningOrderId(orderId);
      setUnpaidError(null);
      try {
        const detail = await effectiveOrderService.getOrderDetail(orderId);
        const restored = mapOrderDetailToCartState(detail);
        cartSessionRef.current += 1;
        cartVersionRef.current += 1;
        pendingCreatePayloadRef.current = null;
        paymentIdempotencyKeyRef.current = null;
        setCart(restored.cart);
        setActiveOrder(restored.meta);
        resetLoyaltyOrderState();
        setHasUnsavedChanges(false);
        setClientSaveKey(createClientSaveKey());
        setSaveNotice({
          type: 'success',
          message: `Đã mở đơn ${detail.display_code ?? detail.order_code} (${detail.total_quantity} món · giữ nguyên giá lúc lưu)`,
        });
        setErrorBanner(null);
        setFeedbackMessage(`Đang chỉnh sửa đơn ${detail.display_code ?? detail.order_code}`);
        setUnpaidDialogOpen(false);
        setPendingSwitchAction(null);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Không thể khôi phục đơn đã lưu.';
        setUnpaidError(message);
        setSaveNotice({ type: 'error', message });
      } finally {
        setOpeningOrderId(null);
      }
    },
    [effectiveOrderService, resetLoyaltyOrderState],
  );

  const handleRequestDeleteOrder = useCallback((order: OrderSummaryDto) => {
    setDeleteError(null);
    setPendingDeleteOrder(order);
    setUnpaidDialogOpen(false);
  }, []);

  const handleCancelDeleteOrder = useCallback(() => {
    setPendingDeleteOrder(null);
    setDeleteError(null);
    setUnpaidDialogOpen(true);
  }, []);

  const handleConfirmDeleteOrder = useCallback(async () => {
    if (!pendingDeleteOrder || deletingOrderId || isSavingOrder || saveLockRef.current) return;
    if (!effectiveOrderService.cancelUnpaidOrder) {
      setDeleteError('Không thể xóa đơn chờ trong chế độ hiện tại.');
      return;
    }
    const order = pendingDeleteOrder;
    setDeletingOrderId(order.order_id);
    setDeleteError(null);
    try {
      await effectiveOrderService.cancelUnpaidOrder(order.order_id, order.revision);
      setUnpaidOrders((current) => current.filter((item) => item.order_id !== order.order_id));
      if (activeOrder?.orderId === order.order_id) {
        executeStartNewOrder();
      }
      setPendingDeleteOrder(null);
      setUnpaidDialogOpen(true);
      setFeedbackMessage(`Đã xóa đơn chờ ${order.display_code ?? order.order_code}`);
      void refreshUnpaidOrders();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Không thể xóa đơn chờ. Hãy thử lại.');
    } finally {
      setDeletingOrderId(null);
    }
  }, [activeOrder?.orderId, deletingOrderId, effectiveOrderService, executeStartNewOrder, isSavingOrder, pendingDeleteOrder, refreshUnpaidOrders]);

  const ensureOrderPersisted = useCallback(async (): Promise<ActivePersistedOrderMeta> => {
    if (cart.lines.length === 0) {
      throw new Error('Giỏ hàng đang trống, không thể lưu đơn.');
    }

    let orderForMutation = activeOrder;
    if (orderForMutation && !hasUnsavedChanges) {
      return orderForMutation;
    }

    if (
      orderForMutation &&
      hasUnsavedChanges &&
      (pendingBackendRedeemClearRef.current || (loyaltySelection && loyaltySelection.redeem_points > 0)) &&
      effectiveLoyaltyService
    ) {
      const cleared = await effectiveLoyaltyService.setRedeem(orderForMutation.orderId, 0);
      pendingBackendRedeemClearRef.current = false;
      orderForMutation = {
        ...orderForMutation,
        revision: cleared.order_revision,
      };
      setLoyaltySelection(cleared);
    }

    const currentPayload = mapCartToSaveOrderInput({
      cart,
      activeOrder: orderForMutation,
      clientSaveKey,
      targetStatus: 'OPEN',
      serviceSelection: UNIFIED_SERVICE_SELECTION,
    });
    const payload = orderForMutation
      ? currentPayload
      : pendingCreatePayloadRef.current ?? currentPayload;
    if (!orderForMutation) {
      pendingCreatePayloadRef.current = payload;
    }

    const saved = await effectiveOrderService.saveOrder(payload);
    const synced = mapOrderDetailToCartState(saved);
    setActiveOrder(synced.meta);
    setCart(synced.cart);
    setHasUnsavedChanges(false);
    pendingCreatePayloadRef.current = null;
    void refreshUnpaidOrders();
    return synced.meta;
  }, [
    activeOrder,
    cart,
    clientSaveKey,
    effectiveLoyaltyService,
    effectiveOrderService,
    hasUnsavedChanges,
    loyaltySelection,
    refreshUnpaidOrders,
  ]);

  const handleSaveOrder = useCallback(async () => {
    if (cart.lines.length === 0 || saveLockRef.current) {
      return;
    }
    saveLockRef.current = true;
    const sessionAtSave = cartSessionRef.current;
    const versionAtSave = cartVersionRef.current;
    setIsSavingOrder(true);
    setSaveNotice(null);
    try {
      let orderForSave = activeOrder;
      if (
        orderForSave &&
        (pendingBackendRedeemClearRef.current || (loyaltySelection && loyaltySelection.redeem_points > 0)) &&
        effectiveLoyaltyService
      ) {
        const cleared = await effectiveLoyaltyService.setRedeem(orderForSave.orderId, 0);
        pendingBackendRedeemClearRef.current = false;
        orderForSave = {
          ...orderForSave,
          revision: cleared.order_revision,
        };
        setLoyaltySelection(cleared);
      }

      const currentPayload = mapCartToSaveOrderInput({
        cart,
        activeOrder: orderForSave,
        clientSaveKey,
        targetStatus: 'OPEN',
        serviceSelection: UNIFIED_SERVICE_SELECTION,
      });
      const payload = orderForSave ? currentPayload : pendingCreatePayloadRef.current ?? currentPayload;
      if (!orderForSave) {
        pendingCreatePayloadRef.current = payload;
      }
      const saved = await effectiveOrderService.saveOrder(payload);
      if (sessionAtSave === cartSessionRef.current) {
        const synced = mapOrderDetailToCartState(saved);
        const changedDuringSave = versionAtSave !== cartVersionRef.current;
        const payloadWasOlder = JSON.stringify(payload) !== JSON.stringify(currentPayload);
        if (!changedDuringSave && !payloadWasOlder) {
          setCart(synced.cart);
          setHasUnsavedChanges(false);
        } else {
          setHasUnsavedChanges(true);
        }
        setActiveOrder(synced.meta);
        pendingCreatePayloadRef.current = null;
        setSaveNotice({
          type: 'success',
          message:
            changedDuringSave || payloadWasOlder
              ? `Đã lưu đơn ${saved.display_code ?? saved.order_code}; giỏ hiện tại còn thay đổi chưa lưu.`
              : `Đã lưu đơn ${saved.display_code ?? saved.order_code} (lần ${saved.revision})`,
        });
      }
      await refreshUnpaidOrders();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Không thể lưu đơn. Giỏ hàng hiện tại vẫn được giữ nguyên để thử lại.';
      setSaveNotice({ type: 'error', message });
    } finally {
      saveLockRef.current = false;
      setIsSavingOrder(false);
    }
  }, [
    activeOrder,
    cart,
    clientSaveKey,
    effectiveLoyaltyService,
    effectiveOrderService,
    loyaltySelection,
    refreshUnpaidOrders,
  ]);

  const handleAttachLoyaltyCustomer = useCallback(
    async (customer: LoyaltyCustomerDto) => {
      if (!effectiveLoyaltyService) return;
      setLoyaltyBusy(true);
      setLoyaltyError(null);
      try {
        const currentCustomer = effectiveLoyaltyService.refreshCustomer
          ? await effectiveLoyaltyService.refreshCustomer(customer.customer_id).catch(() => customer)
          : customer;
        const orderMeta = await ensureOrderPersisted();
        const selection = await effectiveLoyaltyService.attachCustomer(
          orderMeta.orderId,
          customer.customer_id,
        );
        paymentIdempotencyKeyRef.current = null;
        setActiveOrder((prev) =>
          prev ? { ...prev, revision: selection.order_revision } : prev,
        );
        setLoyaltyCustomer(currentCustomer);
        setLoyaltySelection(selection);
        setLoyaltyDecision('attached');
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Không thể gắn khách tích điểm vào đơn.';
        setLoyaltyError(message);
        throw err;
      } finally {
        setLoyaltyBusy(false);
      }
    },
    [effectiveLoyaltyService, ensureOrderPersisted],
  );

  const handleRemoveLoyaltyCustomer = useCallback(async () => {
    setLoyaltyBusy(true);
    setLoyaltyError(null);
    try {
      if (effectiveLoyaltyService && activeOrder) {
        const selection = await effectiveLoyaltyService.attachCustomer(activeOrder.orderId, null);
        setActiveOrder((prev) =>
          prev ? { ...prev, revision: selection.order_revision } : prev,
        );
      }
      paymentIdempotencyKeyRef.current = null;
      resetLoyaltyOrderState();
    } catch (err) {
      setLoyaltyError(
        err instanceof Error ? err.message : 'Không thể bỏ gắn khách tích điểm.',
      );
    } finally {
      setLoyaltyBusy(false);
    }
  }, [activeOrder, effectiveLoyaltyService, resetLoyaltyOrderState]);

  const handleApplyLoyaltyRedeem = useCallback(
    async (points: number) => {
      if (!effectiveLoyaltyService) return;
      setLoyaltyBusy(true);
      setLoyaltyError(null);
      try {
        if (loyaltyCustomer && effectiveLoyaltyService.refreshCustomer) {
          const currentCustomer = await effectiveLoyaltyService.refreshCustomer(loyaltyCustomer.customer_id);
          setLoyaltyCustomer(currentCustomer);
          if (!currentCustomer.cloud_confirmed) {
            throw new Error('Điểm chưa được Cloud xác nhận. Kiểm tra kết nối rồi thử lại.');
          }
        }
        const orderMeta = await ensureOrderPersisted();
        const selection = await effectiveLoyaltyService.setRedeem(orderMeta.orderId, points);
        pendingBackendRedeemClearRef.current = false;
        paymentIdempotencyKeyRef.current = null;
        setActiveOrder((prev) =>
          prev
            ? { ...prev, revision: selection.order_revision }
            : { ...orderMeta, revision: selection.order_revision },
        );
        setLoyaltySelection(selection);
      } catch (err) {
        setLoyaltyError(
          err instanceof Error ? err.message : 'Không thể áp dụng đổi điểm.',
        );
      } finally {
        setLoyaltyBusy(false);
      }
    },
    [effectiveLoyaltyService, ensureOrderPersisted, loyaltyCustomer],
  );

  const handleClearLoyaltyRedeem = useCallback(async () => {
    if (!effectiveLoyaltyService || !activeOrder) {
      setLoyaltySelection((prev) =>
        prev
          ? {
              ...prev,
              redeem_points: 0,
              redeem_value_vnd: 0,
              discount_label: null,
              total_vnd: cartTotals.totalVnd,
            }
          : null,
      );
      return;
    }
    setLoyaltyBusy(true);
    setLoyaltyError(null);
    try {
      const selection = await effectiveLoyaltyService.setRedeem(activeOrder.orderId, 0);
      pendingBackendRedeemClearRef.current = false;
      paymentIdempotencyKeyRef.current = null;
      setActiveOrder((prev) =>
        prev ? { ...prev, revision: selection.order_revision } : prev,
      );
      setLoyaltySelection(selection);
    } catch (err) {
      setLoyaltyError(
        err instanceof Error ? err.message : 'Không thể bỏ điểm đã đổi.',
      );
    } finally {
      setLoyaltyBusy(false);
    }
  }, [activeOrder, cartTotals.totalVnd, effectiveLoyaltyService]);

  const handleOpenUnpaidOrdersDialog = useCallback(() => {
    setUnpaidDialogOpen(true);
    void refreshUnpaidOrders();
  }, [refreshUnpaidOrders]);

  const handleRequestSelectOrder = useCallback(
    (orderId: string) => {
      if (hasUnsavedChanges && cart.lines.length > 0) {
        setPendingSwitchAction({ kind: 'open', orderId });
        return;
      }
      void executeOpenOrder(orderId);
    },
    [cart.lines.length, executeOpenOrder, hasUnsavedChanges],
  );

  const handleRequestNewOrder = useCallback(() => {
    if (hasUnsavedChanges && cart.lines.length > 0) {
      setPendingSwitchAction({ kind: 'new' });
      return;
    }
    executeStartNewOrder();
  }, [cart.lines.length, executeStartNewOrder, hasUnsavedChanges]);

  const handleConfirmPendingSwitch = useCallback(() => {
    if (!pendingSwitchAction) {
      return;
    }
    if (pendingSwitchAction.kind === 'new') {
      executeStartNewOrder();
      return;
    }
    void executeOpenOrder(pendingSwitchAction.orderId);
  }, [executeOpenOrder, executeStartNewOrder, pendingSwitchAction]);

  const handleConfirmCashPayment = useCallback(
    async (tenderedVnd: number): Promise<CheckoutSuccessResult> => {
      if (cart.lines.length === 0) {
        throw new Error('Giỏ hàng đang trống, không thể thanh toán.');
      }

      const orderForPayment = await ensureOrderPersisted();
      const paidCartLines = cart.lines;
      const receiptLines = mapCartLinesToReceiptPreview(cart.lines);
      const snapshotSubtotalVnd = cartTotals.subtotalVnd;
      const snapshotLoyaltySelection = loyaltySelection;
      const snapshotLoyaltyCustomer = loyaltyCustomer;

      if (!paymentIdempotencyKeyRef.current) {
        paymentIdempotencyKeyRef.current = createPaymentIdempotencyKey();
      }

      const confirmPayment = effectiveOrderService.confirmCashPayment ?? confirmCashPaymentInSqlite;
      const payment = await confirmPayment({
        order_id: orderForPayment.orderId,
        expected_revision: orderForPayment.revision,
        tendered_vnd: tenderedVnd,
        idempotency_key: paymentIdempotencyKeyRef.current,
      });

      const isZeroTotalLoyalty = Boolean(
        snapshotLoyaltySelection &&
          snapshotLoyaltySelection.redeem_points > 0 &&
          payment.amount_vnd === 0 &&
          tenderedVnd === 0,
      );

      const paidOrderCode = orderForPayment.displayCode ?? orderForPayment.orderCode;
      cartSessionRef.current += 1;
      cartVersionRef.current += 1;
      pendingCreatePayloadRef.current = null;
      paymentIdempotencyKeyRef.current = null;
      setCart(createEmptyCart('ĐƠN MỚI'));
      setActiveOrder(null);
      resetLoyaltyOrderState();
      setHasUnsavedChanges(false);
      setClientSaveKey(createClientSaveKey());
      setSaveNotice(null);
      setErrorBanner(null);
      setFeedbackMessage(
        isZeroTotalLoyalty
          ? `Đã chốt đơn 0 ₫ ${paidOrderCode} (trả bằng điểm)`
          : `Đã thanh toán đơn ${paidOrderCode}`,
      );
      void refreshUnpaidOrders();
      void runRecipeStockConsumption(toSoldLines(paidCartLines));
      void refreshLoyaltyConfigAndSync();

      return {
        orderCode: paidOrderCode,
        orderId: orderForPayment.orderId,
        paymentId: payment.payment_id,
        method: isZeroTotalLoyalty ? 'LOYALTY_POINTS' : 'CASH',
        subtotalVnd: snapshotSubtotalVnd,
        discountVnd:
          snapshotLoyaltySelection && snapshotLoyaltySelection.redeem_points > 0
            ? snapshotLoyaltySelection.redeem_value_vnd
            : cartTotals.discountVnd,
        amountVnd: payment.amount_vnd,
        tenderedVnd: payment.tendered_vnd,
        changeVnd: payment.change_vnd,
        outboxStatus: payment.outbox_status,
        printStatus: payment.auto_print_status ?? null,
        printError: payment.auto_print_error ?? null,
        labelCount: payment.label_count ?? null,
        labelQueueError: payment.label_queue_error ?? null,
        serviceMode: 'TAKEAWAY',
        tableNameSnapshot: '',
        createdAt: orderForPayment.createdAt,
        lines: receiptLines,
        loyalty:
          snapshotLoyaltyCustomer && snapshotLoyaltySelection && snapshotLoyaltySelection.redeem_points > 0
            ? {
                customerName: snapshotLoyaltyCustomer.display_name,
                phoneMasked: snapshotLoyaltyCustomer.phone_masked,
                redeemPoints: snapshotLoyaltySelection.redeem_points,
                redeemValueVnd: snapshotLoyaltySelection.redeem_value_vnd,
              }
            : null,
      };
    },
    [
      runRecipeStockConsumption,
      cart.lines,
      cartTotals.discountVnd,
      cartTotals.subtotalVnd,
      effectiveOrderService,
      ensureOrderPersisted,
      loyaltyCustomer,
      loyaltySelection,
      refreshLoyaltyConfigAndSync,
      refreshUnpaidOrders,
      resetLoyaltyOrderState,
    ],
  );

  const handlePrepareQrOrder = useCallback(async (): Promise<PreparedQrOrder> => {
    const orderMeta = await ensureOrderPersisted();
    const effectiveTotal = loyaltySelection ? loyaltySelection.total_vnd : cartTotals.totalVnd;
    return {
      orderId: orderMeta.orderId,
      orderCode: orderMeta.orderCode,
      displayCode: orderMeta.displayCode,
      createdAt: orderMeta.createdAt,
      revision: orderMeta.revision,
      totalVnd: effectiveTotal,
    };
  }, [cartTotals.totalVnd, ensureOrderPersisted, loyaltySelection]);

  const handleVerifySepayQrPayment = useCallback(
    async (preparedOrder: PreparedQrOrder): Promise<SepayCheckoutCheckResult> => {
      const verifyFn =
        effectiveOrderService.verifySepayQrPayment ?? verifySepayQrPaymentViaTauri;
      const result = await verifyFn({
        order_id: preparedOrder.orderId,
        expected_revision: preparedOrder.revision,
      });

      if (result.status === 'CONFIRMED' && result.payment) {
        const payment = result.payment;
        const paidOrderCode = preparedOrder.displayCode ?? preparedOrder.orderCode;
        const paidCartLines = cart.lines;
        const receiptLines = mapCartLinesToReceiptPreview(cart.lines);
        const snapshotSubtotalVnd = cartTotals.subtotalVnd;
        const snapshotLoyaltySelection = loyaltySelection;
        const snapshotLoyaltyCustomer = loyaltyCustomer;

        cartSessionRef.current += 1;
        cartVersionRef.current += 1;
        pendingCreatePayloadRef.current = null;
        paymentIdempotencyKeyRef.current = null;
        setCart(createEmptyCart('ĐƠN MỚI'));
        setActiveOrder(null);
        resetLoyaltyOrderState();
        setHasUnsavedChanges(false);
        setClientSaveKey(createClientSaveKey());
        setSaveNotice(null);
        setErrorBanner(null);
        setFeedbackMessage(
          payment.auto_print_status === 'PRINTED'
            ? `SePay đã xác nhận đơn ${paidOrderCode} · Đã gửi lệnh in bill`
            : `SePay đã xác nhận đơn ${paidOrderCode} · Kiểm tra hàng đợi in bill`,
        );
        void refreshUnpaidOrders();
        void runRecipeStockConsumption(toSoldLines(paidCartLines));
        void refreshLoyaltyConfigAndSync();

        return {
          status: 'CONFIRMED',
          message: result.message,
          matchedReference: result.matched_reference,
          observedAmountVnd: result.observed_amount_vnd,
          completedPayment: {
            orderCode: paidOrderCode,
            orderId: preparedOrder.orderId,
            paymentId: payment.payment_id,
            method: 'BANK_TRANSFER_QR',
            subtotalVnd: snapshotSubtotalVnd,
            discountVnd:
              snapshotLoyaltySelection && snapshotLoyaltySelection.redeem_points > 0
                ? snapshotLoyaltySelection.redeem_value_vnd
                : cartTotals.discountVnd,
            amountVnd: payment.amount_vnd,
            tenderedVnd: payment.tendered_vnd,
            changeVnd: 0,
            outboxStatus: payment.outbox_status,
            printStatus: payment.auto_print_status ?? null,
            printError: payment.auto_print_error ?? null,
            labelCount: payment.label_count ?? null,
            labelQueueError: payment.label_queue_error ?? null,
            bankReference: result.matched_reference,
            verificationSource: 'SEPAY',
            serviceMode: 'TAKEAWAY',
            tableNameSnapshot: '',
            createdAt: preparedOrder.createdAt,
            lines: receiptLines,
            loyalty:
              snapshotLoyaltyCustomer &&
              snapshotLoyaltySelection &&
              snapshotLoyaltySelection.redeem_points > 0
                ? {
                    customerName: snapshotLoyaltyCustomer.display_name,
                    phoneMasked: snapshotLoyaltyCustomer.phone_masked,
                    redeemPoints: snapshotLoyaltySelection.redeem_points,
                    redeemValueVnd: snapshotLoyaltySelection.redeem_value_vnd,
                  }
                : null,
          },
        };
      }

      return {
        status: result.status,
        message: result.message,
        matchedReference: result.matched_reference,
        observedAmountVnd: result.observed_amount_vnd,
      };
    },
    [
      runRecipeStockConsumption,
      cart.lines,
      cartTotals.discountVnd,
      cartTotals.subtotalVnd,
      effectiveOrderService,
      loyaltyCustomer,
      loyaltySelection,
      refreshLoyaltyConfigAndSync,
      refreshUnpaidOrders,
      resetLoyaltyOrderState,
    ],
  );

  const handleConfirmQrPayment = useCallback(
    async (bankReference: string): Promise<CheckoutSuccessResult> => {
      if (operatorRole !== 'ADMIN') {
        throw new Error('Chỉ quản trị viên được xác nhận chuyển khoản sau khi kiểm tra sao kê.');
      }
      if (bankReference.trim().length < 4) {
        throw new Error('Nhập mã giao dịch trên sao kê trước khi xác nhận.');
      }
      if (cart.lines.length === 0) {
        throw new Error('Giỏ hàng đang trống, không thể thanh toán.');
      }

      const orderForPayment = await ensureOrderPersisted();
      const amountDue = loyaltySelection ? loyaltySelection.total_vnd : cartTotals.totalVnd;
      const receiptLines = mapCartLinesToReceiptPreview(cart.lines);
      const snapshotSubtotalVnd = cartTotals.subtotalVnd;
      const snapshotLoyaltySelection = loyaltySelection;
      const snapshotLoyaltyCustomer = loyaltyCustomer;

      if (!paymentIdempotencyKeyRef.current) {
        paymentIdempotencyKeyRef.current = createPaymentIdempotencyKey();
      }

      const confirmQr = effectiveOrderService.confirmQrPayment ?? confirmQrPaymentInSqlite;
      const payment = await confirmQr(
        {
          order_id: orderForPayment.orderId,
          expected_revision: orderForPayment.revision,
          tendered_vnd: amountDue,
          idempotency_key: paymentIdempotencyKeyRef.current,
        },
        bankReference.trim(),
      );

      const paidOrderCode = orderForPayment.displayCode ?? orderForPayment.orderCode;
      const paidCartLines = cart.lines;
      cartSessionRef.current += 1;
      cartVersionRef.current += 1;
      pendingCreatePayloadRef.current = null;
      paymentIdempotencyKeyRef.current = null;
      setCart(createEmptyCart('ĐƠN MỚI'));
      setActiveOrder(null);
      resetLoyaltyOrderState();
      setHasUnsavedChanges(false);
      setClientSaveKey(createClientSaveKey());
      setSaveNotice(null);
      setErrorBanner(null);
      setFeedbackMessage(
        payment.auto_print_status === 'PRINTED'
          ? `Đã thanh toán VietQR đơn ${paidOrderCode} · Đã gửi lệnh in bill`
          : `Đã thanh toán VietQR đơn ${paidOrderCode} · Kiểm tra hàng đợi in bill`,
      );
      void refreshUnpaidOrders();
      void runRecipeStockConsumption(toSoldLines(paidCartLines));
      void refreshLoyaltyConfigAndSync();

      return {
        orderCode: paidOrderCode,
        orderId: orderForPayment.orderId,
        paymentId: payment.payment_id,
        method: 'BANK_TRANSFER_QR',
        subtotalVnd: snapshotSubtotalVnd,
        discountVnd:
          snapshotLoyaltySelection && snapshotLoyaltySelection.redeem_points > 0
            ? snapshotLoyaltySelection.redeem_value_vnd
            : cartTotals.discountVnd,
        amountVnd: payment.amount_vnd,
        tenderedVnd: payment.tendered_vnd,
        changeVnd: 0,
        outboxStatus: payment.outbox_status,
        printStatus: payment.auto_print_status ?? null,
        printError: payment.auto_print_error ?? null,
        labelCount: payment.label_count ?? null,
        labelQueueError: payment.label_queue_error ?? null,
        bankReference: bankReference.trim(),
        verificationSource: 'MANUAL',
        serviceMode: 'TAKEAWAY',
        tableNameSnapshot: '',
        createdAt: orderForPayment.createdAt,
        lines: receiptLines,
        loyalty:
          snapshotLoyaltyCustomer &&
          snapshotLoyaltySelection &&
          snapshotLoyaltySelection.redeem_points > 0
            ? {
                customerName: snapshotLoyaltyCustomer.display_name,
                phoneMasked: snapshotLoyaltyCustomer.phone_masked,
                redeemPoints: snapshotLoyaltySelection.redeem_points,
                redeemValueVnd: snapshotLoyaltySelection.redeem_value_vnd,
              }
            : null,
      };
    },
    [
      runRecipeStockConsumption,
      cart.lines,
      cartTotals.discountVnd,
      cartTotals.subtotalVnd,
      cartTotals.totalVnd,
      effectiveOrderService,
      ensureOrderPersisted,
      loyaltyCustomer,
      loyaltySelection,
      operatorRole,
      refreshLoyaltyConfigAndSync,
      refreshUnpaidOrders,
      resetLoyaltyOrderState,
    ],
  );

  const loyaltyEnabledForCheckout = Boolean(effectiveLoyaltyService && loyaltyRules !== null);
  const showOrderRail = cart.lines.length > 0 || activeOrder !== null;

  return (
    <>
      <POSLayout
        showOrderRail={showOrderRail}
        header={
        <POSHeader
          itemCount={itemsSource.length}
          categoryCount={categories.length}
          cloudSync={cloudSyncIndicator}
          loyaltySync={loyaltySyncStatus}
          searchValue={searchInput}
          onSearchValueChange={setSearchInput}
          onSearchCommit={setCommittedQuery}
          onClearSearch={handleClearSearch}
          onOpenCashShift={operatorRole === 'STAFF' ? undefined : () => setCashShiftDialogOpen(true)}
          onOpenAdminHome={onOpenAdminHome}
          onOpenPrintQueue={onLock ? () => setPrintQueueDialogOpen(true) : undefined}
          onOpenLabelQueue={
            onLock || labelJobsLoader ? () => setLabelQueueDialogOpen(true) : undefined
          }
          onOpenSalesHistory={
            onLock || salesHistoryLoader ? () => setSalesHistoryDialogOpen(true) : undefined
          }
          onOpenMenuManager={
            onLock && operatorRole !== 'STAFF' ? () => setMenuManagerDialogOpen(true) : undefined
          }
          onOpenStoreSettings={
            onLock && operatorRole !== 'STAFF' ? () => setStoreSettingsDialogOpen(true) : undefined
          }
          onOpenTour={() => setTourOpen(true)}
          operatorName={operatorName}
          onLock={operatorRole === 'STAFF' ? undefined : onLock}
          staffLogout={operatorRole === 'STAFF'}
          onManageStaff={onManageStaff}
          onOpenBackup={onOpenBackup}
        />
      }
      sidebar={
        <CategorySidebar
          categories={categories}
          totalItemsCount={itemsSource.length}
          activeCategoryId={activeCategoryId}
          onSelectCategory={handleSelectCategory}
          onCloseShift={operatorRole === 'STAFF' ? () => setCashShiftDialogOpen(true) : undefined}
        />
      }
      catalog={
        <ProductCatalog
          activeCategoryName={activeCategoryName}
          items={visibleItems}
          feedbackMessage={feedbackMessage}
          errorBanner={errorBanner}
          menuWarning={menuWarning}
          lowStockAlerts={lowStockAlerts}
          onDismissLowStock={handleDismissLowStock}
          quantityByProductId={quantityByProductId}
          onQuickAddItem={handleQuickAddItem}
          onCustomizeItem={handleOpenCustomizeItem}
          searchQuery={committedQuery}
          hasActiveCategory={activeCategoryId !== ALL_CATEGORY_ID}
          isItemSoldOut={checkItemSoldOut}
          onResetFilters={handleResetFilters}
          status={effectiveStatus}
          errorMessage={effectiveErrorMessage}
          onRetryLoad={hasExplicitSource ? undefined : handleRetryLoadCatalog}
          unpaidCount={unpaidOrders.length}
          onOpenUnpaidOrders={!showOrderRail ? handleOpenUnpaidOrdersDialog : undefined}
        />
      }
      orderPanel={
        <OrderPanel
          cart={cart}
          activeOrder={activeOrder}
          hasUnsavedChanges={hasUnsavedChanges}
          unpaidCount={unpaidOrders.length}
          isSavingOrder={isSavingOrder}
          saveNotice={saveNotice}
          onSaveOrder={handleSaveOrder}
          onOpenUnpaidOrders={handleOpenUnpaidOrdersDialog}
          onRequestNewOrder={handleRequestNewOrder}
          clearDialogOpen={clearDialogOpen}
          onOpenClearDialog={() => setClearDialogOpen(true)}
          onCloseClearDialog={() => setClearDialogOpen(false)}
          onConfirmClearCart={handleConfirmClearCart}
          onOpenCheckout={() => {
            setCheckoutInitialStep(undefined);
            setCheckoutDialogOpen(true);
          }}
          onIncrementLine={handleIncrementLine}
          onDecrementLine={handleDecrementLine}
          onEditLine={handleEditCartLine}
          onRemoveLine={handleRemoveLine}
          loyaltyRules={loyaltyRules}
          rulesNotice={rulesNotice}
          loyaltyCustomer={loyaltyCustomer}
          loyaltySelection={loyaltySelection}
          loyaltyBusy={loyaltyBusy}
          loyaltyError={loyaltyError}
          onOpenLoyaltyLookup={
            effectiveLoyaltyService
              ? () => {
                  setCheckoutInitialStep('loyalty_lookup');
                  setCheckoutDialogOpen(true);
                }
              : undefined
          }
          onApplyLoyaltyRedeem={handleApplyLoyaltyRedeem}
          onClearLoyaltyRedeem={handleClearLoyaltyRedeem}
          onOpenMemberCard={
            effectiveLoyaltyService ? (cid) => setMemberCardCustomerId(cid) : undefined
          }
          onRemoveLoyaltyCustomer={handleRemoveLoyaltyCustomer}
          onLookupLoyaltyCustomer={
            effectiveLoyaltyService ? (phone) => effectiveLoyaltyService.lookupCustomer(phone) : undefined
          }
          onCreateLoyaltyCustomer={
            effectiveLoyaltyService
              ? (phone, displayName) => effectiveLoyaltyService.createCustomer(phone, displayName)
              : undefined
          }
          onAttachLoyaltyCustomer={effectiveLoyaltyService ? handleAttachLoyaltyCustomer : undefined}
        />
      }
    />
    <UnpaidOrdersDialog
            open={unpaidDialogOpen}
            orders={unpaidOrders}
            activeOrderId={activeOrder?.orderId ?? null}
            loading={unpaidLoading}
            openingOrderId={openingOrderId}
            deletingOrderId={deletingOrderId}
            errorMessage={unpaidError}
            onClose={() => setUnpaidDialogOpen(false)}
            onRefresh={() => void refreshUnpaidOrders()}
            onSelectOrder={handleRequestSelectOrder}
            onDeleteOrder={handleRequestDeleteOrder}
            onStartNewOrder={handleRequestNewOrder}
          />
          <Dialog
            open={pendingDeleteOrder !== null}
            onClose={handleCancelDeleteOrder}
            title={`Xóa đơn chờ ${pendingDeleteOrder?.display_code ?? pendingDeleteOrder?.order_code ?? ''}?`}
            description={activeOrder?.orderId === pendingDeleteOrder?.order_id && hasUnsavedChanges
              ? 'Đơn chưa thanh toán sẽ rời danh sách chờ. Các thay đổi chưa lưu trong giỏ cũng sẽ mất.'
              : 'Đơn chưa thanh toán sẽ rời danh sách chờ. Không thể mở lại đơn này.'}
            busy={deletingOrderId !== null}
            secondaryAction={{ label: 'Giữ đơn', onClick: handleCancelDeleteOrder, variant: 'secondary' }}
            primaryAction={{
              label: 'Xóa đơn chờ',
              onClick: () => void handleConfirmDeleteOrder(),
              variant: 'destructive',
              loading: deletingOrderId !== null,
              loadingText: 'Đang xóa...',
              disabled: isSavingOrder,
            }}
          >
            {deleteError && <Alert variant="error" title="Chưa xóa được đơn" message={deleteError} />}
          </Dialog>
          <Dialog
            open={pendingSwitchAction !== null}
            onClose={() => setPendingSwitchAction(null)}
            title="Giỏ hiện tại có thay đổi chưa lưu"
            description="Nếu chuyển sang đơn khác hoặc tạo đơn mới ngay bây giờ, các thay đổi chưa lưu trong giỏ hiện tại sẽ bị bỏ qua."
            secondaryAction={{
              label: 'Quay lại lưu đơn',
              onClick: () => setPendingSwitchAction(null),
              variant: 'secondary',
            }}
            primaryAction={{
              label: 'Bỏ thay đổi và tiếp tục',
              onClick: handleConfirmPendingSwitch,
              variant: 'destructive',
            }}
          />
          <ProductCustomizeDialog
            open={Boolean(customizeTarget)}
            item={customizeTarget?.item ?? null}
            editingLine={customizeTarget?.editingLine ?? null}
            availableToppings={itemsSource.filter(
              (candidate) =>
                candidate.categoryId === 'topping' && !checkItemSoldOut(candidate.id),
            )}
            onClose={() => setCustomizeTarget(null)}
            onConfirm={handleConfirmCustomize}
          />
          <CheckoutDialog
            open={checkoutDialogOpen}
            cartOrderCode={activeOrder?.displayCode ?? activeOrder?.orderCode ?? cart.orderCode}
            totals={cartTotals}
            initialTenderInput={initialCheckoutTender}
            storeSettings={storeSettings}
            sepayStatus={sepayStatus}
            orderRevision={activeOrder?.revision ?? 0}
            loyaltyEnabled={loyaltyEnabledForCheckout}
            loyaltyRules={loyaltyRules}
            rulesNotice={rulesNotice}
            loyaltyDecision={loyaltyDecision}
            loyaltyCustomer={loyaltyCustomer}
            loyaltySelection={loyaltySelection}
            loyaltyBusy={loyaltyBusy}
            loyaltyError={loyaltyError}
            initialStepOverride={checkoutInitialStep}
            demoCompletedResult={demoCompletedReceipt}
            onDeclineLoyalty={() => {
              setLoyaltyDecision('declined');
            }}
            onLookupCustomer={
              effectiveLoyaltyService
                ? (phone) => effectiveLoyaltyService.lookupCustomer(phone)
                : undefined
            }
            onCreateCustomer={
              effectiveLoyaltyService
                ? (phone, displayName) =>
                    effectiveLoyaltyService.createCustomer(phone, displayName)
                : undefined
            }
            onAttachCustomer={handleAttachLoyaltyCustomer}
            onApplyRedeem={handleApplyLoyaltyRedeem}
            onClearRedeem={handleClearLoyaltyRedeem}
            onOpenMemberCard={
              effectiveLoyaltyService ? (cid) => setMemberCardCustomerId(cid) : undefined
            }
            onRemoveLoyaltyCustomer={handleRemoveLoyaltyCustomer}
            onClose={() => {
              setCheckoutInitialStep(undefined);
              setCheckoutDialogOpen(false);
            }}
            onConfirmCashPayment={handleConfirmCashPayment}
            onConfirmQrPayment={handleConfirmQrPayment}
            onPrepareQrOrder={handlePrepareQrOrder}
            onVerifySepayQrPayment={handleVerifySepayQrPayment}
            operatorRole={operatorRole ?? 'STAFF'}
            onOpenCashShift={() => setCashShiftDialogOpen(true)}
            onOpenPrintQueue={onLock ? () => setPrintQueueDialogOpen(true) : undefined}
            onOpenLabelQueue={
              onLock || labelJobsLoader ? () => setLabelQueueDialogOpen(true) : undefined
            }
            onOpenStoreSettings={
              operatorRole !== 'STAFF' ? () => setStoreSettingsDialogOpen(true) : undefined
            }
          />
          {effectiveLoyaltyService && (
            <MemberCardDialog
              open={memberCardCustomerId !== null}
              customerId={memberCardCustomerId}
              onClose={() => setMemberCardCustomerId(null)}
              loadMemberCard={(cid) => effectiveLoyaltyService.getMemberCard(cid)}
            />
          )}
          <CashShiftDialog
            open={cashShiftDialogOpen}
            onClose={() => setCashShiftDialogOpen(false)}
            service={shiftService}
            canManageCash={operatorRole !== 'STAFF'}
            onLogoutAfterClose={onShiftClosedLogout ?? onLock}
          />
          <PrintQueueDialog
            open={printQueueDialogOpen}
            onClose={() => setPrintQueueDialogOpen(false)}
          />
          <LabelQueueDialog
            open={labelQueueDialogOpen}
            onClose={() => setLabelQueueDialogOpen(false)}
            listJobsFn={labelJobsLoader}
            markPreviewedFn={labelMarkPreviewedFn}
          />
          <MenuManagerDialog
            open={menuManagerDialogOpen}
            categories={categories}
            items={itemsSource}
            onClose={() => setMenuManagerDialogOpen(false)}
            onCatalogChanged={handleRetryLoadCatalog}
          />
          <SalesHistoryDialog
            open={salesHistoryDialogOpen}
            isAdmin={operatorRole !== 'STAFF'}
            onClose={() => setSalesHistoryDialogOpen(false)}
            salesHistoryLoader={salesHistoryLoader}
            orderDetailLoader={orderDetailLoader}
          />
          <StoreSettingsDialog
            open={storeSettingsDialogOpen}
            onClose={() => setStoreSettingsDialogOpen(false)}
            onSaved={setStoreSettings}
            onSepayUpdated={setSepayStatus}
          />
          <ProductTour
            open={tourOpen}
            steps={POS_TOUR_STEPS}
            tourTitle="Hướng dẫn bán hàng"
            onClose={() => setTourOpen(false)}
          />
          {!isTauriRuntime() && readUrlOption('demoDialog') === 'backup' && (
            <BackupDialog open onClose={() => {}} previewMode service={BACKUP_PREVIEW_SERVICE} />
          )}
    </>
  );
}
