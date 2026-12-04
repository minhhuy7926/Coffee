import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CategorySidebar,
  CashShiftDialog,
  LabelQueueDialog,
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
  type CheckoutSuccessResult,
  type CustomizeResult,
  type OrderSaveNotice,
  type PreparedQrOrder,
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
  subscribeMenuCacheUpdates,
  type DemoAvailabilityStatus,
  type LoadedCatalog,
  type MenuCacheStatusDto,
  type MenuCategory,
  type MenuItem,
} from '../data/menu';
import {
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
  type SaveOrderInputDto,
} from '../data/orders';
import {
  EMPTY_TABLE_CACHE_STATUS,
  loadTableCacheStatus,
  subscribeTableCacheUpdates,
  type TableCacheStatusDto,
} from '../data/tables/tableService';
import type { LabelPrintJobDto } from '../data/printing/labelService';
import {
  createPayosQrLink as createPayosQrLinkViaTauri,
  EMPTY_PAYOS_STATUS,
  getPayosStatus,
  verifyPayosQrPayment as verifyPayosQrPaymentViaTauri,
  type CreatePayosQrInputDto,
  type PayosConfigStatusDto,
  type PayosQrPaymentLinkDto,
  type VerifyPayosQrInputDto,
  type VerifyPayosQrResultDto,
} from '../data/payments/payosService';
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
import { Dialog } from '../components/ui';
import { BackupDialog } from '../components/backup/BackupDialog';
import { POS_TOUR_STEPS, ProductTour } from '../components/tour/ProductTour';
import type { BackupServicePort } from '../data/backup/backupService';

export interface OrderServicePort {
  readonly saveOrder: (input: SaveOrderInputDto) => Promise<OrderDetailDto>;
  readonly listUnpaidOrders: () => Promise<readonly OrderSummaryDto[]>;
  readonly getOrderDetail: (orderId: string) => Promise<OrderDetailDto>;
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
  readonly createPayosQrLink?: (
    input: CreatePayosQrInputDto,
  ) => Promise<PayosQrPaymentLinkDto>;
  readonly verifyPayosQrPayment?: (
    input: VerifyPayosQrInputDto,
  ) => Promise<VerifyPayosQrResultDto>;
}

const DEFAULT_ORDER_SERVICE: OrderServicePort = {
  saveOrder: saveOrderToSqlite,
  listUnpaidOrders: listUnpaidOrdersFromSqlite,
  getOrderDetail: getOrderDetailFromSqlite,
  confirmCashPayment: confirmCashPaymentInSqlite,
  confirmQrPayment: confirmQrPaymentInSqlite,
  verifySepayQrPayment: verifySepayQrPaymentViaTauri,
  createPayosQrLink: createPayosQrLinkViaTauri,
  verifyPayosQrPayment: verifyPayosQrPaymentViaTauri,
};

const BACKUP_PREVIEW_SERVICE: BackupServicePort = {
  getHealth: async () => ({ status: 'NOT_CONFIGURED', destination: null, last_backup_id: null,
    last_backup_at: null, last_backup_at_epoch: null, last_error: null, same_volume: null,
    physical_drive_verified: false }),
  configure: async () => { throw new Error('Bản xem trước không thể cấu hình sao lưu.'); },
  run: async () => { throw new Error('Bản xem trước không thể sao lưu.'); },
  restorePreview: async () => { throw new Error('Bản xem trước không thể phục hồi.'); },
  getEncryptionStatus: async () => ({ armed_for_this_launch: false, status: 'PASSPHRASE_REQUIRED',
    last_encrypted_backup_id: null, last_error: null, cloud_status: 'R2_NOT_CONFIGURED',
    cloud_last_uploaded_id: null, cloud_last_error: null }),
  armEncryption: async () => { throw new Error('Bản xem trước không thể bật mã hóa.'); },
};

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
  readonly operatorName?: string;
  readonly onLock?: () => void;
  readonly onOpenAdminHome?: () => void;
  readonly onManageStaff?: () => void;
  readonly onOpenBackup?: () => void;
  readonly operatorRole?: 'STAFF' | 'ADMIN';
  readonly payosStatusOverride?: PayosConfigStatusDto;
  readonly sepayStatusOverride?: SepayConfigStatusDto;
}

function readUrlOption(param: string): string | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return null;
  }
  return new URLSearchParams(window.location.search).get(param);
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

function resolveInitialCart(requestedSeed?: DemoCartSeedPreset): CartState {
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

function resolveInitialCheckoutDialogOpen(cart: CartState): boolean {
  return readUrlOption('demoDialog') === 'checkout' && cart.lines.length > 0;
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
  tableCacheLoader = loadTableCacheStatus,
  tableCacheStatusOverride,
  labelJobsLoader,
  labelMarkPreviewedFn,
  orderService = DEFAULT_ORDER_SERVICE,
  shiftService = sqliteCashShiftService,
  operatorName,
  onLock,
  onOpenAdminHome,
  onManageStaff,
  onOpenBackup,
  operatorRole,
  payosStatusOverride,
  sepayStatusOverride,
}: POSShellPageProps) {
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
  const [cloudSyncIndicator, setCloudSyncIndicator] = useState<CloudSyncIndicatorDto | null>(null);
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

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    const refreshIndicator = () => {
      void getCloudSyncIndicator()
        .then((indicator) => {
          if (!cancelled) setCloudSyncIndicator(indicator);
        })
        .catch(() => {
          // Non-fatal: offline or locked session keeps last known honest state
        });
    };
    refreshIndicator();
    const timer = window.setInterval(refreshIndicator, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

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
        // Silently refresh catalog display from SQLite without flashing skeletons or mutating open cart snapshots.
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

  const [cart, setCart] = useState<CartState>(() => resolveInitialCart(demoCartSeed));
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
    resolveInitialClearDialogOpen(resolveInitialCart(demoCartSeed)),
  );
  const [checkoutDialogOpen, setCheckoutDialogOpen] = useState<boolean>(() =>
    resolveInitialCheckoutDialogOpen(resolveInitialCart(demoCartSeed)),
  );
  const [cashShiftDialogOpen, setCashShiftDialogOpen] = useState(false);
  const [printQueueDialogOpen, setPrintQueueDialogOpen] = useState(false);
  const [labelQueueDialogOpen, setLabelQueueDialogOpen] = useState(false);
  const [tableCacheStatus, setTableCacheStatus] = useState<TableCacheStatusDto>(
    () => tableCacheStatusOverride ?? EMPTY_TABLE_CACHE_STATUS,
  );
  const [serviceSelection, setServiceSelection] = useState<OrderServiceSelection>({
    serviceMode: 'TAKEAWAY',
    tableId: null,
    tableNameSnapshot: '',
  });
  const [menuManagerDialogOpen, setMenuManagerDialogOpen] = useState(false);
  const [salesHistoryDialogOpen, setSalesHistoryDialogOpen] = useState(false);
  const [storeSettingsDialogOpen, setStoreSettingsDialogOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(() => readUrlOption('demoTour') === 'pos');
  const [storeSettings, setStoreSettings] = useState<StoreSettings>(() => loadStoreSettings());
  const [payosStatus, setPayosStatus] = useState<PayosConfigStatusDto>(
    () => payosStatusOverride ?? EMPTY_PAYOS_STATUS,
  );
  const [sepayStatus, setSepayStatus] = useState<SepayConfigStatusDto>(
    () => sepayStatusOverride ?? EMPTY_SEPAY_STATUS,
  );

  useEffect(() => {
    if (tableCacheStatusOverride) {
      setTableCacheStatus(tableCacheStatusOverride);
      return;
    }
    const usingDefaultLoader = tableCacheLoader === loadTableCacheStatus;
    if (usingDefaultLoader && !isTauriRuntime()) {
      return;
    }
    let cancelled = false;
    const refreshTables = () => {
      void tableCacheLoader()
        .then((loaded) => {
          if (!cancelled && loaded) {
            setTableCacheStatus(loaded);
          }
        })
        .catch(() => {
          // Keep cached table list intact on transient IPC failure
        });
    };
    refreshTables();
    const unlisten = usingDefaultLoader
      ? subscribeTableCacheUpdates((next) => {
          if (!cancelled) {
            setTableCacheStatus(next);
          }
        })
      : () => {};
    const timer = window.setInterval(refreshTables, 15_000);
    return () => {
      cancelled = true;
      unlisten();
      window.clearInterval(timer);
    };
  }, [tableCacheLoader, tableCacheStatusOverride]);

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
    if (payosStatusOverride) {
      setPayosStatus(payosStatusOverride);
      return;
    }
    if (!isTauriRuntime()) {
      return;
    }
    let cancelled = false;
    void getPayosStatus()
      .then((next) => {
        if (!cancelled) {
          setPayosStatus(next);
        }
      })
      .catch(() => {
        // Keep default EMPTY_PAYOS_STATUS if session is not initialized or mocked in unit tests.
      });
    return () => {
      cancelled = true;
    };
  }, [payosStatusOverride]);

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
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [activeOrder, setActiveOrder] = useState<ActivePersistedOrderMeta | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [clientSaveKey, setClientSaveKey] = useState<string>(() => createClientSaveKey());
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
  const [pendingSwitchAction, setPendingSwitchAction] = useState<
    { readonly kind: 'new' } | { readonly kind: 'open'; readonly orderId: string } | null
  >(null);

  const refreshUnpaidOrders = useCallback(async () => {
    setUnpaidLoading(true);
    setUnpaidError(null);
    try {
      const list = await orderService.listUnpaidOrders();
      setUnpaidOrders(list);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể đọc danh sách đơn chờ trên máy.';
      setUnpaidError(message);
    } finally {
      setUnpaidLoading(false);
    }
  }, [orderService]);

  useEffect(() => {
    if (orderService === DEFAULT_ORDER_SERVICE && !isTauriRuntime()) {
      return;
    }
    void refreshUnpaidOrders();
  }, [orderService, refreshUnpaidOrders]);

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
      if (item.isAvailable === false) {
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

  const runCartMutation = useCallback((mutator: (prev: CartState) => CartState, feedback?: string) => {
    try {
      cartVersionRef.current += 1;
      paymentIdempotencyKeyRef.current = null;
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
  }, []);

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
      runCartMutation(
        (prev) => removeCartItem(prev, lineId),
        'Đã xóa món khỏi đơn',
      );
    },
    [runCartMutation],
  );

  const handleConfirmClearCart = useCallback(() => {
    runCartMutation((prev) => clearCart(prev), 'Đã xóa toàn bộ đơn');
    setClearDialogOpen(false);
  }, [runCartMutation]);

  const handleChangeServiceSelection = useCallback((next: OrderServiceSelection) => {
    cartVersionRef.current += 1;
    paymentIdempotencyKeyRef.current = null;
    setServiceSelection(next);
    setHasUnsavedChanges(true);
    setSaveNotice(null);
    setErrorBanner(null);
  }, []);

  const executeStartNewOrder = useCallback(() => {
    cartSessionRef.current += 1;
    cartVersionRef.current += 1;
    pendingCreatePayloadRef.current = null;
    paymentIdempotencyKeyRef.current = null;
    setCart(createEmptyCart('ĐƠN MỚI'));
    setActiveOrder(null);
    setServiceSelection({
      serviceMode: 'TAKEAWAY',
      tableId: null,
      tableNameSnapshot: '',
    });
    setHasUnsavedChanges(false);
    setClientSaveKey(createClientSaveKey());
    setSaveNotice(null);
    setErrorBanner(null);
    setFeedbackMessage('Đã tạo đơn nháp mới');
    setUnpaidDialogOpen(false);
    setPendingSwitchAction(null);
  }, []);

  const executeOpenOrder = useCallback(
    async (orderId: string) => {
      setOpeningOrderId(orderId);
      setUnpaidError(null);
      try {
        const detail = await orderService.getOrderDetail(orderId);
        const restored = mapOrderDetailToCartState(detail);
        cartSessionRef.current += 1;
        cartVersionRef.current += 1;
        pendingCreatePayloadRef.current = null;
        setCart(restored.cart);
        setActiveOrder(restored.meta);
        setServiceSelection(restored.serviceSelection);
        setHasUnsavedChanges(false);
        setClientSaveKey(createClientSaveKey());
        setSaveNotice({
          type: 'success',
          message: `Đã mở đơn ${detail.order_code} (${detail.total_quantity} món · giữ nguyên giá lúc lưu)`,
        });
        setErrorBanner(null);
        setFeedbackMessage(`Đang chỉnh sửa đơn ${detail.order_code}`);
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
    [orderService],
  );

  const handleSaveOrder = useCallback(async () => {
    if (cart.lines.length === 0 || saveLockRef.current) {
      return;
    }
    if (serviceSelection.serviceMode === 'UNKNOWN') {
      setSaveNotice({
        type: 'error',
        message: 'Đơn cũ chưa ghi nhận hình thức phục vụ. Vui lòng chọn Mang đi hoặc Tại quán trước khi lưu.',
      });
      return;
    }
    if (serviceSelection.serviceMode === 'DINE_IN' && !serviceSelection.tableId) {
      setSaveNotice({
        type: 'error',
        message: 'Vui lòng chọn một bàn đang bật trước khi lưu đơn Tại quán.',
      });
      return;
    }
    saveLockRef.current = true;
    const sessionAtSave = cartSessionRef.current;
    const versionAtSave = cartVersionRef.current;
    setIsSavingOrder(true);
    setSaveNotice(null);
    try {
      const currentPayload = mapCartToSaveOrderInput({
        cart,
        activeOrder,
        clientSaveKey,
        targetStatus: 'OPEN',
        serviceSelection,
      });
      const payload = activeOrder ? currentPayload : pendingCreatePayloadRef.current ?? currentPayload;
      if (!activeOrder) {
        pendingCreatePayloadRef.current = payload;
      }
      const saved = await orderService.saveOrder(payload);
      if (sessionAtSave === cartSessionRef.current) {
        const synced = mapOrderDetailToCartState(saved);
        const changedDuringSave = versionAtSave !== cartVersionRef.current;
        const payloadWasOlder = JSON.stringify(payload) !== JSON.stringify(currentPayload);
        if (!changedDuringSave && !payloadWasOlder) {
          setCart(synced.cart);
          setServiceSelection(synced.serviceSelection);
          setHasUnsavedChanges(false);
        } else {
          setHasUnsavedChanges(true);
        }
        setActiveOrder(synced.meta);
        pendingCreatePayloadRef.current = null;
        setSaveNotice({
          type: 'success',
          message: changedDuringSave || payloadWasOlder
            ? `Đã lưu đơn ${saved.order_code}; giỏ hiện tại còn thay đổi chưa lưu.`
            : `Đã lưu đơn ${saved.order_code} (lần ${saved.revision})`,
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
  }, [activeOrder, cart, clientSaveKey, orderService, refreshUnpaidOrders, serviceSelection]);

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
      if (serviceSelection.serviceMode === 'UNKNOWN') {
        throw new Error('Vui lòng chọn Mang đi hoặc Tại quán cho đơn cũ trước khi thanh toán.');
      }
      if (serviceSelection.serviceMode === 'DINE_IN' && !serviceSelection.tableId) {
        throw new Error('Vui lòng chọn một bàn đang bật cho đơn Tại quán trước khi thanh toán.');
      }

      let orderForPayment = activeOrder;
      if (!orderForPayment || hasUnsavedChanges) {
        const currentPayload = mapCartToSaveOrderInput({
          cart,
          activeOrder: orderForPayment,
          clientSaveKey,
          targetStatus: 'OPEN',
          serviceSelection,
        });
        const payload = orderForPayment
          ? currentPayload
          : pendingCreatePayloadRef.current ?? currentPayload;
        if (!orderForPayment) {
          pendingCreatePayloadRef.current = payload;
        }
        const saved = await orderService.saveOrder(payload);
        const synced = mapOrderDetailToCartState(saved);
        orderForPayment = synced.meta;
        setActiveOrder(synced.meta);
        setCart(synced.cart);
        setServiceSelection(synced.serviceSelection);
        setHasUnsavedChanges(false);
        pendingCreatePayloadRef.current = null;
      }

      if (!paymentIdempotencyKeyRef.current) {
        paymentIdempotencyKeyRef.current = createPaymentIdempotencyKey();
      }

      const confirmPayment = orderService.confirmCashPayment ?? confirmCashPaymentInSqlite;
      const payment = await confirmPayment({
        order_id: orderForPayment.orderId,
        expected_revision: orderForPayment.revision,
        tendered_vnd: tenderedVnd,
        idempotency_key: paymentIdempotencyKeyRef.current,
      });

      const paidOrderCode = orderForPayment.orderCode;
      cartSessionRef.current += 1;
      cartVersionRef.current += 1;
      pendingCreatePayloadRef.current = null;
      paymentIdempotencyKeyRef.current = null;
      setCart(createEmptyCart('ĐƠN MỚI'));
      setActiveOrder(null);
      setServiceSelection({
        serviceMode: 'TAKEAWAY',
        tableId: null,
        tableNameSnapshot: '',
      });
      setHasUnsavedChanges(false);
      setClientSaveKey(createClientSaveKey());
      setSaveNotice(null);
      setErrorBanner(null);
      setFeedbackMessage(`Đã thanh toán đơn ${paidOrderCode}`);
      void refreshUnpaidOrders();

      return {
        orderCode: paidOrderCode,
        paymentId: payment.payment_id,
        method: 'CASH',
        amountVnd: payment.amount_vnd,
        tenderedVnd: payment.tendered_vnd,
        changeVnd: payment.change_vnd,
        printStatus: payment.auto_print_status ?? null,
        printError: payment.auto_print_error ?? null,
        labelCount: payment.label_count ?? null,
        labelQueueError: payment.label_queue_error ?? null,
      };
    },
    [
      activeOrder,
      cart,
      clientSaveKey,
      hasUnsavedChanges,
      orderService,
      refreshUnpaidOrders,
      serviceSelection,
    ],
  );

  const handlePrepareQrOrder = useCallback(async (): Promise<PreparedQrOrder> => {
    if (cart.lines.length === 0) {
      throw new Error('Giỏ hàng đang trống, không thể tạo mã VietQR.');
    }
    if (serviceSelection.serviceMode === 'UNKNOWN') {
      throw new Error('Vui lòng chọn Mang đi hoặc Tại quán cho đơn cũ trước khi tạo mã VietQR.');
    }
    if (serviceSelection.serviceMode === 'DINE_IN' && !serviceSelection.tableId) {
      throw new Error('Vui lòng chọn một bàn đang bật cho đơn Tại quán.');
    }
    if (activeOrder && !hasUnsavedChanges) {
      return {
        orderId: activeOrder.orderId,
        orderCode: activeOrder.orderCode,
        revision: activeOrder.revision,
        totalVnd: cartTotals.totalVnd,
      };
    }

    const currentPayload = mapCartToSaveOrderInput({
      cart,
      activeOrder,
      clientSaveKey,
      targetStatus: 'OPEN',
      serviceSelection,
    });
    const payload = activeOrder
      ? currentPayload
      : pendingCreatePayloadRef.current ?? currentPayload;
    if (!activeOrder) {
      pendingCreatePayloadRef.current = payload;
    }

    const saved = await orderService.saveOrder(payload);
    const synced = mapOrderDetailToCartState(saved);
    setActiveOrder(synced.meta);
    setCart(synced.cart);
    setServiceSelection(synced.serviceSelection);
    setHasUnsavedChanges(false);
    pendingCreatePayloadRef.current = null;
    void refreshUnpaidOrders();

    return {
      orderId: synced.meta.orderId,
      orderCode: synced.meta.orderCode,
      revision: synced.meta.revision,
      totalVnd: saved.total_vnd,
    };
  }, [
    activeOrder,
    cart,
    cartTotals.totalVnd,
    clientSaveKey,
    hasUnsavedChanges,
    orderService,
    refreshUnpaidOrders,
    serviceSelection,
  ]);

  const handleCreatePayosQrLink = useCallback(
    async (preparedOrder: PreparedQrOrder, forceNew = false): Promise<PayosQrPaymentLinkDto> => {
      const createFn = orderService.createPayosQrLink ?? createPayosQrLinkViaTauri;
      return createFn({
        order_id: preparedOrder.orderId,
        expected_revision: preparedOrder.revision,
        force_new: forceNew,
      });
    },
    [orderService],
  );

  const handleVerifyPayosQrPayment = useCallback(
    async (
      preparedOrder: PreparedQrOrder,
      payosOrderCode: number,
    ): Promise<SepayCheckoutCheckResult> => {
      const verifyFn = orderService.verifyPayosQrPayment ?? verifyPayosQrPaymentViaTauri;
      const result = await verifyFn({
        order_id: preparedOrder.orderId,
        expected_revision: preparedOrder.revision,
        payos_order_code: payosOrderCode,
      });

      if (result.status === 'CONFIRMED' && result.payment) {
        const payment = result.payment;
        const paidOrderCode = preparedOrder.orderCode;
        cartSessionRef.current += 1;
        cartVersionRef.current += 1;
        pendingCreatePayloadRef.current = null;
        paymentIdempotencyKeyRef.current = null;
        setCart(createEmptyCart('ĐƠN MỚI'));
        setActiveOrder(null);
        setServiceSelection({
          serviceMode: 'TAKEAWAY',
          tableId: null,
          tableNameSnapshot: '',
        });
        setHasUnsavedChanges(false);
        setClientSaveKey(createClientSaveKey());
        setSaveNotice(null);
        setErrorBanner(null);
        setFeedbackMessage(
          payment.auto_print_status === 'PRINTED'
            ? `payOS đã xác nhận đơn ${paidOrderCode} · Đã gửi lệnh in bill`
            : `payOS đã xác nhận đơn ${paidOrderCode} · Kiểm tra hàng đợi in bill`,
        );
        void refreshUnpaidOrders();

        return {
          status: 'CONFIRMED',
          message: result.message,
          matchedReference: result.matched_reference,
          observedAmountVnd: result.observed_amount_vnd,
          completedPayment: {
            orderCode: paidOrderCode,
            paymentId: payment.payment_id,
            method: 'BANK_TRANSFER_QR',
            amountVnd: payment.amount_vnd,
            tenderedVnd: payment.tendered_vnd,
            changeVnd: 0,
            printStatus: payment.auto_print_status ?? null,
            printError: payment.auto_print_error ?? null,
            labelCount: payment.label_count ?? null,
            labelQueueError: payment.label_queue_error ?? null,
            bankReference: result.matched_reference,
            verificationSource: 'PAYOS',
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
    [orderService, refreshUnpaidOrders],
  );

  const handleVerifySepayQrPayment = useCallback(
    async (preparedOrder: PreparedQrOrder): Promise<SepayCheckoutCheckResult> => {
      const verifyFn = orderService.verifySepayQrPayment ?? verifySepayQrPaymentViaTauri;
      const result = await verifyFn({
        order_id: preparedOrder.orderId,
        expected_revision: preparedOrder.revision,
      });

      if (result.status === 'CONFIRMED' && result.payment) {
        const payment = result.payment;
        const paidOrderCode = preparedOrder.orderCode;
        cartSessionRef.current += 1;
        cartVersionRef.current += 1;
        pendingCreatePayloadRef.current = null;
        paymentIdempotencyKeyRef.current = null;
        setCart(createEmptyCart('ĐƠN MỚI'));
        setActiveOrder(null);
        setServiceSelection({
          serviceMode: 'TAKEAWAY',
          tableId: null,
          tableNameSnapshot: '',
        });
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

        return {
          status: 'CONFIRMED',
          message: result.message,
          matchedReference: result.matched_reference,
          observedAmountVnd: result.observed_amount_vnd,
          completedPayment: {
            orderCode: paidOrderCode,
            paymentId: payment.payment_id,
            method: 'BANK_TRANSFER_QR',
            amountVnd: payment.amount_vnd,
            tenderedVnd: payment.tendered_vnd,
            changeVnd: 0,
            printStatus: payment.auto_print_status ?? null,
            printError: payment.auto_print_error ?? null,
            labelCount: payment.label_count ?? null,
            labelQueueError: payment.label_queue_error ?? null,
            bankReference: result.matched_reference,
            verificationSource: 'SEPAY',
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
    [orderService, refreshUnpaidOrders],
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
      if (serviceSelection.serviceMode === 'UNKNOWN') {
        throw new Error('Vui lòng chọn Mang đi hoặc Tại quán cho đơn cũ trước khi thanh toán.');
      }
      if (serviceSelection.serviceMode === 'DINE_IN' && !serviceSelection.tableId) {
        throw new Error('Vui lòng chọn một bàn đang bật cho đơn Tại quán trước khi thanh toán.');
      }

      let orderForPayment = activeOrder;
      let amountDue = cartTotals.totalVnd;
      if (!orderForPayment || hasUnsavedChanges) {
        const currentPayload = mapCartToSaveOrderInput({
          cart,
          activeOrder: orderForPayment,
          clientSaveKey,
          targetStatus: 'OPEN',
          serviceSelection,
        });
        const payload = orderForPayment
          ? currentPayload
          : pendingCreatePayloadRef.current ?? currentPayload;
        if (!orderForPayment) {
          pendingCreatePayloadRef.current = payload;
        }
        const saved = await orderService.saveOrder(payload);
        const synced = mapOrderDetailToCartState(saved);
        orderForPayment = synced.meta;
        amountDue = saved.total_vnd;
        setActiveOrder(synced.meta);
        setCart(synced.cart);
        setServiceSelection(synced.serviceSelection);
        setHasUnsavedChanges(false);
        pendingCreatePayloadRef.current = null;
      }

      if (!paymentIdempotencyKeyRef.current) {
        paymentIdempotencyKeyRef.current = createPaymentIdempotencyKey();
      }

      const confirmQr = orderService.confirmQrPayment ?? confirmQrPaymentInSqlite;
      const payment = await confirmQr({
        order_id: orderForPayment.orderId,
        expected_revision: orderForPayment.revision,
        tendered_vnd: amountDue,
        idempotency_key: paymentIdempotencyKeyRef.current,
      }, bankReference.trim());

      const paidOrderCode = orderForPayment.orderCode;
      cartSessionRef.current += 1;
      cartVersionRef.current += 1;
      pendingCreatePayloadRef.current = null;
      paymentIdempotencyKeyRef.current = null;
      setCart(createEmptyCart('ĐƠN MỚI'));
      setActiveOrder(null);
      setServiceSelection({
        serviceMode: 'TAKEAWAY',
        tableId: null,
        tableNameSnapshot: '',
      });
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

        return {
          orderCode: paidOrderCode,
          paymentId: payment.payment_id,
          method: 'BANK_TRANSFER_QR',
          amountVnd: payment.amount_vnd,
          tenderedVnd: payment.tendered_vnd,
          changeVnd: 0,
          printStatus: payment.auto_print_status ?? null,
          printError: payment.auto_print_error ?? null,
          labelCount: payment.label_count ?? null,
          labelQueueError: payment.label_queue_error ?? null,
          bankReference: bankReference.trim(),
          verificationSource: 'MANUAL',
        };
    },
    [
      activeOrder,
      cart,
      cartTotals.totalVnd,
      clientSaveKey,
      hasUnsavedChanges,
      orderService,
      operatorRole,
      refreshUnpaidOrders,
      serviceSelection,
    ],
  );

  return (
    <POSLayout
      header={
        <POSHeader
          itemCount={itemsSource.length}
          categoryCount={categories.length}
          cloudSync={cloudSyncIndicator}
          searchValue={searchInput}
          onSearchValueChange={setSearchInput}
          onSearchCommit={setCommittedQuery}
          onClearSearch={handleClearSearch}
          onOpenCashShift={() => setCashShiftDialogOpen(true)}
          onOpenAdminHome={onOpenAdminHome}
          onOpenPrintQueue={onLock ? () => setPrintQueueDialogOpen(true) : undefined}
          onOpenLabelQueue={
            onLock || labelJobsLoader ? () => setLabelQueueDialogOpen(true) : undefined
          }
          onOpenSalesHistory={onLock ? () => setSalesHistoryDialogOpen(true) : undefined}
          onOpenMenuManager={
            onLock && operatorRole !== 'STAFF' ? () => setMenuManagerDialogOpen(true) : undefined
          }
          onOpenStoreSettings={
            onLock && operatorRole !== 'STAFF' ? () => setStoreSettingsDialogOpen(true) : undefined
          }
          onOpenTour={() => setTourOpen(true)}
          operatorName={operatorName}
          onLock={onLock}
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
        />
      }
      catalog={
        <ProductCatalog
          activeCategoryName={activeCategoryName}
          activeCategoryId={activeCategoryId}
          categories={categories}
          onSelectCategory={handleSelectCategory}
          items={visibleItems}
          feedbackMessage={feedbackMessage}
          errorBanner={errorBanner}
          menuWarning={menuWarning}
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
        />
      }
      orderPanel={
        <>
          <OrderPanel
            cart={cart}
            activeOrder={activeOrder}
            serviceSelection={serviceSelection}
            tables={tableCacheStatus.tables}
            tablesStale={tableCacheStatus.stale}
            onChangeServiceSelection={handleChangeServiceSelection}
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
            onOpenCheckout={() => setCheckoutDialogOpen(true)}
            onIncrementLine={handleIncrementLine}
            onDecrementLine={handleDecrementLine}
            onEditLine={handleEditCartLine}
            onRemoveLine={handleRemoveLine}
          />
          <UnpaidOrdersDialog
            open={unpaidDialogOpen}
            orders={unpaidOrders}
            activeOrderId={activeOrder?.orderId ?? null}
            loading={unpaidLoading}
            openingOrderId={openingOrderId}
            errorMessage={unpaidError}
            onClose={() => setUnpaidDialogOpen(false)}
            onRefresh={() => void refreshUnpaidOrders()}
            onSelectOrder={handleRequestSelectOrder}
            onStartNewOrder={handleRequestNewOrder}
          />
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
            cartOrderCode={activeOrder?.orderCode ?? cart.orderCode}
            totals={cartTotals}
            initialTenderInput={initialCheckoutTender}
            storeSettings={storeSettings}
            payosStatus={payosStatus}
            sepayStatus={sepayStatus}
            onClose={() => setCheckoutDialogOpen(false)}
            onConfirmCashPayment={handleConfirmCashPayment}
            onConfirmQrPayment={handleConfirmQrPayment}
            onPrepareQrOrder={handlePrepareQrOrder}
            onCreatePayosQrLink={handleCreatePayosQrLink}
            onVerifyPayosQrPayment={handleVerifyPayosQrPayment}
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
          <CashShiftDialog
            open={cashShiftDialogOpen}
            onClose={() => setCashShiftDialogOpen(false)}
            service={shiftService}
            canManageCash={operatorRole !== 'STAFF'}
          />
          <PrintQueueDialog open={printQueueDialogOpen} onClose={() => setPrintQueueDialogOpen(false)} />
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
          />
          <StoreSettingsDialog
            open={storeSettingsDialogOpen}
            onClose={() => setStoreSettingsDialogOpen(false)}
            onSaved={setStoreSettings}
            onSepayUpdated={setSepayStatus}
            onPayosUpdated={setPayosStatus}
          />
          <ProductTour
            open={tourOpen}
            steps={POS_TOUR_STEPS}
            tourTitle="Hướng dẫn bán hàng"
            onClose={() => setTourOpen(false)}
          />
          {!isTauriRuntime() && readUrlOption('demoDialog') === 'backup' &&
            <BackupDialog open onClose={() => {}} previewMode service={BACKUP_PREVIEW_SERVICE} />}
        </>
      }
    />
  );
}
