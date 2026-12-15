export interface AndroidScannerBridgeInterface {
  scan: () => void;
}

declare global {
  interface Window {
    AndroidScanner?: AndroidScannerBridgeInterface;
    onNativeScan?: (code: string) => void;
    onNativeScanError?: (message: string) => void;
    openScan?: () => void;
    __pendingNativeScans?: string[];
  }
}

interface NativeScanSubscriber {
  id: number;
  onScan: (code: string) => void;
  onError?: (message: string) => void;
  onOpen?: () => void;
}

let nextSubId = 1;
const subscribers: NativeScanSubscriber[] = [];

export function hasNativeAndroidScanner(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AndroidScanner !== 'undefined' &&
    typeof window.AndroidScanner.scan === 'function'
  );
}

export function triggerNativeAndroidScan(): boolean {
  if (!hasNativeAndroidScanner()) return false;
  try {
    window.AndroidScanner!.scan();
    return true;
  } catch (err) {
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Scanner could not start';
    window.onNativeScanError?.(message);
    return false;
  }
}

function syncWindowHandlers(): void {
  if (typeof window === 'undefined') return;

  window.onNativeScan = (code: string) => {
    const cleaned = String(code ?? '').trim();
    if (!cleaned) return;
    const active = subscribers[subscribers.length - 1];
    if (active) {
      active.onScan(cleaned);
    } else {
      window.__pendingNativeScans = window.__pendingNativeScans || [];
      window.__pendingNativeScans.push(cleaned);
    }
  };

  window.onNativeScanError = (message: string) => {
    const msg = String(message ?? '').trim() || 'Scanner could not start';
    const active = subscribers[subscribers.length - 1];
    if (active?.onError) {
      active.onError(msg);
    }
  };

  window.openScan = () => {
    if (hasNativeAndroidScanner()) {
      triggerNativeAndroidScan();
      return;
    }
    const active = subscribers[subscribers.length - 1];
    active?.onOpen?.();
  };
}

/**
 * Registers the top-most native Android ML Kit scanner listener.
 * While a modal (like Stock-In or Product Form scanner) is open, it takes priority;
 * when it unmounts, control automatically returns to the underlying screen (e.g. BillingView).
 */
export function registerNativeScannerListener(handlers: {
  onScan: (code: string) => void;
  onError?: (message: string) => void;
  onOpen?: () => void;
}): () => void {
  const entry: NativeScanSubscriber = {
    id: nextSubId++,
    ...handlers,
  };
  subscribers.push(entry);
  syncWindowHandlers();

  // Flush any buffered scan received before React mounted
  if (typeof window !== 'undefined' && window.__pendingNativeScans?.length) {
    const queued = window.__pendingNativeScans.splice(0);
    queued.forEach((code) => entry.onScan(code));
  }

  return () => {
    const idx = subscribers.findIndex((s) => s.id === entry.id);
    if (idx !== -1) {
      subscribers.splice(idx, 1);
    }
    syncWindowHandlers();
  };
}
