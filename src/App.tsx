/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {onAuthStateChanged, signOut, User} from 'firebase/auth';
import {
  BarChart3,
  BookOpenCheck,
  ClipboardList,
  Download,
  Loader2,
  MessageCircle,
  Package,
  Receipt,
  Settings,
  WifiOff,
  X,
} from 'lucide-react';
import {auth} from './firebase';
import {getStarterCatalog, getStarterUdharCustomers} from './data/defaultCatalog';
import {CATEGORY_LABELS, t} from './i18n/translations';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {usePWAInstall} from './hooks/usePWAInstall';
import {
  addExpenseToDb,
  cancelBillAndRestoreStockToDb,
  deleteExpenseFromDb,
  deleteProductFromDb,
  ensureShopAndSeed,
  fetchShopSettings,
  fetchUserProfile,
  recordBillAndStockToDb,
  recordStockInToDb,
  saveShopSettingsToDb,
  saveUserProfile,
  subscribeToCategoryData,
  updateActiveShopCategory,
  upsertProductToDb,
  upsertUdharCustomerToDb,
} from './services/firestoreSync';
import {
  AdminUser,
  BillRecord,
  Language,
  Product,
  ShopCategory,
  ShopExpense,
  ShopSettings,
  StockInLog,
  UdharCustomer,
} from './types';
import {
  formatINR,
  getExpiryStatus,
  getLocalDateKey,
  getStockStatus,
  shareBillOnWhatsApp,
  shareUdharOnWhatsApp,
} from './utils/billing';
import {
  chimeForProductBatch,
  evaluateAndChimeOnInventoryChange,
  installAudioContextAutoUnlock,
} from './utils/audioAlert';
import {
  computeSalesDashboardMetrics,
  shareSalesReportOnWhatsApp,
} from './utils/salesAnalytics';
import {
  QueuedWhatsAppPdf,
  readWhatsAppQueue,
  removeQueuedWhatsAppPdf,
  subscribeWhatsAppQueue,
} from './utils/whatsappQueue';
import {LoginSetupScreen} from './components/LoginSetupScreen';
import {BillingView} from './components/BillingView';
import {AnalyticsDashboardView} from './components/AnalyticsDashboardView';
import {UdharView} from './components/UdharView';
import {StockInventoryView} from './components/StockInventoryView';
import {AdminLedgerView} from './components/AdminLedgerView';
import {SettingsView} from './components/SettingsView';
import {LanguageSelector} from './components/LanguageSelector';

const STORAGE_KEYS = {
  lang: 'dukaansathi_lang_v3',
  shopDataPrefix: 'dukaansathi_shopdata_v4_',
  adminPrefix: 'dukaansathi_admin_v4_',
  activeCatPrefix: 'dukaansathi_activecat_v4_',
  settingsPrefix: 'dukaansathi_settings_v4_',
};

interface ShopBucket {
  products: Product[];
  bills: BillRecord[];
  stockLogs: StockInLog[];
  udharCustomers: UdharCustomer[];
  expenses: ShopExpense[];
}

type ActiveTab = 'billing' | 'dashboard' | 'udhar' | 'stock' | 'ledger' | 'settings';

const EMPTY_BUCKET: ShopBucket = {
  products: [],
  bills: [],
  stockLogs: [],
  udharCustomers: [],
  expenses: [],
};

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors
  }
}

function cacheBucket(uid: string, category: ShopCategory, bucket: ShopBucket): void {
  writeStored(`${STORAGE_KEYS.shopDataPrefix}${uid}_${category}`, bucket);
}

function readCachedBucket(uid: string, category: ShopCategory): ShopBucket {
  const raw = readStored<Partial<ShopBucket>>(
    `${STORAGE_KEYS.shopDataPrefix}${uid}_${category}`,
    EMPTY_BUCKET
  );
  return {
    products: Array.isArray(raw.products) ? raw.products : [],
    bills: Array.isArray(raw.bills) ? raw.bills : [],
    stockLogs: Array.isArray(raw.stockLogs) ? raw.stockLogs : [],
    udharCustomers: Array.isArray(raw.udharCustomers) ? raw.udharCustomers : [],
    expenses: Array.isArray(raw.expenses) ? raw.expenses : [],
  };
}

function cacheAdmin(uid: string, admin: AdminUser): void {
  writeStored(`${STORAGE_KEYS.adminPrefix}${uid}`, admin);
}

function readCachedAdmin(uid: string): AdminUser | null {
  return readStored<AdminUser | null>(`${STORAGE_KEYS.adminPrefix}${uid}`, null);
}

function cacheSettings(uid: string, settings: ShopSettings): void {
  writeStored(`${STORAGE_KEYS.activeCatPrefix}${uid}`, settings.category);
  writeStored(`${STORAGE_KEYS.settingsPrefix}${uid}_${settings.category}`, settings);
}

function readCachedSettings(uid: string, category?: ShopCategory): ShopSettings | null {
  const cat =
    category || readStored<ShopCategory | null>(`${STORAGE_KEYS.activeCatPrefix}${uid}`, null);
  if (!cat) return null;
  return readStored<ShopSettings | null>(`${STORAGE_KEYS.settingsPrefix}${uid}_${cat}`, null);
}

export default function App() {
  const [lang, setLang] = useState<Language>(() => readStored(STORAGE_KEYS.lang, 'en'));
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [shopBucket, setShopBucket] = useState<ShopBucket>(EMPTY_BUCKET);

  const [activeTab, setActiveTab] = useState<ActiveTab>('billing');
  const [queuedWaPdfs, setQueuedWaPdfs] = useState<QueuedWhatsAppPdf[]>([]);
  const isOnline = useOnlineStatus();
  const {isInstallable, isInstalled, install} = usePWAInstall();
  const skipNextAuthLookupRef = useRef(false);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.lang, JSON.stringify(lang));
  }, [lang]);

  // Keep queued WhatsApp PDFs reactive per signed-in user & active shop
  useEffect(() => {
    if (!fbUser?.uid || !settings?.category) {
      setQueuedWaPdfs([]);
      return;
    }
    const refresh = () => {
      setQueuedWaPdfs(readWhatsAppQueue(fbUser.uid, settings.category));
    };
    refresh();
    return subscribeWhatsAppQueue(refresh);
  }, [fbUser?.uid, settings?.category]);

  const hydrateSignedInUser = async (
    uid: string,
    email: string,
    draft?: Partial<AdminUser>
  ): Promise<boolean> => {
    setLoadingProfile(true);
    try {
      // 1. Immediately hydrate from localStorage cache so offline reloads work instantaneously
      const cachedAdmin = readCachedAdmin(uid);
      const cachedSettings = readCachedSettings(uid);
      if (cachedAdmin && cachedSettings) {
        setAdmin(cachedAdmin);
        setShopBucket(readCachedBucket(uid, cachedSettings.category));
        setSettings(cachedSettings);
      }

      // 2. Query Firestore (reads from IndexedDB cache offline, or live server online)
      const profile = await fetchUserProfile(uid);
      if (!profile) {
        if (cachedAdmin && cachedSettings) {
          // Reconcile parent user/shop docs in Firestore so child collection writes pass `shopExists()`
          if (typeof navigator === 'undefined' || navigator.onLine) {
            void saveUserProfile(
              uid,
              cachedAdmin,
              email || cachedAdmin.email || '',
              cachedSettings.category
            ).then(() =>
              ensureShopAndSeed(
                uid,
                cachedSettings,
                getStarterCatalog(cachedSettings.category),
                getStarterUdharCustomers(cachedSettings.category)
              )
            );
          }
          return true;
        }
        setAdmin(
          draft?.name
            ? {
                uid,
                email,
                name: draft.name,
                phone: draft.phone || '',
                pin: draft.pin || '',
                isFirstAdmin: true,
                loggedInAt: new Date().toISOString(),
              }
            : null
        );
        setSettings(null);
        return false;
      }

      const nextAdmin: AdminUser = {
        uid,
        email: profile.email || email,
        name: profile.name,
        phone: profile.phone,
        pin: profile.pin,
        isFirstAdmin: true,
        loggedInAt: new Date().toISOString(),
      };
      cacheAdmin(uid, nextAdmin);
      setAdmin(nextAdmin);

      const remoteShop = await fetchShopSettings(uid, profile.activeCategory);
      const cachedShop = readCachedSettings(uid, profile.activeCategory);
      const shop = remoteShop || cachedShop;

      if (!shop) {
        setSettings(null);
        return false;
      }

      if (!remoteShop && cachedShop && (typeof navigator === 'undefined' || navigator.onLine)) {
        void ensureShopAndSeed(
          uid,
          cachedShop,
          getStarterCatalog(cachedShop.category),
          getStarterUdharCustomers(cachedShop.category)
        );
      }

      cacheSettings(uid, shop);
      setShopBucket(readCachedBucket(uid, shop.category));
      setSettings(shop);
      return true;
    } finally {
      setLoadingProfile(false);
    }
  };

  useEffect(() => {
    return installAudioContextAutoUnlock();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);

      if (!user) {
        setAdmin(null);
        setSettings(null);
        setShopBucket(EMPTY_BUCKET);
        setAuthReady(true);
        return;
      }

      if (skipNextAuthLookupRef.current) {
        skipNextAuthLookupRef.current = false;
        setAuthReady(true);
        return;
      }

      try {
        await hydrateSignedInUser(user.uid, user.email || '');
      } catch (err) {
        console.error('Failed to hydrate user profile:', err);
      } finally {
        setAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  // Real-time Firestore sync scoped strictly to signed-in UID + active shop category
  useEffect(() => {
    if (!authReady || !fbUser?.uid || !settings?.category) return;
    const uid = fbUser.uid;
    const category = settings.category;

    const unsubscribe = subscribeToCategoryData(uid, category, {
      onProducts: (products) => {
        setShopBucket((prev) => {
          const next = {...prev, products};
          cacheBucket(uid, category, next);
          return next;
        });
      },
      onBills: (bills) => {
        setShopBucket((prev) => {
          const next = {...prev, bills};
          cacheBucket(uid, category, next);
          return next;
        });
      },
      onStockLogs: (stockLogs) => {
        setShopBucket((prev) => {
          const next = {...prev, stockLogs};
          cacheBucket(uid, category, next);
          return next;
        });
      },
      onUdhar: (udharCustomers) => {
        setShopBucket((prev) => {
          const next = {...prev, udharCustomers};
          cacheBucket(uid, category, next);
          return next;
        });
      },
      onExpenses: (expenses) => {
        setShopBucket((prev) => {
          const next = {...prev, expenses};
          cacheBucket(uid, category, next);
          return next;
        });
      },
    });

    return unsubscribe;
  }, [authReady, fbUser?.uid, settings?.category]);

  const handlePrepareAuth = () => {
    skipNextAuthLookupRef.current = true;
  };

  const handleAuthSuccess = async (
    uid: string,
    email: string,
    draft?: Partial<AdminUser>
  ): Promise<boolean> => {
    return hydrateSignedInUser(uid, email, draft);
  };

  const handleSetupComplete = async (newAdmin: AdminUser, newSettings: ShopSettings) => {
    if (!fbUser?.uid) return;
    const uid = fbUser.uid;
    const email = fbUser.email || newAdmin.email || '';

    const starterProds = getStarterCatalog(newSettings.category);
    const starterUdhar = getStarterUdharCustomers(newSettings.category);
    const adminObj: AdminUser = {...newAdmin, uid, email};

    // Persist locally immediately so offline setup works seamlessly
    cacheAdmin(uid, adminObj);
    cacheSettings(uid, newSettings);
    const existingLocalBucket = readCachedBucket(uid, newSettings.category);
    if (existingLocalBucket.products.length === 0) {
      cacheBucket(uid, newSettings.category, {
        products: starterProds,
        bills: [],
        stockLogs: [],
        udharCustomers: starterUdhar,
        expenses: [],
      });
    }

    await saveUserProfile(uid, newAdmin, email, newSettings.category);
    const mergedSettings = await ensureShopAndSeed(
      uid,
      newSettings,
      starterProds,
      starterUdhar
    );

    cacheSettings(uid, mergedSettings);
    setAdmin(adminObj);
    setShopBucket(readCachedBucket(uid, mergedSettings.category));
    setSettings(mergedSettings);
    setActiveTab('billing');
  };

  const handleSaveSettings = async (updated: ShopSettings) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;

    if (updated.category !== settings.category) {
      const existingLocal = readCachedBucket(uid, updated.category);
      const starterProds = getStarterCatalog(updated.category);
      const starterUdhar = getStarterUdharCustomers(updated.category);
      if (existingLocal.products.length === 0) {
        cacheBucket(uid, updated.category, {
          products: starterProds,
          bills: [],
          stockLogs: [],
          udharCustomers: starterUdhar,
          expenses: [],
        });
      }

      await updateActiveShopCategory(uid, updated.category);
      const existingShop =
        (await fetchShopSettings(uid, updated.category)) ||
        readCachedSettings(uid, updated.category);
      const nextSettings = existingShop || updated;

      const merged = await ensureShopAndSeed(uid, nextSettings, starterProds, starterUdhar);
      cacheSettings(uid, merged);
      setShopBucket(readCachedBucket(uid, merged.category));
      setSettings(merged);
    } else {
      cacheSettings(uid, updated);
      setSettings(updated);
      await saveShopSettingsToDb(uid, updated);
    }
  };

  const handleSaveProduct = (prod: Product) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    const enforced: Product = {...prod, category};
    const existingProd = shopBucket.products.find((p) => p.id === enforced.id);
    const exists = Boolean(existingProd);

    evaluateAndChimeOnInventoryChange(existingProd ? [existingProd] : [], [enforced]);

    setShopBucket((prev) => {
      const idx = prev.products.findIndex((p) => p.id === enforced.id);
      const nextProducts =
        idx > -1
          ? prev.products.map((p, i) => (i === idx ? enforced : p))
          : [enforced, ...prev.products];
      const next = {...prev, products: nextProducts};
      cacheBucket(uid, category, next);
      return next;
    });

    void upsertProductToDb(uid, enforced, exists);
  };

  const handleDeleteProduct = (productId: string) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    setShopBucket((prev) => {
      const next = {
        ...prev,
        products: prev.products.filter((p) => p.id !== productId),
      };
      cacheBucket(uid, category, next);
      return next;
    });
    void deleteProductFromDb(uid, category, productId);
  };

  const prepareUdharMutation = (
    currentList: UdharCustomer[],
    params: {
      name: string;
      phone: string;
      amount: number;
      note: string;
      billNumber?: string;
    }
  ): {nextList: UdharCustomer[]; customer: UdharCustomer; isNew: boolean} => {
    const now = new Date().toISOString();
    const cleanPhone = params.phone.replace(/\D/g, '').slice(-10);
    const idx = currentList.findIndex(
      (c) =>
        (cleanPhone && c.phone === cleanPhone) ||
        c.name.toLowerCase() === params.name.trim().toLowerCase()
    );

    const tx = {
      id: `utx-${Date.now()}`,
      createdAt: now,
      type: 'credit_given' as const,
      amount: params.amount,
      note: params.note,
      billNumber: params.billNumber,
    };

    if (idx > -1) {
      const copy = [...currentList];
      const existing = copy[idx];
      const nextCredit = Number((existing.totalCredit + params.amount).toFixed(2));
      const updatedCustomer: UdharCustomer = {
        ...existing,
        phone: cleanPhone || existing.phone,
        totalCredit: nextCredit,
        balanceDue: Number((nextCredit - existing.totalPaid).toFixed(2)),
        updatedAt: now,
        history: [tx, ...existing.history].slice(0, 100),
      };
      copy[idx] = updatedCustomer;
      return {nextList: copy, customer: updatedCustomer, isNew: false};
    }

    const newCust: UdharCustomer = {
      id: `udh-${Date.now()}`,
      name: params.name.trim(),
      phone: cleanPhone,
      totalCredit: params.amount,
      totalPaid: 0,
      balanceDue: params.amount,
      updatedAt: now,
      history: [tx],
    };
    return {nextList: [newCust, ...currentList], customer: newCust, isNew: true};
  };

  const handleAddUdhar = (params: {
    name: string;
    phone: string;
    amount: number;
    note: string;
    billNumber?: string;
  }) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    const {nextList, customer, isNew} = prepareUdharMutation(shopBucket.udharCustomers, params);
    setShopBucket((prev) => {
      const next = {...prev, udharCustomers: nextList};
      cacheBucket(uid, category, next);
      return next;
    });
    void upsertUdharCustomerToDb(uid, category, customer, isNew);
  };

  const handleReceiveUdharPayment = (params: {
    customerId: string;
    amount: number;
    paymentMode: 'cash' | 'upi' | 'bank';
    note: string;
  }) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    const now = new Date().toISOString();
    const target = shopBucket.udharCustomers.find((c) => c.id === params.customerId);
    if (!target) return;

    const nextPaid = Number((target.totalPaid + params.amount).toFixed(2));
    const nextDue = Math.max(0, Number((target.totalCredit - nextPaid).toFixed(2)));
    const updatedCustomer: UdharCustomer = {
      ...target,
      totalPaid: nextPaid,
      balanceDue: nextDue,
      updatedAt: now,
      history: [
        {
          id: `utx-${Date.now()}`,
          createdAt: now,
          type: 'payment_received' as const,
          amount: params.amount,
          note: params.note,
          paymentMode: params.paymentMode,
        },
        ...target.history,
      ].slice(0, 100),
    };

    setShopBucket((prev) => {
      const next = {
        ...prev,
        udharCustomers: prev.udharCustomers.map((c) =>
          c.id === params.customerId ? updatedCustomer : c
        ),
      };
      cacheBucket(uid, category, next);
      return next;
    });
    void upsertUdharCustomerToDb(uid, category, updatedCustomer, false);
  };

  const handleUpdateUdharCustomerPhone = (customerId: string, phone: string) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);
    if (!cleanPhone) return;
    const target = shopBucket.udharCustomers.find((c) => c.id === customerId);
    if (!target || target.phone === cleanPhone) return;

    const updatedCustomer: UdharCustomer = {
      ...target,
      phone: cleanPhone,
      updatedAt: new Date().toISOString(),
    };
    setShopBucket((prev) => {
      const next = {
        ...prev,
        udharCustomers: prev.udharCustomers.map((c) =>
          c.id === customerId ? updatedCustomer : c
        ),
      };
      cacheBucket(uid, category, next);
      return next;
    });
    void upsertUdharCustomerToDb(uid, category, updatedCustomer, false);
  };

  const handleCompleteBill = (bill: BillRecord) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;

    const stockUpdates: {id: string; stockQty: number}[] = [];
    const nextProducts = shopBucket.products.map((prod) => {
      const soldLines = bill.items.filter((i) => i.productId === prod.id);
      if (soldLines.length === 0) return prod;
      const soldTotal = soldLines.reduce((s, i) => s + i.quantity, 0);
      const nextQty = Math.max(0, Number((prod.stockQty - soldTotal).toFixed(3)));
      stockUpdates.push({id: prod.id, stockQty: nextQty});
      return {
        ...prod,
        stockQty: nextQty,
        updatedAt: new Date().toISOString(),
      };
    });

    const itemsSummary = bill.items
      .map((i) => `${i.name} (${i.weightLabel || `${i.quantity} ${i.unit}`})`)
      .join(', ');

    let udharUpdate: {customer: UdharCustomer; isNew: boolean} | undefined;
    let nextUdhar = shopBucket.udharCustomers;

    const udharAmountForBill =
      bill.paymentMode === 'udhar'
        ? bill.totalAmount
        : bill.paymentMode === 'split'
        ? Math.max(0, Number(bill.paymentSplit?.udhar) || 0)
        : 0;

    if (udharAmountForBill > 0 && bill.customerName) {
      const res = prepareUdharMutation(shopBucket.udharCustomers, {
        name: bill.customerName,
        phone: bill.customerPhone || '',
        amount: udharAmountForBill,
        note: `Bill ${bill.billNumber}: ${itemsSummary}`,
        billNumber: bill.billNumber,
      });
      nextUdhar = res.nextList;
      udharUpdate = {customer: res.customer, isNew: res.isNew};
    }

    evaluateAndChimeOnInventoryChange(shopBucket.products, nextProducts);

    setShopBucket((prev) => {
      const next = {
        ...prev,
        products: nextProducts,
        bills: [bill, ...prev.bills],
        udharCustomers: nextUdhar,
      };
      cacheBucket(uid, category, next);
      return next;
    });

    void recordBillAndStockToDb(uid, category, bill, stockUpdates, udharUpdate);
  };

  const handleCancelBill = (billId: string) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    const target = shopBucket.bills.find((b) => b.id === billId && b.status === 'completed');
    if (!target) return;

    const restoredProducts: {id: string; stockQty: number}[] = [];
    const nextProducts = shopBucket.products.map((prod) => {
      const lines = target.items.filter((i) => i.productId === prod.id);
      if (lines.length === 0) return prod;
      const restoreQty = lines.reduce((s, i) => s + i.quantity, 0);
      const nextQty = Number((prod.stockQty + restoreQty).toFixed(3));
      restoredProducts.push({id: prod.id, stockQty: nextQty});
      return {
        ...prod,
        stockQty: nextQty,
        updatedAt: new Date().toISOString(),
      };
    });

    // Reverse any Udhar credit that this cancelled bill added
    const udharToReverse =
      target.paymentMode === 'udhar'
        ? target.totalAmount
        : target.paymentMode === 'split'
        ? Math.max(0, Number(target.paymentSplit?.udhar) || 0)
        : 0;

    let udharReversal: UdharCustomer | undefined;
    let nextUdharList = shopBucket.udharCustomers;

    if (udharToReverse > 0 && (target.customerName || target.customerPhone)) {
      const cleanPhone = (target.customerPhone || '').replace(/\D/g, '').slice(-10);
      const targetName = (target.customerName || '').trim().toLowerCase();
      const idx = shopBucket.udharCustomers.findIndex(
        (c) =>
          (cleanPhone && c.phone === cleanPhone) ||
          (targetName && c.name.trim().toLowerCase() === targetName)
      );
      if (idx > -1) {
        const existing = shopBucket.udharCustomers[idx];
        const nextCredit = Math.max(0, Number((existing.totalCredit - udharToReverse).toFixed(2)));
        const nextDue = Math.max(0, Number((nextCredit - existing.totalPaid).toFixed(2)));
        const nowIso = new Date().toISOString();
        udharReversal = {
          ...existing,
          totalCredit: nextCredit,
          balanceDue: nextDue,
          updatedAt: nowIso,
          history: [
            {
              id: `utx-rev-${Date.now()}`,
              createdAt: nowIso,
              type: 'payment_received' as const,
              amount: udharToReverse,
              note: `Cancelled Bill ${target.billNumber} (Udhar reversed)`,
              billNumber: target.billNumber,
            },
            ...existing.history,
          ].slice(0, 100),
        };
        nextUdharList = shopBucket.udharCustomers.map((c, i) =>
          i === idx ? udharReversal! : c
        );
      }
    }

    setShopBucket((prev) => {
      const next = {
        ...prev,
        bills: prev.bills.map((b) => (b.id === billId ? {...b, status: 'cancelled' as const} : b)),
        products: nextProducts,
        udharCustomers: nextUdharList,
      };
      cacheBucket(uid, category, next);
      return next;
    });

    void cancelBillAndRestoreStockToDb(uid, category, billId, restoredProducts, udharReversal);
  };

  const handleLogStockIn = (log: StockInLog, newProducts: Product[] = []) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    const updatedProducts: {id: string; stockQty: number; price?: number; costPrice?: number}[] = [];
    const fullUpdatedProducts: Product[] = [];

    const existingUpdated = shopBucket.products.map((prod) => {
      const added = log.items.filter((i) => i.productId === prod.id);
      if (added.length === 0) return prod;
      const totalAdded = added.reduce((s, i) => s + i.addedQty, 0);
      const nextQty = Number((prod.stockQty + totalAdded).toFixed(3));
      const lastEntry = added[added.length - 1];
      const nextCost =
        typeof lastEntry.costPrice === 'number' && !isNaN(lastEntry.costPrice) && lastEntry.costPrice >= 0
          ? lastEntry.costPrice
          : prod.costPrice;
      const nextPrice =
        typeof lastEntry.sellingPrice === 'number' && !isNaN(lastEntry.sellingPrice) && lastEntry.sellingPrice > 0
          ? lastEntry.sellingPrice
          : prod.price;
      const updatedProd: Product = {
        ...prod,
        stockQty: nextQty,
        price: nextPrice,
        ...(nextCost !== undefined ? {costPrice: nextCost} : {}),
        updatedAt: new Date().toISOString(),
      };
      updatedProducts.push({
        id: prod.id,
        stockQty: nextQty,
        price: nextPrice,
        ...(nextCost !== undefined ? {costPrice: nextCost} : {}),
      });
      fullUpdatedProducts.push(updatedProd);
      return updatedProd;
    });

    const existingIds = new Set(shopBucket.products.map((p) => p.id));
    const uniqueNewProducts = newProducts
      .filter((p) => !existingIds.has(p.id))
      .map((p) => ({...p, category}));

    const nextProducts = [...uniqueNewProducts, ...existingUpdated];

    evaluateAndChimeOnInventoryChange(shopBucket.products, nextProducts);

    setShopBucket((prev) => {
      const next = {
        ...prev,
        stockLogs: [log, ...prev.stockLogs],
        products: nextProducts,
      };
      cacheBucket(uid, category, next);
      return next;
    });

    void recordStockInToDb(
      uid,
      category,
      log,
      updatedProducts,
      uniqueNewProducts,
      fullUpdatedProducts
    );
  };

  const handleAddExpense = (expense: ShopExpense) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;
    const enforced: ShopExpense = {...expense, category};

    setShopBucket((prev) => {
      const next = {
        ...prev,
        expenses: [enforced, ...prev.expenses],
      };
      cacheBucket(uid, category, next);
      return next;
    });

    void addExpenseToDb(uid, enforced);
  };

  const handleDeleteExpense = (expenseId: string) => {
    if (!settings || !fbUser?.uid) return;
    const uid = fbUser.uid;
    const category = settings.category;

    setShopBucket((prev) => {
      const next = {
        ...prev,
        expenses: prev.expenses.filter((e) => e.id !== expenseId),
      };
      cacheBucket(uid, category, next);
      return next;
    });

    void deleteExpenseFromDb(uid, category, expenseId);
  };

  const handleUpdateUpiId = (upiId: string) => {
    if (!settings || !fbUser?.uid) return;
    const updated = {...settings, upiId};
    cacheSettings(fbUser.uid, updated);
    setSettings(updated);
    void saveShopSettingsToDb(fbUser.uid, updated);
  };

  const handleLogout = async () => {
    await signOut(auth);
    setAdmin(null);
    setSettings(null);
    setShopBucket(EMPTY_BUCKET);
    setActiveTab('billing');
  };

  const handleDispatchQueuedPdf = async (item: QueuedWhatsAppPdf) => {
    if (!settings) return;
    if (item.kind === 'bill' && item.bill) {
      const res = await shareBillOnWhatsApp(item.bill, settings, item.customerPhone, lang);
      if (res.method === 'native-share' || res.method === 'whatsapp-web') {
        removeQueuedWhatsAppPdf(item.id);
      }
      return;
    }
    if (item.kind === 'udhar' && item.customerId) {
      const cust = shopBucket.udharCustomers.find((c) => c.id === item.customerId);
      if (cust) {
        const res = await shareUdharOnWhatsApp(
          cust,
          settings,
          item.customerPhone,
          shopBucket.bills
        );
        if (res.method === 'native-share' || res.method === 'whatsapp-web') {
          removeQueuedWhatsAppPdf(item.id);
        }
        return;
      }
    }
    if (item.kind === 'report') {
      const metrics = computeSalesDashboardMetrics(
        shopBucket.bills,
        shopBucket.products.filter((p) => p.category === settings.category),
        15,
        shopBucket.expenses
      );
      const res = await shareSalesReportOnWhatsApp(
        metrics,
        settings,
        item.reportRange || 'today',
        item.customerPhone
      );
      if (res.method === 'native-share' || res.method === 'whatsapp-web') {
        removeQueuedWhatsAppPdf(item.id);
      }
      return;
    }
    removeQueuedWhatsAppPdf(item.id);
  };

  const categoryProducts = useMemo(() => {
    if (!settings) return [];
    return shopBucket.products.filter((p) => p.category === settings.category);
  }, [shopBucket.products, settings]);

  const alertCount = useMemo(() => {
    return categoryProducts.filter((p) => {
      const exp = getExpiryStatus(p.expiryDate);
      const st = getStockStatus(p);
      return exp.state === 'expired' || exp.state === 'soon' || st === 'out' || st === 'low';
    }).length;
  }, [categoryProducts]);

  const prevShopSnapshotRef = useRef<{shopKey: string; products: Product[]} | null>(null);
  useEffect(() => {
    if (!fbUser?.uid || !settings || categoryProducts.length === 0) return;
    const shopKey = `${fbUser.uid}:${settings.category}`;
    const prev = prevShopSnapshotRef.current;

    if (!prev || prev.shopKey !== shopKey) {
      prevShopSnapshotRef.current = {shopKey, products: categoryProducts};
      const sessionAlertKey = `smartshop_session_chime_${shopKey}_${getLocalDateKey()}`;
      let alreadyAlerted = false;
      try {
        alreadyAlerted = sessionStorage.getItem(sessionAlertKey) === '1';
      } catch {
        alreadyAlerted = false;
      }
      if (!alreadyAlerted && alertCount > 0) {
        const triggerOnce = () => {
          try {
            sessionStorage.setItem(sessionAlertKey, '1');
          } catch {
            // ignore
          }
          chimeForProductBatch(categoryProducts);
          window.removeEventListener('pointerdown', triggerOnce, {capture: true});
          window.removeEventListener('keydown', triggerOnce, {capture: true});
        };
        window.addEventListener('pointerdown', triggerOnce, {once: true, capture: true});
        window.addEventListener('keydown', triggerOnce, {once: true, capture: true});
        return () => {
          window.removeEventListener('pointerdown', triggerOnce, {capture: true});
          window.removeEventListener('keydown', triggerOnce, {capture: true});
        };
      }
      return;
    }

    evaluateAndChimeOnInventoryChange(prev.products, categoryProducts);
    prevShopSnapshotRef.current = {shopKey, products: categoryProducts};
  }, [fbUser?.uid, settings, categoryProducts, alertCount]);

  const pendingUdharCount = useMemo(
    () => shopBucket.udharCustomers.filter((c) => c.balanceDue > 0).length,
    [shopBucket.udharCustomers]
  );

  const todayBillsCount = useMemo(() => {
    const todayStr = getLocalDateKey();
    return shopBucket.bills.filter((b) => getLocalDateKey(b.createdAt) === todayStr).length;
  }, [shopBucket.bills]);

  if (!authReady || (loadingProfile && !admin && !settings && !fbUser)) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3 bg-white border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] rounded-[18px] px-9 py-7 text-[#0F3D2E]">
          <Loader2 className="w-7 h-7 animate-spin text-[#C9A24B]" />
          <span className="font-mono-num font-semibold text-xs uppercase tracking-[0.1em]">
            Loading SmartShop...
          </span>
        </div>
      </div>
    );
  }

  if (!fbUser || !admin || !settings) {
    return (
      <LoginSetupScreen
        lang={lang}
        onChangeLang={setLang}
        firebaseUid={fbUser?.uid || null}
        firebaseEmail={fbUser?.email || null}
        existingAdmin={admin}
        existingSettings={settings}
        onPrepareAuth={handlePrepareAuth}
        onAuthSuccess={handleAuthSuccess}
        onComplete={handleSetupComplete}
        onSignOutAuth={handleLogout}
      />
    );
  }

  const categoryLabel =
    settings.category === 'other' && settings.customCategoryName
      ? settings.customCategoryName
      : CATEGORY_LABELS[settings.category][lang];

  const navItems: {id: ActiveTab; label: string; icon: React.FC<{className?: string}>}[] = [
    {id: 'billing', label: t(lang, 'tabBilling'), icon: Receipt},
    {id: 'dashboard', label: t(lang, 'tabDashboard'), icon: BarChart3},
    {id: 'udhar', label: t(lang, 'tabUdhar'), icon: BookOpenCheck},
    {id: 'stock', label: t(lang, 'tabStock'), icon: Package},
    {id: 'ledger', label: t(lang, 'tabLedger'), icon: ClipboardList},
    {id: 'settings', label: t(lang, 'tabSettings'), icon: Settings},
  ];

  return (
    <div className="min-h-screen flex flex-col">
      {/* Boutique Header — Design Variation 3 */}
      <header className="sticky top-0 z-30 h-[64px] bg-white border-b border-[#0F3D2E]/12">
        <div className="max-w-[1600px] mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sm:gap-6">
          <div className="flex items-baseline gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab('billing')}
              className="font-display text-2xl sm:text-[1.85rem] font-bold tracking-[-0.02em] text-[#0F3D2E] whitespace-nowrap shrink-0 truncate max-w-[180px] sm:max-w-[260px] text-left hover:text-[#164E3B] transition-colors"
            >
              {settings.shopName}
            </button>
            <span className="hidden lg:inline font-mono-num text-[11px] uppercase tracking-[0.12em] text-[#C9A24B] font-semibold whitespace-nowrap shrink-0">
              Harvest &amp; Provision
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 lg:gap-7 text-[13px]">
            {navItems.map(({id, label}) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`py-[20px] border-b-2 transition-colors whitespace-nowrap shrink-0 tracking-[0.01em] ${
                    active
                      ? 'border-[#C9A24B] text-[#0F3D2E] font-semibold'
                      : 'border-transparent text-[#6B726F] font-medium hover:text-[#0F3D2E]'
                  }`}
                >
                  {label}
                  {id === 'udhar' && pendingUdharCount > 0 ? ` (${pendingUdharCount})` : ''}
                  {id === 'stock' && alertCount > 0 ? ` (${alertCount})` : ''}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="min-h-[38px] px-3.5 rounded-full bg-[#0F3D2E] text-white font-mono-num text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#164E3B] transition whitespace-nowrap shrink-0 shadow-[0_4px_12px_rgba(15,61,46,0.18)]"
              >
                <Download className="w-3.5 h-3.5 text-[#C9A24B]" />
                <span className="hidden sm:inline">Install</span>
              </button>
            )}
            <LanguageSelector lang={lang} onChange={setLang} compact />
          </div>
        </div>
      </header>

      {/* Deep Forest Shop Status Strip */}
      <div className="bg-[#0F3D2E] text-white">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="px-3 py-0.5 rounded-full bg-[#C9A24B]/20 text-[#C9A24B] border border-[#C9A24B]/35 font-mono-num text-[11px] font-semibold uppercase tracking-[0.06em]">
              {categoryLabel}
            </span>
            {settings.address && (
              <>
                <span aria-hidden="true" className="text-white/35">·</span>
                <span className="truncate max-w-[240px] sm:max-w-md text-white/80 font-mono-num text-[11px]">
                  {settings.address}
                </span>
              </>
            )}
          </div>

          {alertCount > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('stock')}
              className="font-mono-num text-xs font-medium text-[#C9A24B] hover:underline whitespace-nowrap"
            >
              {alertCount} stock / expiry alerts →
            </button>
          )}
        </div>
      </div>

      {/* Offline Mode Indicator + Queued WhatsApp PDFs Strip */}
      {(!isOnline || queuedWaPdfs.length > 0) && (
        <div className="max-w-[1600px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4 space-y-2.5">
          {!isOnline && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-[12px] border border-[#C9A24B]/45 bg-[#F4EEDF] text-[#0F3D2E] text-xs font-medium shadow-[0_4px_14px_rgba(15,61,46,0.04)]">
              <div className="flex items-center gap-2.5">
                <WifiOff className="w-4 h-4 text-[#D9694A] shrink-0" />
                <span>
                  Offline Mode — Billing, Stock, Udhar &amp; PDFs save locally and sync automatically when online.
                </span>
              </div>
            </div>
          )}

          {queuedWaPdfs.length > 0 && (
            <div className="p-3.5 rounded-[14px] border border-[#0F3D2E]/12 bg-white shadow-[0_8px_20px_rgba(15,61,46,0.05)] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono-num font-semibold uppercase tracking-[0.05em] text-[#0F3D2E]">
                  Pending WhatsApp PDFs ({queuedWaPdfs.length})
                </span>
                <span className="text-[11px] font-mono-num text-[#6B726F]">
                  {isOnline ? 'Online — tap Send PDF' : 'Ready when back online'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {queuedWaPdfs.map((qItem) => (
                  <div
                    key={qItem.id}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-[10px] border border-[#0F3D2E]/12 bg-[#FAF6EE] text-xs"
                  >
                    <span className="font-semibold text-[#1E1E1E]">
                      {qItem.customerName}
                      {qItem.customerPhone ? ` (+91 ${qItem.customerPhone})` : ''} ·{' '}
                      {formatINR(qItem.amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDispatchQueuedPdf(qItem)}
                      className="px-2.5 py-1 rounded-[6px] bg-[#0F3D2E] text-white font-mono-num text-[10px] font-semibold uppercase inline-flex items-center gap-1 hover:bg-[#164E3B] transition"
                    >
                      <MessageCircle className="w-3 h-3 text-[#C9A24B]" />
                      <span>Send PDF</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Dismiss queued PDF"
                      onClick={() => removeQueuedWhatsAppPdf(qItem.id)}
                      className="p-0.5 text-[#6B726F] hover:text-[#D9694A]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        {activeTab === 'billing' && (
          <BillingView
            lang={lang}
            uid={fbUser.uid}
            settings={settings}
            products={categoryProducts}
            bills={shopBucket.bills}
            customers={shopBucket.udharCustomers}
            billCountToday={todayBillsCount}
            onAddNewProduct={handleSaveProduct}
            onUpdateUpiId={handleUpdateUpiId}
            onCompleteBill={handleCompleteBill}
            onOpenLedger={() => setActiveTab('ledger')}
          />
        )}

        {activeTab === 'dashboard' && (
          <AnalyticsDashboardView
            lang={lang}
            uid={fbUser.uid}
            settings={settings}
            bills={shopBucket.bills}
            products={categoryProducts}
            customers={shopBucket.udharCustomers}
            expenses={shopBucket.expenses}
            onAddExpense={handleAddExpense}
            onDeleteExpense={handleDeleteExpense}
            onGoToBilling={() => setActiveTab('billing')}
            onGoToStock={() => setActiveTab('stock')}
          />
        )}

        {activeTab === 'udhar' && (
          <UdharView
            lang={lang}
            uid={fbUser.uid}
            settings={settings}
            customers={shopBucket.udharCustomers}
            bills={shopBucket.bills}
            onAddUdhar={handleAddUdhar}
            onReceivePayment={handleReceiveUdharPayment}
            onUpdateCustomerPhone={handleUpdateUdharCustomerPhone}
          />
        )}

        {activeTab === 'stock' && (
          <StockInventoryView
            lang={lang}
            category={settings.category}
            shopName={settings.shopName}
            products={categoryProducts}
            stockLogs={shopBucket.stockLogs}
            onSaveProduct={handleSaveProduct}
            onDeleteProduct={handleDeleteProduct}
            onLogStockIn={handleLogStockIn}
          />
        )}

        {activeTab === 'ledger' && (
          <AdminLedgerView
            lang={lang}
            uid={fbUser.uid}
            admin={admin}
            settings={settings}
            bills={shopBucket.bills}
            stockLogs={shopBucket.stockLogs}
            customers={shopBucket.udharCustomers}
            onCancelBill={handleCancelBill}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            lang={lang}
            settings={settings}
            onChangeLang={setLang}
            onSaveSettings={handleSaveSettings}
            onLogout={() => void handleLogout()}
          />
        )}
      </main>

      {/* Desktop Editorial Footer */}
      <footer className="hidden md:flex items-center justify-between px-8 h-[40px] bg-white border-t border-[#0F3D2E]/12 font-mono-num text-[11px] text-[#98A19D] tracking-[0.05em] mt-auto">
        <span>SMARTSHOP ATELIER — HARVEST EDITION</span>
        <span>TERMINAL READY · SECURE TRANSACTIONS</span>
      </footer>

      {/* Mobile Bottom Tab Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#0F3D2E]/12 pb-safe shadow-[0_-4px_20px_rgba(15,61,46,0.06)]">
        <div className="grid grid-cols-6 h-[62px]">
          {navItems.map(({id, label, icon: Icon}) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium border-t-2 transition-colors ${
                  active
                    ? 'border-[#C9A24B] bg-[#F4EEDF]/70 text-[#0F3D2E] font-semibold'
                    : 'border-transparent text-[#6B726F]'
                }`}
              >
                <Icon className={`w-4 h-4 sm:w-5 sm:h-5 ${active ? 'text-[#0F3D2E]' : ''}`} />
                <span className="truncate max-w-[54px]">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
