import {BillRecord, ShopCategory} from '../types';
import {ReportRange} from './salesAnalytics';

export interface QueuedWhatsAppPdf {
  id: string;
  uid: string;
  category: ShopCategory;
  kind: 'bill' | 'udhar' | 'report';
  bill?: BillRecord;
  customerId?: string;
  reportRange?: ReportRange;
  customerName: string;
  customerPhone: string;
  amount: number;
  filename: string;
  messageText: string;
  createdAt: string;
}

const WA_QUEUE_STORAGE_KEY = 'dukaansathi_wa_queue_v1';
const WA_QUEUE_EVENT = 'dukaansathi-wa-queue-changed';

export function readWhatsAppQueue(uid: string, category: ShopCategory): QueuedWhatsAppPdf[] {
  try {
    const raw = localStorage.getItem(WA_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as QueuedWhatsAppPdf[];
    if (!Array.isArray(all)) return [];
    return all.filter((item) => item.uid === uid && item.category === category);
  } catch {
    return [];
  }
}

function readAllQueue(): QueuedWhatsAppPdf[] {
  try {
    const raw = localStorage.getItem(WA_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as QueuedWhatsAppPdf[];
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

function writeAllQueue(items: QueuedWhatsAppPdf[]): void {
  try {
    localStorage.setItem(WA_QUEUE_STORAGE_KEY, JSON.stringify(items.slice(0, 60)));
    window.dispatchEvent(new CustomEvent(WA_QUEUE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function enqueueWhatsAppPdf(item: Omit<QueuedWhatsAppPdf, 'id' | 'createdAt'>): QueuedWhatsAppPdf {
  const all = readAllQueue();
  const deduped = all.filter(
    (x) =>
      !(
        x.uid === item.uid &&
        x.category === item.category &&
        x.filename === item.filename &&
        x.customerPhone === item.customerPhone
      )
  );
  const entry: QueuedWhatsAppPdf = {
    ...item,
    id: `waq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  writeAllQueue([entry, ...deduped]);
  return entry;
}

export function removeQueuedWhatsAppPdf(id: string): void {
  const all = readAllQueue();
  writeAllQueue(all.filter((item) => item.id !== id));
}

export function subscribeWhatsAppQueue(callback: () => void): () => void {
  const handler = () => callback();
  window.addEventListener(WA_QUEUE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(WA_QUEUE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}
