import { Product, Transaction, StoreSettings, Expense } from '../types';
import { supabase as supabaseClient, isSupabaseConfigured } from './supabase';
const supabase: any = supabaseClient;

const DB_NAME = 'KasirProDB';
const DB_VERSION = 2;

let dbInstance: IDBDatabase | null = null;
let useFallback = false;
let memoryDb: Record<string, any> = {
  products: {},
  transactions: {},
  settings: {}
};

// Check if IndexedDB is supported at module load
try {
  if (typeof indexedDB === 'undefined' || !indexedDB) {
    useFallback = true;
  }
} catch (e) {
  useFallback = true;
}

// Fallback storage utility that gracefully degrades from LocalStorage to in-memory dictionary
const fallbackStorage = {
  getItem(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return memoryDb[key] || null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      memoryDb[key] = value;
    }
  },
  removeItem(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch (e) {
      delete memoryDb[key];
    }
  },
  clear(): void {
    try {
      localStorage.clear();
    } catch (e) {
      memoryDb = { products: {}, transactions: {}, settings: {} };
    }
  }
};

function getFallbackData<T>(key: string, defaultVal: T): T {
  const data = fallbackStorage.getItem(key);
  if (!data) return defaultVal;
  try {
    return JSON.parse(data);
  } catch (e) {
    return defaultVal;
  }
}

function saveFallbackData<T>(key: string, data: T): void {
  fallbackStorage.setItem(key, JSON.stringify(data));
}

export function initDB(): Promise<IDBDatabase> {
  if (useFallback) {
    return Promise.reject(new Error('IndexedDB fallback active'));
  }
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        console.warn('IndexedDB failed to open, switching to fallback storage');
        useFallback = true;
        reject(request.error || new Error('IndexedDB open error'));
      };

      request.onsuccess = () => {
        dbInstance = request.result;
        resolve(dbInstance);
      };

      request.onupgradeneeded = (event) => {
        const db = request.result;

        if (!db.objectStoreNames.contains('products')) {
          db.createObjectStore('products', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('transactions')) {
          const txStore = db.createObjectStore('transactions', { keyPath: 'id' });
          txStore.createIndex('date', 'date', { unique: false });
        }

        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }

        if (!db.objectStoreNames.contains('expenses')) {
          const expStore = db.createObjectStore('expenses', { keyPath: 'id' });
          expStore.createIndex('date', 'date', { unique: false });
        }
      };
    } catch (err) {
      console.warn('IndexedDB exception on open, switching to fallback:', err);
      useFallback = true;
      reject(err);
    }
  });
}

// Helper generic store access
function getStore(storeName: string, mode: IDBTransactionMode = 'readonly'): Promise<{ store: IDBObjectStore, transaction: IDBTransaction }> {
  return initDB().then((db) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    return { store, transaction };
  });
}

// Get logged-in user id helper — uses getSession (reads local cache, safe offline)
async function getSupabaseUserId(): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user?.id || null;
  } catch {
    return null;
  }
}

// =========================
// OFFLINE SYNC QUEUE
// =========================
// Every write that fails to reach Supabase (offline, network error, 5xx) is
// pushed into localStorage. When the browser goes online — or on next login —
// we replay the queue in order so data eventually reaches the server.

type SyncOp =
  | { type: 'product_upsert'; payload: any }
  | { type: 'product_delete'; id: string }
  | { type: 'transaction_upsert'; payload: any }
  | { type: 'transaction_delete'; id: string }
  | { type: 'expense_upsert'; payload: any }
  | { type: 'expense_delete'; id: string }
  | { type: 'settings_upsert'; payload: any };

const SYNC_QUEUE_KEY = 'kasirpro_sync_queue';

function readQueue(): SyncOp[] {
  try {
    const raw = localStorage.getItem(SYNC_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as SyncOp[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: SyncOp[]): void {
  try {
    localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // storage full / private mode — drop silently
  }
}

function enqueueSync(op: SyncOp): void {
  const queue = readQueue();
  // Dedupe: for settings_upsert keep only latest; for _upsert with same id replace
  if (op.type === 'settings_upsert') {
    const filtered: SyncOp[] = queue.filter((o) => o.type !== 'settings_upsert');
    filtered.push(op);
    writeQueue(filtered);
    return;
  }
  if (op.type.endsWith('_upsert')) {
    const id = (op as any).payload?.id;
    const filtered: SyncOp[] = queue.filter(
      (o) => !(o.type === op.type && (o as any).payload?.id === id),
    );
    filtered.push(op);
    writeQueue(filtered);
    return;
  }
  queue.push(op);
  writeQueue(queue);
}


let flushing = false;

export async function flushSyncQueue(): Promise<void> {
  if (flushing) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!isSupabaseConfigured) return;
  const userId = await getSupabaseUserId();
  if (!userId) return;

  flushing = true;
  try {
    let queue = readQueue();
    while (queue.length > 0) {
      const op = queue[0];
      try {
        // Ensure the op belongs to the current user_id (if payload has user_id set)
        if ((op as any).payload && (op as any).payload.user_id == null) {
          (op as any).payload.user_id = userId;
        }
        let error: any = null;
        if (op.type === 'product_upsert') {
          ({ error } = await supabase.from('products').upsert(op.payload, { onConflict: 'id' }));
        } else if (op.type === 'product_delete') {
          ({ error } = await supabase.from('products').delete().eq('id', op.id).eq('user_id', userId));
        } else if (op.type === 'transaction_upsert') {
          ({ error } = await supabase.from('transactions').upsert(op.payload, { onConflict: 'id' }));
        } else if (op.type === 'transaction_delete') {
          ({ error } = await supabase.from('transactions').delete().eq('id', op.id).eq('user_id', userId));
        } else if (op.type === 'expense_upsert') {
          ({ error } = await supabase.from('expenses').upsert(op.payload, { onConflict: 'id' }));
        } else if (op.type === 'expense_delete') {
          ({ error } = await supabase.from('expenses').delete().eq('id', op.id).eq('user_id', userId));
        } else if (op.type === 'settings_upsert') {
          ({ error } = await supabase.from('store_settings').upsert(op.payload, { onConflict: 'user_id' }));
        }
        if (error) {
          console.warn('Sync queue op failed, will retry later:', op.type, error.message);
          break; // keep queue, retry on next online/login
        }
        // remove the successfully processed op
        queue = readQueue();
        queue.shift();
        writeQueue(queue);
      } catch (err) {
        console.warn('Sync queue op threw, will retry later:', op.type, err);
        break;
      }
    }
  } finally {
    flushing = false;
  }
}

// Attach a single online listener so we retry automatically the moment the
// browser regains connectivity.
if (typeof window !== 'undefined') {
  const w = window as any;
  if (!w.__kasirpro_sync_listener_installed) {
    w.__kasirpro_sync_listener_installed = true;
    window.addEventListener('online', () => {
      void flushSyncQueue();
    });
  }
}


// Helper to save all fetched items to local DB to update local cache
async function saveAllToLocalStore(storeName: string, items: any[]): Promise<void> {
  if (useFallback) {
    saveFallbackData(`kasirpro_${storeName}`, items);
    return;
  }
  try {
    const { store } = await getStore(storeName, 'readwrite');
    // Clear first to keep in sync
    await new Promise<void>((resolve, reject) => {
      const clearReq = store.clear();
      clearReq.onsuccess = () => resolve();
      clearReq.onerror = () => reject(clearReq.error);
    });
    // Add all
    for (const item of items) {
      await new Promise<void>((resolve, reject) => {
        const req = store.put(item);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    }
  } catch (e) {
    console.warn(`Failed to save fetched items to local ${storeName} store:`, e);
  }
}

// PRODUCTS API
export async function getAllProducts(): Promise<Product[]> {
  const userId = await getSupabaseUserId();
  if (userId) {
    try {
      const { data, error } = await supabase
        .from('products')
        .select('*')
        .eq('user_id', userId);

      if (!error && data) {
        const mappedProducts: Product[] = data.map((item: any) => ({
          id: item.id,
          name: item.name,
          sku: item.sku || '',
          barcode: item.barcode || '',
          category: item.category || '',
          costPrice: Number(item.cost_price ?? item.costPrice ?? 0),
          sellingPrice: Number(item.selling_price ?? item.sellingPrice ?? 0),
          stock: Number(item.stock ?? 0),
          imageUrl: item.image_url ?? item.imageUrl ?? null
        }));
        await saveAllToLocalStore('products', mappedProducts);
        return mappedProducts;
      } else if (error) {
        console.warn('Supabase query error, fallback to local store:', error.message);
      }
    } catch (err) {
      console.warn('Failed to fetch products from Supabase, falling back to local DB:', err);
    }
  }

  if (useFallback) {
    return getFallbackData<Product[]>('kasirpro_products', []);
  }
  try {
    const { store } = await getStore('products', 'readonly');
    return new Promise((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => {
        resolve(request.result || []);
      };
      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn('getAllProducts IndexedDB failed, using fallback:', err);
    useFallback = true;
    return getFallbackData<Product[]>('kasirpro_products', []);
  }
}

export async function saveProduct(product: Product): Promise<void> {
  // 1. Save locally
  if (useFallback) {
    const products = getFallbackData<Product[]>('kasirpro_products', []);
    const idx = products.findIndex(p => p.id === product.id);
    if (idx >= 0) {
      products[idx] = product;
    } else {
      products.push(product);
    }
    saveFallbackData('kasirpro_products', products);
  } else {
    try {
      const { store } = await getStore('products', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        const request = store.put(product);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('saveProduct IndexedDB failed, fallback updated:', err);
    }
  }

  // 2. Sync with Supabase (queue on failure)
  const userId = await getSupabaseUserId();
  const productPayload = {
    id: product.id,
    user_id: userId,
    name: product.name,
    sku: product.sku || '',
    barcode: product.barcode || '',
    category: product.category || '',
    cost_price: product.costPrice || 0,
    selling_price: product.sellingPrice || 0,
    stock: product.stock || 0,
    image_url: product.imageUrl || null,
  };
  if (userId) {
    try {
      const { error } = await supabase.from('products').upsert(productPayload, { onConflict: 'id' });
      if (error) {
        console.warn('Product upsert failed, queued for retry:', error.message);
        enqueueSync({ type: 'product_upsert', payload: productPayload });
      } else {
        void flushSyncQueue();
      }
    } catch (err) {
      console.warn('Product upsert threw, queued for retry:', err);
      enqueueSync({ type: 'product_upsert', payload: productPayload });
    }
  } else {
    enqueueSync({ type: 'product_upsert', payload: productPayload });
  }
}

export async function deleteProduct(id: string): Promise<void> {
  // 1. Delete locally
  if (useFallback) {
    const products = getFallbackData<Product[]>('kasirpro_products', []);
    const filtered = products.filter(p => p.id !== id);
    saveFallbackData('kasirpro_products', filtered);
  } else {
    try {
      const { store } = await getStore('products', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('deleteProduct IndexedDB failed, fallback updated:', err);
    }
  }

  // 2. Sync with Supabase (queue on failure)
  const userId = await getSupabaseUserId();
  if (userId) {
    try {
      const { error } = await supabase.from('products').delete().eq('id', id).eq('user_id', userId);
      if (error) {
        console.warn('Product delete failed, queued for retry:', error.message);
        enqueueSync({ type: 'product_delete', id });
      } else {
        void flushSyncQueue();
      }
    } catch (err) {
      console.warn('Product delete threw, queued for retry:', err);
      enqueueSync({ type: 'product_delete', id });
    }
  } else {
    enqueueSync({ type: 'product_delete', id });
  }
}


// TRANSACTIONS API
export async function getAllTransactions(): Promise<Transaction[]> {
  const userId = await getSupabaseUserId();
  if (userId) {
    try {
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId);

      if (!error && data) {
        const mappedTxs: Transaction[] = data.map((item: any) => ({
          id: item.id,
          invoiceNumber: item.invoice_number ?? item.invoiceNumber,
          queueNumber: item.queue_number ?? item.queueNumber ?? undefined,
          date: item.date,
          items: item.items,
          subtotal: Number(item.subtotal ?? 0),
          discount: Number(item.discount ?? 0),
          tax: Number(item.tax ?? 0),
          total: Number(item.total ?? 0),
          paymentMethod: item.payment_method ?? item.paymentMethod,
          paymentAmount: Number(item.payment_amount ?? item.paymentAmount ?? 0),
          changeAmount: Number(item.change_amount ?? item.changeAmount ?? 0),
          notes: item.notes || null,
          cashierName: item.cashier_name ?? item.cashierName,
          paymentRecipient: item.payment_recipient ?? item.paymentRecipient ?? null
        }));
        await saveAllToLocalStore('transactions', mappedTxs);
        mappedTxs.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        return mappedTxs;
      } else if (error) {
        console.warn('Supabase query error, fallback to local store:', error.message);
      }
    } catch (err) {
      console.warn('Failed to fetch transactions from Supabase, falling back to local DB:', err);
    }
  }

  if (useFallback) {
    const list = getFallbackData<Transaction[]>('kasirpro_transactions', []);
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return list;
  }
  try {
    const { store } = await getStore('transactions', 'readonly');
    return new Promise((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => {
        const list = request.result || [];
        list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        resolve(list);
      };
      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn('getAllTransactions IndexedDB failed, using fallback:', err);
    useFallback = true;
    const list = getFallbackData<Transaction[]>('kasirpro_transactions', []);
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return list;
  }
}

export async function saveTransaction(transaction: Transaction): Promise<void> {
  // 1. Save locally
  if (useFallback) {
    const txs = getFallbackData<Transaction[]>('kasirpro_transactions', []);
    const idx = txs.findIndex(t => t.id === transaction.id);
    if (idx >= 0) {
      txs[idx] = transaction;
    } else {
      txs.push(transaction);
    }
    saveFallbackData('kasirpro_transactions', txs);
  } else {
    try {
      const { store } = await getStore('transactions', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        const request = store.put(transaction);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('saveTransaction IndexedDB failed, fallback updated:', err);
    }
  }

  // 2. Sync with Supabase (queue on failure)
  const userId = await getSupabaseUserId();
  const txPayload = {
    id: transaction.id,
    user_id: userId,
    invoice_number: transaction.invoiceNumber,
    queue_number: transaction.queueNumber ?? null,
    date: transaction.date,
    items: transaction.items,
    subtotal: transaction.subtotal || 0,
    discount: transaction.discount || 0,
    tax: transaction.tax || 0,
    total: transaction.total || 0,
    payment_method: transaction.paymentMethod,
    payment_amount: transaction.paymentAmount || 0,
    change_amount: transaction.changeAmount || 0,
    notes: transaction.notes || null,
    cashier_name: transaction.cashierName,
    payment_recipient: transaction.paymentRecipient || null,
  };
  if (userId) {
    try {
      const { error } = await supabase.from('transactions').upsert(txPayload, { onConflict: 'id' });
      if (error) {
        console.warn('Transaction upsert failed, queued for retry:', error.message);
        enqueueSync({ type: 'transaction_upsert', payload: txPayload });
      } else {
        void flushSyncQueue();
      }
    } catch (err) {
      console.warn('Transaction upsert threw, queued for retry:', err);
      enqueueSync({ type: 'transaction_upsert', payload: txPayload });
    }
  } else {
    enqueueSync({ type: 'transaction_upsert', payload: txPayload });
  }
}

export async function deleteTransaction(id: string): Promise<void> {
  // 1. Delete locally
  if (useFallback) {
    const txs = getFallbackData<Transaction[]>('kasirpro_transactions', []);
    const filtered = txs.filter(t => t.id !== id);
    saveFallbackData('kasirpro_transactions', filtered);
  } else {
    try {
      const { store } = await getStore('transactions', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('deleteTransaction IndexedDB failed, fallback updated:', err);
    }
  }

  // 2. Sync with Supabase (queue on failure)
  const userId = await getSupabaseUserId();
  if (userId) {
    try {
      const { error } = await supabase.from('transactions').delete().eq('id', id).eq('user_id', userId);
      if (error) {
        console.warn('Transaction delete failed, queued for retry:', error.message);
        enqueueSync({ type: 'transaction_delete', id });
      } else {
        void flushSyncQueue();
      }
    } catch (err) {
      console.warn('Transaction delete threw, queued for retry:', err);
      enqueueSync({ type: 'transaction_delete', id });
    }
  } else {
    enqueueSync({ type: 'transaction_delete', id });
  }
}


// SETTINGS API
const DEFAULT_SETTINGS: StoreSettings = {
  storeName: 'KasirPro Utama',
  address: 'Jl. Sudirman No. 45, Jakarta',
  phone: '081234567890',
  cashierName: 'Kasir Utama',
  currency: 'Rp',
  theme: 'light',
  pin: '1234',
  receiptFooter: 'Terima Kasih Atas Kunjungan Anda!',
  logoUrl: '',
  paymentRecipients: [],
  taxPercent: 10
};

export async function getSettings(): Promise<StoreSettings> {
  const userId = await getSupabaseUserId();
  if (userId) {
    try {
      const { data, error } = await supabase
        .from('store_settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (!error && data) {
        const mappedSettings: StoreSettings = {
          storeName: data.store_name ?? data.storeName ?? DEFAULT_SETTINGS.storeName,
          logoUrl: data.logo_url ?? data.logoUrl ?? '',
          address: data.address ?? DEFAULT_SETTINGS.address,
          phone: data.phone ?? DEFAULT_SETTINGS.phone,
          cashierName: data.cashier_name ?? data.cashierName ?? DEFAULT_SETTINGS.cashierName,
          currency: data.currency ?? DEFAULT_SETTINGS.currency,
          theme: data.theme ?? DEFAULT_SETTINGS.theme,
          pin: data.pin ?? DEFAULT_SETTINGS.pin,
          receiptFooter: data.receipt_footer ?? data.receiptFooter ?? DEFAULT_SETTINGS.receiptFooter,
          paymentRecipients: data.payment_recipients ?? data.paymentRecipients ?? [],
          taxPercent: Number(data.tax_percent ?? data.taxPercent ?? 10)
        };
        if (useFallback) {
          saveFallbackData('kasirpro_settings', mappedSettings);
        } else {
          try {
            const { store } = await getStore('settings', 'readwrite');
            await store.put(mappedSettings, 'store_settings');
          } catch (e) {
            console.warn('Failed to save settings to local DB cache:', e);
          }
        }
        return mappedSettings;
      } else if (error) {
        console.warn('Supabase settings fetch error, fallback to local settings:', error.message);
      }
    } catch (err) {
      console.warn('Failed to fetch settings from Supabase, falling back to local DB:', err);
    }
  }

  if (useFallback) {
    return getFallbackData<StoreSettings>('kasirpro_settings', DEFAULT_SETTINGS);
  }
  try {
    const { store } = await getStore('settings', 'readonly');
    return new Promise((resolve, reject) => {
      const request = store.get('store_settings');
      request.onsuccess = () => {
        resolve(request.result || DEFAULT_SETTINGS);
      };
      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn('getSettings IndexedDB failed, using fallback:', err);
    useFallback = true;
    return getFallbackData<StoreSettings>('kasirpro_settings', DEFAULT_SETTINGS);
  }
}

export async function saveSettings(settings: StoreSettings): Promise<void> {
  // 1. Save locally
  if (useFallback) {
    saveFallbackData('kasirpro_settings', settings);
  } else {
    try {
      const { store } = await getStore('settings', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        const request = store.put(settings, 'store_settings');
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('saveSettings IndexedDB failed, fallback updated:', err);
    }
  }

  // 2. Sync with Supabase (queue on failure)
  const userId = await getSupabaseUserId();
  const settingsPayload: any = {
    user_id: userId,
    store_name: settings.storeName,
    logo_url: settings.logoUrl || null,
    address: settings.address,
    phone: settings.phone,
    cashier_name: settings.cashierName,
    currency: settings.currency,
    theme: settings.theme,
    pin: settings.pin,
    receipt_footer: settings.receiptFooter,
    payment_recipients: settings.paymentRecipients || [],
    tax_percent: settings.taxPercent ?? 10,
  };
  if (userId) {
    try {
      const { error } = await supabase.from('store_settings').upsert(settingsPayload, { onConflict: 'user_id' });
      if (error) {
        console.warn('Settings upsert failed, queued for retry:', error.message);
        enqueueSync({ type: 'settings_upsert', payload: settingsPayload });
      } else {
        void flushSyncQueue();
      }
    } catch (err) {
      console.warn('Settings upsert threw, queued for retry:', err);
      enqueueSync({ type: 'settings_upsert', payload: settingsPayload });
    }
  } else {
    enqueueSync({ type: 'settings_upsert', payload: settingsPayload });
  }
}


// RESET DATABASE
export async function resetDatabase(): Promise<void> {
  fallbackStorage.clear();
  fallbackStorage.setItem('kasirpro_block_seed', 'true');
  if (useFallback) {
    return Promise.resolve();
  }
  try {
    if (dbInstance) {
      dbInstance.close();
      dbInstance = null;
    }
    return new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = () => {
        resolve();
      };
      request.onerror = () => {
        reject(request.error);
      };
      request.onblocked = () => {
        console.warn('Database deletion blocked. Force resolving.');
        resolve();
      };
    });
  } catch (err) {
    console.warn('resetDatabase IndexedDB failed, fallback cleared anyway:', err);
    return Promise.resolve();
  }
}

// SEED INITIAL PRODUCTS IF EMPTY
export async function seedInitialProductsIfEmpty(): Promise<void> {
  // Seeding disabled to keep database completely blank as requested by user
  return;
}

// EXPENSES API
export async function getAllExpenses(): Promise<Expense[]> {
  const userId = await getSupabaseUserId();
  if (userId) {
    try {
      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .eq('user_id', userId);

      if (!error && data) {
        const mappedExpenses: Expense[] = data.map((item: any) => ({
          id: item.id,
          date: item.date,
          amount: Number(item.amount ?? 0),
          category: item.category || 'Lainnya',
          notes: item.notes || ''
        }));
        await saveAllToLocalStore('expenses', mappedExpenses);
        return mappedExpenses;
      } else if (error) {
        console.warn('Supabase query error, fallback to local store:', error.message);
      }
    } catch (err) {
      console.warn('Failed to fetch expenses from Supabase, falling back to local DB:', err);
    }
  }

  if (useFallback) {
    return getFallbackData<Expense[]>('kasirpro_expenses', []);
  }
  try {
    const { store } = await getStore('expenses', 'readonly');
    return new Promise((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => {
        resolve(request.result || []);
      };
      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn('getAllExpenses IndexedDB failed, using fallback:', err);
    useFallback = true;
    return getFallbackData<Expense[]>('kasirpro_expenses', []);
  }
}

export async function saveExpense(expense: Expense): Promise<void> {
  // 1. Save locally
  if (useFallback) {
    const expenses = getFallbackData<Expense[]>('kasirpro_expenses', []);
    const idx = expenses.findIndex(e => e.id === expense.id);
    if (idx >= 0) {
      expenses[idx] = expense;
    } else {
      expenses.push(expense);
    }
    saveFallbackData('kasirpro_expenses', expenses);
  } else {
    try {
      const { store } = await getStore('expenses', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        const request = store.put(expense);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('saveExpense IndexedDB failed, fallback updated:', err);
    }
  }

  // 2. Sync with Supabase (queue on failure)
  const userId = await getSupabaseUserId();
  const expensePayload = {
    id: expense.id,
    user_id: userId,
    date: expense.date,
    amount: expense.amount || 0,
    category: expense.category || 'Lainnya',
    notes: expense.notes || '',
  };
  if (userId) {
    try {
      const { error } = await supabase.from('expenses').upsert(expensePayload, { onConflict: 'id' });
      if (error) {
        console.warn('Expense upsert failed, queued for retry:', error.message);
        enqueueSync({ type: 'expense_upsert', payload: expensePayload });
      } else {
        void flushSyncQueue();
      }
    } catch (err) {
      console.warn('Expense upsert threw, queued for retry:', err);
      enqueueSync({ type: 'expense_upsert', payload: expensePayload });
    }
  } else {
    enqueueSync({ type: 'expense_upsert', payload: expensePayload });
  }
}

export async function deleteExpense(id: string): Promise<void> {
  // 1. Delete locally
  if (useFallback) {
    const expenses = getFallbackData<Expense[]>('kasirpro_expenses', []);
    const filtered = expenses.filter(e => e.id !== id);
    saveFallbackData('kasirpro_expenses', filtered);
  } else {
    try {
      const { store } = await getStore('expenses', 'readwrite');
      await new Promise<void>((resolve, reject) => {
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    } catch (err) {
      console.warn('deleteExpense IndexedDB failed, fallback updated:', err);
    }
  }

  // 2. Sync with Supabase (queue on failure)
  const userId = await getSupabaseUserId();
  if (userId) {
    try {
      const { error } = await supabase.from('expenses').delete().eq('id', id).eq('user_id', userId);
      if (error) {
        console.warn('Expense delete failed, queued for retry:', error.message);
        enqueueSync({ type: 'expense_delete', id });
      } else {
        void flushSyncQueue();
      }
    } catch (err) {
      console.warn('Expense delete threw, queued for retry:', err);
      enqueueSync({ type: 'expense_delete', id });
    }
  } else {
    enqueueSync({ type: 'expense_delete', id });
  }
}

