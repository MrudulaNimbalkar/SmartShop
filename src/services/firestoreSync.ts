import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {db, handleFirestoreError, OperationType} from '../firebase';
import {
  AdminUser,
  BillRecord,
  PaymentSplit,
  Product,
  ShopCategory,
  ShopExpense,
  ShopSettings,
  StockInLog,
  UdharCustomer,
} from '../types';

export interface UserProfileRecord {
  uid: string;
  name: string;
  email: string;
  phone: string;
  pin: string;
  activeCategory: ShopCategory;
  createdAt: string;
  updatedAt: string;
}

function toIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val) {
    const fn = (val as {toDate: () => Date}).toDate;
    if (typeof fn === 'function') return fn().toISOString();
  }
  return new Date().toISOString();
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        result[k] = stripUndefinedDeep(v);
      }
    }
    return result as T;
  }
  return value;
}

function shopDocPath(uid: string, category: ShopCategory): string {
  return `users/${uid}/shops/${category}`;
}

function isOfflineOrUnavailable(error: unknown): boolean {
  const err = error as {code?: string; message?: string};
  const code = (err?.code || '').toLowerCase();
  const msg = (err?.message || '').toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'failed-precondition' ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('timed out') ||
    msg.includes('did not respond') ||
    msg.includes('could not reach') ||
    (typeof navigator !== 'undefined' && !navigator.onLine)
  );
}

function isPermissionDenied(error: unknown): boolean {
  const err = error as {code?: string; message?: string};
  const code = (err?.code || '').toLowerCase();
  const msg = (err?.message || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

function isNotFound(error: unknown): boolean {
  const err = error as {code?: string; message?: string};
  const code = (err?.code || '').toLowerCase();
  const msg = (err?.message || '').toLowerCase();
  return code === 'not-found' || msg.includes('no document to update');
}

export interface FirestoreSyncWarning {
  message: string;
  targets: string[];
}

type SyncWarningListener = (warning: FirestoreSyncWarning | null) => void;
const syncWarningListeners = new Set<SyncWarningListener>();
const permissionDeniedPaths = new Map<string, OperationType>();

function formatCollectionLabel(path: string): string {
  const parts = path.split('/').filter(Boolean);
  if (parts.length >= 5) {
    return `${parts[4]} (${parts[3]})`;
  }
  if (parts.length >= 3) {
    return `${parts[2]}/${parts[3] || ''}`.replace(/\/$/, '');
  }
  return path;
}

function emitSyncWarning(): void {
  if (permissionDeniedPaths.size === 0) {
    syncWarningListeners.forEach((fn) => fn(null));
    return;
  }
  const targets = Array.from(permissionDeniedPaths.entries()).map(
    ([path, op]) => `${op.toUpperCase()} ${formatCollectionLabel(path)}`
  );
  const warning: FirestoreSyncWarning = {
    message:
      'Cloud sync needs updated Firestore Security Rules in smartshop-96036. Data is safely saved locally on this device.',
    targets,
  };
  syncWarningListeners.forEach((fn) => fn(warning));
}

export function subscribeFirestoreSyncWarning(listener: SyncWarningListener): () => void {
  syncWarningListeners.add(listener);
  if (permissionDeniedPaths.size > 0) {
    emitSyncWarning();
  }
  return () => {
    syncWarningListeners.delete(listener);
  };
}

export function clearAllSyncWarnings(): void {
  if (permissionDeniedPaths.size === 0) return;
  permissionDeniedPaths.clear();
  emitSyncWarning();
}

function clearPermissionDenied(path: string): void {
  if (permissionDeniedPaths.delete(path)) {
    emitSyncWarning();
  }
}

function handleFirestoreNonFatal(
  error: unknown,
  op: OperationType,
  path: string
): void {
  if (isOfflineOrUnavailable(error)) return;
  if (isPermissionDenied(error)) {
    permissionDeniedPaths.set(path, op);
    emitSyncWarning();
    console.warn(`Firestore permission-denied (${op} ${path}) — kept safely in local cache.`);
    return;
  }
  console.error(`Firestore non-fatal error (${op} ${path}):`, error);
}

async function settleOfflineSafe(
  promise: Promise<unknown>,
  op: OperationType = OperationType.WRITE,
  path = ''
): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    void promise.catch((err) => {
      if (!isOfflineOrUnavailable(err)) {
        handleFirestoreNonFatal(err, op, path || 'offline-queue');
      }
    });
    return;
  }
  let settled = false;
  const tracked = promise.then(
    (res) => {
      settled = true;
      if (path) clearPermissionDenied(path);
      return res;
    },
    (err) => {
      settled = true;
      throw err;
    }
  );
  await Promise.race([
    tracked,
    new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!settled) {
          void tracked.catch((err) => {
            if (!isOfflineOrUnavailable(err)) {
              handleFirestoreNonFatal(err, op, path || 'delayed-write');
            }
          });
        }
        resolve();
      }, 2500);
    }),
  ]);
}

export async function fetchUserProfile(uid: string): Promise<UserProfileRecord | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    clearPermissionDenied(path);
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      uid: String(d.uid || uid),
      name: String(d.name || ''),
      email: String(d.email || ''),
      phone: String(d.phone || ''),
      pin: String(d.pin || ''),
      activeCategory: (d.activeCategory as ShopCategory) || 'grocery',
      createdAt: toIso(d.createdAt),
      updatedAt: toIso(d.updatedAt),
    };
  } catch (error) {
    if (isOfflineOrUnavailable(error) || isPermissionDenied(error)) {
      handleFirestoreNonFatal(error, OperationType.GET, path);
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserProfile(
  uid: string,
  admin: AdminUser,
  email: string,
  activeCategory: ShopCategory
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    let exists = false;
    try {
      const existingSnap = await getDoc(ref);
      exists = existingSnap.exists();
    } catch (err) {
      if (!isOfflineOrUnavailable(err)) throw err;
    }
    if (exists) {
      await settleOfflineSafe(
        updateDoc(ref, {
          name: admin.name.trim().slice(0, 80),
          phone: admin.phone.trim().slice(0, 20),
          pin: admin.pin.trim().slice(0, 4),
          activeCategory,
          updatedAt: serverTimestamp(),
        }),
        OperationType.UPDATE,
        path
      );
    } else {
      await settleOfflineSafe(
        setDoc(
          ref,
          {
            uid,
            name: admin.name.trim().slice(0, 80),
            email: email.trim().slice(0, 120),
            phone: admin.phone.trim().slice(0, 20),
            pin: admin.pin.trim().slice(0, 4),
            activeCategory,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          {merge: true}
        ),
        OperationType.WRITE,
        path
      );
    }
    clearPermissionDenied(path);
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.WRITE, path);
  }
}

export async function updateActiveShopCategory(
  uid: string,
  activeCategory: ShopCategory
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await settleOfflineSafe(
      updateDoc(doc(db, 'users', uid), {
        activeCategory,
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
    clearPermissionDenied(path);
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.UPDATE, path);
  }
}

export async function fetchShopSettings(
  uid: string,
  category: ShopCategory
): Promise<ShopSettings | null> {
  const path = shopDocPath(uid, category);
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'shops', category));
    clearPermissionDenied(path);
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      shopName: String(d.shopName || ''),
      category: (d.category as ShopCategory) || category,
      customCategoryName: String(d.customCategoryName || ''),
      address: String(d.address || ''),
      upiId: String(d.upiId || ''),
      upiApp: (d.upiApp as ShopSettings['upiApp']) || 'Google Pay',
      bankName: String(d.bankName || ''),
      accountNumber: String(d.accountNumber || ''),
      ifscCode: String(d.ifscCode || ''),
      gstPercent: Number(d.gstPercent ?? 5),
    };
  } catch (error) {
    if (isOfflineOrUnavailable(error) || isPermissionDenied(error)) {
      handleFirestoreNonFatal(error, OperationType.GET, path);
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

function buildProductPayload(uid: string, p: Product, includeCreatedAt: boolean) {
  const base: Record<string, unknown> = {
    ownerId: uid,
    id: p.id,
    name: p.name.trim().slice(0, 120),
    category: p.category,
    isLoose: Boolean(p.isLoose),
    unit: p.unit,
    price: Number(p.price) || 0,
    ...(typeof p.costPrice === 'number' && !isNaN(p.costPrice) && p.costPrice >= 0
      ? {costPrice: Number(p.costPrice)}
      : {}),
    stockQty: Math.max(0, Number(p.stockQty) || 0),
    minStockAlert: Math.max(0, Number(p.minStockAlert) || 0),
    barcode: (p.barcode || '').slice(0, 64),
    nameMr: (p.nameMr || '').slice(0, 120),
    imageUrl: (p.imageUrl || '').slice(0, 150000),
    expiryDate: (p.expiryDate || '').slice(0, 20),
    updatedAt: serverTimestamp(),
  };
  if (includeCreatedAt) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

export async function ensureShopAndSeed(
  uid: string,
  settings: ShopSettings,
  starterProducts: Product[],
  starterUdhar: UdharCustomer[]
): Promise<ShopSettings> {
  const category = settings.category;
  const sPath = shopDocPath(uid, category);
  const shopRef = doc(db, 'users', uid, 'shops', category);

  try {
    let existingSnap = null;
    try {
      existingSnap = await getDoc(shopRef);
    } catch (err) {
      if (!isOfflineOrUnavailable(err)) throw err;
    }

    if (existingSnap && existingSnap.exists()) {
      const d = existingSnap.data();
      const merged: ShopSettings = {
        shopName: settings.shopName || String(d.shopName || 'My Shop'),
        category,
        customCategoryName:
          settings.customCategoryName ?? String(d.customCategoryName || ''),
        address: settings.address ?? String(d.address || ''),
        upiId: String(d.upiId || settings.upiId || ''),
        upiApp: (d.upiApp as ShopSettings['upiApp']) || settings.upiApp || 'Google Pay',
        bankName: String(d.bankName || settings.bankName || ''),
        accountNumber: String(d.accountNumber || settings.accountNumber || ''),
        ifscCode: String(d.ifscCode || settings.ifscCode || ''),
        gstPercent: Number(d.gstPercent ?? settings.gstPercent ?? 5),
      };
        await settleOfflineSafe(
          updateDoc(shopRef, {
            shopName: (merged.shopName.trim() || 'My Shop').slice(0, 100),
            customCategoryName: merged.customCategoryName.slice(0, 60),
            address: merged.address.slice(0, 200),
            upiId: merged.upiId.slice(0, 80),
            upiApp: merged.upiApp,
            bankName: merged.bankName.slice(0, 80),
            accountNumber: merged.accountNumber.slice(0, 32),
            ifscCode: merged.ifscCode.slice(0, 16),
            gstPercent: Math.max(0, Math.min(28, merged.gstPercent)),
            seeded: Boolean(d.seeded),
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          sPath
        );
        clearPermissionDenied(sPath);
        return merged;
      }

    // Create parent shop document FIRST so Master Gate `shopExists()` succeeds for child writes
    await settleOfflineSafe(
      setDoc(shopRef, {
        ownerId: uid,
        category,
        shopName: (settings.shopName.trim() || 'My Shop').slice(0, 100),
        customCategoryName: (settings.customCategoryName || '').slice(0, 60),
        address: (settings.address || '').slice(0, 200),
        upiId: (settings.upiId || '').slice(0, 80),
        upiApp: settings.upiApp || 'Google Pay',
        bankName: (settings.bankName || '').slice(0, 80),
        accountNumber: (settings.accountNumber || '').slice(0, 32),
        ifscCode: (settings.ifscCode || '').slice(0, 16),
        gstPercent: Math.max(0, Math.min(28, Number(settings.gstPercent) || 0)),
        seeded: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
      OperationType.WRITE,
      sPath
    );

    // Seed starter catalog (<= 10 products + <= 2 udhar) once for this newly created shop
    const batch = writeBatch(db);
    for (const prod of starterProducts.slice(0, 10)) {
      const pRef = doc(db, 'users', uid, 'shops', category, 'products', prod.id);
      batch.set(pRef, buildProductPayload(uid, {...prod, category}, true));
    }
    for (const cust of starterUdhar.slice(0, 5)) {
      const cRef = doc(db, 'users', uid, 'shops', category, 'udharCustomers', cust.id);
      batch.set(cRef, {
        ownerId: uid,
        id: cust.id,
        name: cust.name.slice(0, 80),
        phone: cust.phone.slice(0, 20),
        totalCredit: Number(cust.totalCredit) || 0,
        totalPaid: Number(cust.totalPaid) || 0,
        balanceDue: Number(cust.balanceDue) || 0,
        history: stripUndefinedDeep(cust.history.slice(0, 100)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await settleOfflineSafe(batch.commit(), OperationType.WRITE, sPath);
    clearPermissionDenied(sPath);
    return settings;
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.WRITE, sPath);
    return settings;
  }
}

export async function saveShopSettingsToDb(
  uid: string,
  settings: ShopSettings
): Promise<void> {
  const path = shopDocPath(uid, settings.category);
  const shopRef = doc(db, 'users', uid, 'shops', settings.category);
  try {
    await settleOfflineSafe(
      updateDoc(shopRef, {
        shopName: (settings.shopName.trim() || 'My Shop').slice(0, 100),
        customCategoryName: (settings.customCategoryName || '').slice(0, 60),
        address: (settings.address || '').slice(0, 200),
        upiId: (settings.upiId || '').slice(0, 80),
        upiApp: settings.upiApp || 'Google Pay',
        bankName: (settings.bankName || '').slice(0, 80),
        accountNumber: (settings.accountNumber || '').slice(0, 32),
        ifscCode: (settings.ifscCode || '').slice(0, 16),
        gstPercent: Math.max(0, Math.min(28, Number(settings.gstPercent) || 0)),
        updatedAt: serverTimestamp(),
      }),
      OperationType.UPDATE,
      path
    );
    clearPermissionDenied(path);
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.UPDATE, path);
  }
}

export function subscribeToCategoryData(
  uid: string,
  category: ShopCategory,
  callbacks: {
    onProducts: (items: Product[]) => void;
    onBills: (items: BillRecord[]) => void;
    onStockLogs: (items: StockInLog[]) => void;
    onUdhar: (items: UdharCustomer[]) => void;
    onExpenses: (items: ShopExpense[]) => void;
  }
): () => void {
  const productsPath = `users/${uid}/shops/${category}/products`;
  const billsPath = `users/${uid}/shops/${category}/bills`;
  const logsPath = `users/${uid}/shops/${category}/stockLogs`;
  const udharPath = `users/${uid}/shops/${category}/udharCustomers`;
  const expensesPath = `users/${uid}/shops/${category}/expenses`;

  const unsubProducts = onSnapshot(
    query(
      collection(db, 'users', uid, 'shops', category, 'products'),
      where('ownerId', '==', uid),
      limit(200)
    ),
    (snap) => {
      clearPermissionDenied(productsPath);
      const items: Product[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            barcode: data.barcode ? String(data.barcode) : undefined,
            name: String(data.name || ''),
            nameMr: data.nameMr ? String(data.nameMr) : undefined,
            imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
            category: (data.category as ShopCategory) || category,
            isLoose: Boolean(data.isLoose),
            unit: data.unit,
            price: Number(data.price || 0),
            ...(typeof data.costPrice === 'number' ? {costPrice: Number(data.costPrice)} : {}),
            stockQty: Number(data.stockQty || 0),
            minStockAlert: Number(data.minStockAlert || 0),
            expiryDate: data.expiryDate ? String(data.expiryDate) : undefined,
            updatedAt: toIso(data.updatedAt),
          } as Product;
        })
        .filter((p) => p.category === category);
      callbacks.onProducts(items);
    },
    (error) => {
      handleFirestoreNonFatal(error, OperationType.LIST, productsPath);
    }
  );

  const unsubBills = onSnapshot(
    query(
      collection(db, 'users', uid, 'shops', category, 'bills'),
      where('ownerId', '==', uid),
      limit(200)
    ),
    (snap) => {
      clearPermissionDenied(billsPath);
      const items: BillRecord[] = snap.docs
        .map((d) => {
          const data = d.data();
          const splitData = data.paymentSplit as Partial<PaymentSplit> | undefined;
          const parsedSplit: PaymentSplit | undefined =
            splitData && typeof splitData === 'object'
              ? {
                  cash: Number(splitData.cash || 0),
                  upi: Number(splitData.upi || 0),
                  bank: Number(splitData.bank || 0),
                  udhar: Number(splitData.udhar || 0),
                }
              : undefined;
          return {
            id: String(data.id || d.id),
            billNumber: String(data.billNumber || ''),
            createdAt: toIso(data.createdAt),
            items: Array.isArray(data.items) ? data.items : [],
            subtotal: Number(data.subtotal || 0),
            discountType: data.discountType === 'percent' ? 'percent' : 'flat',
            discountValue: Number(data.discountValue || 0),
            discountAmount: Number(data.discountAmount || 0),
            gstPercent: Number(data.gstPercent || 0),
            gstAmount: Number(data.gstAmount || 0),
            totalAmount: Number(data.totalAmount || 0),
            paymentMode: data.paymentMode || 'cash',
            ...(parsedSplit ? {paymentSplit: parsedSplit} : {}),
            customerName: data.customerName ? String(data.customerName) : undefined,
            customerPhone: data.customerPhone ? String(data.customerPhone) : undefined,
            status: data.status === 'cancelled' ? 'cancelled' : 'completed',
          } as BillRecord;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      callbacks.onBills(items);
    },
    (error) => {
      handleFirestoreNonFatal(error, OperationType.LIST, billsPath);
    }
  );

  const unsubLogs = onSnapshot(
    query(
      collection(db, 'users', uid, 'shops', category, 'stockLogs'),
      where('ownerId', '==', uid),
      limit(100)
    ),
    (snap) => {
      clearPermissionDenied(logsPath);
      const items: StockInLog[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            createdAt: toIso(data.createdAt),
            supplierNote: String(data.supplierNote || ''),
            photoDataUrl: data.photoDataUrl ? String(data.photoDataUrl) : undefined,
            items: Array.isArray(data.items) ? data.items : [],
          } as StockInLog;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      callbacks.onStockLogs(items);
    },
    (error) => {
      handleFirestoreNonFatal(error, OperationType.LIST, logsPath);
    }
  );

  const unsubUdhar = onSnapshot(
    query(
      collection(db, 'users', uid, 'shops', category, 'udharCustomers'),
      where('ownerId', '==', uid),
      limit(200)
    ),
    (snap) => {
      clearPermissionDenied(udharPath);
      const items: UdharCustomer[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            name: String(data.name || ''),
            phone: String(data.phone || ''),
            totalCredit: Number(data.totalCredit || 0),
            totalPaid: Number(data.totalPaid || 0),
            balanceDue: Number(data.balanceDue || 0),
            updatedAt: toIso(data.updatedAt),
            history: Array.isArray(data.history) ? data.history : [],
          } as UdharCustomer;
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      callbacks.onUdhar(items);
    },
    (error) => {
      handleFirestoreNonFatal(error, OperationType.LIST, udharPath);
    }
  );

  const unsubExpenses = onSnapshot(
    query(
      collection(db, 'users', uid, 'shops', category, 'expenses'),
      where('ownerId', '==', uid),
      limit(200)
    ),
    (snap) => {
      clearPermissionDenied(expensesPath);
      const items: ShopExpense[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            category: (data.category as ShopCategory) || category,
            expenseType: data.expenseType || 'other',
            amount: Number(data.amount || 0),
            note: String(data.note || ''),
            paymentMode: data.paymentMode || 'cash',
            createdAt: toIso(data.createdAt),
          } as ShopExpense;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      callbacks.onExpenses(items);
    },
    (error) => {
      handleFirestoreNonFatal(error, OperationType.LIST, expensesPath);
    }
  );

  return () => {
    unsubProducts();
    unsubBills();
    unsubLogs();
    unsubUdhar();
    unsubExpenses();
  };
}

export async function upsertProductToDb(
  uid: string,
  product: Product,
  existsInStore: boolean
): Promise<void> {
  const path = `users/${uid}/shops/${product.category}/products/${product.id}`;
  const ref = doc(db, 'users', uid, 'shops', product.category, 'products', product.id);
  try {
    if (existsInStore) {
      try {
        await settleOfflineSafe(
          updateDoc(ref, {
            barcode: (product.barcode || '').slice(0, 64),
            name: product.name.trim().slice(0, 120),
            nameMr: (product.nameMr || '').slice(0, 120),
            imageUrl: (product.imageUrl || '').slice(0, 150000),
            isLoose: Boolean(product.isLoose),
            unit: product.unit,
            price: Number(product.price) || 0,
            ...(typeof product.costPrice === 'number' && !isNaN(product.costPrice) && product.costPrice >= 0
              ? {costPrice: Number(product.costPrice)}
              : {}),
            stockQty: Math.max(0, Number(product.stockQty) || 0),
            minStockAlert: Math.max(0, Number(product.minStockAlert) || 0),
            expiryDate: (product.expiryDate || '').slice(0, 20),
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          path
        );
      } catch (err) {
        if (isNotFound(err)) {
          await settleOfflineSafe(
            setDoc(ref, buildProductPayload(uid, product, true)),
            OperationType.WRITE,
            path
          );
        } else {
          throw err;
        }
      }
    } else {
      await settleOfflineSafe(
        setDoc(ref, buildProductPayload(uid, product, true)),
        OperationType.WRITE,
        path
      );
    }
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.WRITE, path);
  }
}

export async function deleteProductFromDb(
  uid: string,
  category: ShopCategory,
  productId: string
): Promise<void> {
  const path = `users/${uid}/shops/${category}/products/${productId}`;
  try {
    await settleOfflineSafe(
      deleteDoc(doc(db, 'users', uid, 'shops', category, 'products', productId)),
      OperationType.DELETE,
      path
    );
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.DELETE, path);
  }
}

export async function recordBillAndStockToDb(
  uid: string,
  category: ShopCategory,
  bill: BillRecord,
  stockUpdates: {id: string; stockQty: number}[],
  udharUpdate?: {customer: UdharCustomer; isNew: boolean}
): Promise<void> {
  const path = `users/${uid}/shops/${category}/bills/${bill.id}`;
  try {
    const batch = writeBatch(db);

    const billRef = doc(db, 'users', uid, 'shops', category, 'bills', bill.id);
    const billPayload: Record<string, unknown> = {
      ownerId: uid,
      id: bill.id,
      billNumber: bill.billNumber.slice(0, 64),
      items: stripUndefinedDeep(bill.items.slice(0, 100)),
      subtotal: Number(bill.subtotal) || 0,
      discountType: bill.discountType,
      discountValue: Number(bill.discountValue) || 0,
      discountAmount: Number(bill.discountAmount) || 0,
      gstPercent: Number(bill.gstPercent) || 0,
      gstAmount: Number(bill.gstAmount) || 0,
      totalAmount: Number(bill.totalAmount) || 0,
      paymentMode: bill.paymentMode,
      status: 'completed',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (bill.paymentSplit) {
      billPayload.paymentSplit = {
        cash: Number(bill.paymentSplit.cash) || 0,
        upi: Number(bill.paymentSplit.upi) || 0,
        bank: Number(bill.paymentSplit.bank) || 0,
        udhar: Number(bill.paymentSplit.udhar) || 0,
      };
    }
    if (bill.customerName) {
      billPayload.customerName = bill.customerName.slice(0, 80);
    }
    if (bill.customerPhone) {
      billPayload.customerPhone = bill.customerPhone.slice(0, 20);
    }
    batch.set(billRef, billPayload);

    for (const upd of stockUpdates) {
      const prodRef = doc(db, 'users', uid, 'shops', category, 'products', upd.id);
      batch.update(prodRef, {
        stockQty: Math.max(0, Number(upd.stockQty) || 0),
        updatedAt: serverTimestamp(),
      });
    }

    if (udharUpdate) {
      const cust = udharUpdate.customer;
      const custRef = doc(db, 'users', uid, 'shops', category, 'udharCustomers', cust.id);
      if (udharUpdate.isNew) {
        batch.set(custRef, {
          ownerId: uid,
          id: cust.id,
          name: cust.name.slice(0, 80),
          phone: cust.phone.slice(0, 20),
          totalCredit: Number(cust.totalCredit) || 0,
          totalPaid: Number(cust.totalPaid) || 0,
          balanceDue: Number(cust.balanceDue) || 0,
          history: stripUndefinedDeep(cust.history.slice(0, 100)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(custRef, {
          phone: cust.phone.slice(0, 20),
          totalCredit: Number(cust.totalCredit) || 0,
          totalPaid: Number(cust.totalPaid) || 0,
          balanceDue: Number(cust.balanceDue) || 0,
          history: stripUndefinedDeep(cust.history.slice(0, 100)),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await settleOfflineSafe(batch.commit(), OperationType.WRITE, path);
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.WRITE, path);
  }
}

export async function cancelBillAndRestoreStockToDb(
  uid: string,
  category: ShopCategory,
  billId: string,
  restoredProducts: {id: string; stockQty: number}[],
  udharReversal?: UdharCustomer
): Promise<void> {
  const path = `users/${uid}/shops/${category}/bills/${billId}`;
  try {
    const batch = writeBatch(db);
    const billRef = doc(db, 'users', uid, 'shops', category, 'bills', billId);
    batch.update(billRef, {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
    for (const prod of restoredProducts) {
      const prodRef = doc(db, 'users', uid, 'shops', category, 'products', prod.id);
      batch.update(prodRef, {
        stockQty: Math.max(0, Number(prod.stockQty) || 0),
        updatedAt: serverTimestamp(),
      });
    }
    if (udharReversal) {
      const custRef = doc(db, 'users', uid, 'shops', category, 'udharCustomers', udharReversal.id);
      batch.update(custRef, {
        phone: udharReversal.phone.slice(0, 20),
        totalCredit: Number(udharReversal.totalCredit) || 0,
        totalPaid: Number(udharReversal.totalPaid) || 0,
        balanceDue: Number(udharReversal.balanceDue) || 0,
        history: stripUndefinedDeep(udharReversal.history.slice(0, 100)),
        updatedAt: serverTimestamp(),
      });
    }
    await settleOfflineSafe(batch.commit(), OperationType.UPDATE, path);
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.UPDATE, path);
  }
}

export async function recordStockInToDb(
  uid: string,
  category: ShopCategory,
  log: StockInLog,
  updatedProducts: {id: string; stockQty: number; price?: number; costPrice?: number}[],
  newProducts: Product[] = [],
  fullUpdatedProducts: Product[] = []
): Promise<void> {
  const path = `users/${uid}/shops/${category}/stockLogs/${log.id}`;
  const logRef = doc(db, 'users', uid, 'shops', category, 'stockLogs', log.id);
  const logPayload: Record<string, unknown> = {
    ownerId: uid,
    id: log.id,
    supplierNote: (log.supplierNote || '').slice(0, 200),
    items: stripUndefinedDeep(log.items.slice(0, 100)),
    createdAt: serverTimestamp(),
  };
  if (log.photoDataUrl && log.photoDataUrl.length <= 250000) {
    logPayload.photoDataUrl = log.photoDataUrl;
  }

  try {
    const batch = writeBatch(db);
    batch.set(logRef, logPayload);

    for (const prod of newProducts) {
      const prodRef = doc(db, 'users', uid, 'shops', category, 'products', prod.id);
      batch.set(prodRef, buildProductPayload(uid, {...prod, category}, true));
    }

    for (const prod of updatedProducts) {
      const prodRef = doc(db, 'users', uid, 'shops', category, 'products', prod.id);
      const patch: Record<string, unknown> = {
        stockQty: Math.max(0, Number(prod.stockQty) || 0),
        updatedAt: serverTimestamp(),
      };
      if (typeof prod.price === 'number' && !isNaN(prod.price) && prod.price > 0) {
        patch.price = Number(prod.price);
      }
      if (typeof prod.costPrice === 'number' && !isNaN(prod.costPrice) && prod.costPrice >= 0) {
        patch.costPrice = Number(prod.costPrice);
      }
      batch.update(prodRef, patch);
    }
    await settleOfflineSafe(batch.commit(), OperationType.WRITE, path);
  } catch (error) {
    if (isNotFound(error)) {
      try {
        await settleOfflineSafe(setDoc(logRef, logPayload), OperationType.WRITE, path);
        for (const prod of newProducts) {
          const prodRef = doc(db, 'users', uid, 'shops', category, 'products', prod.id);
          await settleOfflineSafe(
            setDoc(prodRef, buildProductPayload(uid, {...prod, category}, true)),
            OperationType.WRITE,
            `users/${uid}/shops/${category}/products/${prod.id}`
          );
        }
        for (const prod of updatedProducts) {
          const prodRef = doc(db, 'users', uid, 'shops', category, 'products', prod.id);
          const pPath = `users/${uid}/shops/${category}/products/${prod.id}`;
          const patch: Record<string, unknown> = {
            stockQty: Math.max(0, Number(prod.stockQty) || 0),
            updatedAt: serverTimestamp(),
          };
          if (typeof prod.price === 'number' && !isNaN(prod.price) && prod.price > 0) {
            patch.price = Number(prod.price);
          }
          if (typeof prod.costPrice === 'number' && !isNaN(prod.costPrice) && prod.costPrice >= 0) {
            patch.costPrice = Number(prod.costPrice);
          }
          try {
            await settleOfflineSafe(updateDoc(prodRef, patch), OperationType.UPDATE, pPath);
          } catch (updErr) {
            if (isNotFound(updErr)) {
              const full = fullUpdatedProducts.find((fp) => fp.id === prod.id);
              if (full) {
                await settleOfflineSafe(
                  setDoc(prodRef, buildProductPayload(uid, {...full, category}, true)),
                  OperationType.WRITE,
                  pPath
                );
              }
            } else {
              handleFirestoreNonFatal(updErr, OperationType.UPDATE, pPath);
            }
          }
        }
        return;
      } catch (fallbackErr) {
        handleFirestoreNonFatal(fallbackErr, OperationType.WRITE, path);
        return;
      }
    }
    handleFirestoreNonFatal(error, OperationType.WRITE, path);
  }
}

export async function upsertUdharCustomerToDb(
  uid: string,
  category: ShopCategory,
  customer: UdharCustomer,
  isNew: boolean
): Promise<void> {
  const path = `users/${uid}/shops/${category}/udharCustomers/${customer.id}`;
  const custRef = doc(db, 'users', uid, 'shops', category, 'udharCustomers', customer.id);
  try {
    if (isNew) {
      await settleOfflineSafe(
        setDoc(custRef, {
          ownerId: uid,
          id: customer.id,
          name: customer.name.slice(0, 80),
          phone: customer.phone.slice(0, 20),
          totalCredit: Number(customer.totalCredit) || 0,
          totalPaid: Number(customer.totalPaid) || 0,
          balanceDue: Number(customer.balanceDue) || 0,
          history: stripUndefinedDeep(customer.history.slice(0, 100)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        OperationType.WRITE,
        path
      );
    } else {
      try {
        await settleOfflineSafe(
          updateDoc(custRef, {
            phone: customer.phone.slice(0, 20),
            totalCredit: Number(customer.totalCredit) || 0,
            totalPaid: Number(customer.totalPaid) || 0,
            balanceDue: Number(customer.balanceDue) || 0,
            history: stripUndefinedDeep(customer.history.slice(0, 100)),
            updatedAt: serverTimestamp(),
          }),
          OperationType.UPDATE,
          path
        );
      } catch (err) {
        if (isNotFound(err)) {
          await settleOfflineSafe(
            setDoc(custRef, {
              ownerId: uid,
              id: customer.id,
              name: customer.name.slice(0, 80),
              phone: customer.phone.slice(0, 20),
              totalCredit: Number(customer.totalCredit) || 0,
              totalPaid: Number(customer.totalPaid) || 0,
              balanceDue: Number(customer.balanceDue) || 0,
              history: stripUndefinedDeep(customer.history.slice(0, 100)),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
            OperationType.WRITE,
            path
          );
        } else {
          throw err;
        }
      }
    }
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.WRITE, path);
  }
}

export async function addExpenseToDb(
  uid: string,
  expense: ShopExpense
): Promise<void> {
  const path = `users/${uid}/shops/${expense.category}/expenses/${expense.id}`;
  const ref = doc(db, 'users', uid, 'shops', expense.category, 'expenses', expense.id);
  try {
    await settleOfflineSafe(
      setDoc(ref, {
        ownerId: uid,
        id: expense.id,
        category: expense.category,
        expenseType: expense.expenseType,
        amount: Math.max(0.01, Number(expense.amount) || 0),
        note: (expense.note || '').slice(0, 160),
        paymentMode: expense.paymentMode,
        createdAt: serverTimestamp(),
      }),
      OperationType.WRITE,
      path
    );
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.WRITE, path);
  }
}

export async function deleteExpenseFromDb(
  uid: string,
  category: ShopCategory,
  expenseId: string
): Promise<void> {
  const path = `users/${uid}/shops/${category}/expenses/${expenseId}`;
  try {
    await settleOfflineSafe(
      deleteDoc(doc(db, 'users', uid, 'shops', category, 'expenses', expenseId)),
      OperationType.DELETE,
      path
    );
  } catch (error) {
    handleFirestoreNonFatal(error, OperationType.DELETE, path);
  }
}
