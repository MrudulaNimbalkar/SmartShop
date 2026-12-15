import {Product} from '../types';
import {getExpiryStatus, getStockStatus} from './billing';

const SCAN_CHIME_STORAGE_KEY = 'dukaansathi_scan_chime_enabled_v1';
const AUDIO_ALERT_PREFS_KEY = 'dukaansathi_audio_alert_prefs_v1';

export interface AudioAlertPrefs {
  lowStockEnabled: boolean;
  expiringEnabled: boolean;
}

let sharedAudioCtx: AudioContext | null = null;
let autoUnlockInstalled = false;
let lastChimeTimestamp = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function unlockAudioContext(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function installAudioContextAutoUnlock(): () => void {
  if (typeof window === 'undefined' || autoUnlockInstalled) {
    return () => {};
  }
  autoUnlockInstalled = true;

  const handleFirstGesture = () => {
    unlockAudioContext();
  };

  window.addEventListener('pointerdown', handleFirstGesture, {passive: true, capture: true});
  window.addEventListener('keydown', handleFirstGesture, {passive: true, capture: true});

  return () => {
    autoUnlockInstalled = false;
    window.removeEventListener('pointerdown', handleFirstGesture, {capture: true});
    window.removeEventListener('keydown', handleFirstGesture, {capture: true});
  };
}

export function readAudioAlertPrefs(): AudioAlertPrefs {
  try {
    const raw = localStorage.getItem(AUDIO_ALERT_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioAlertPrefs>;
      return {
        lowStockEnabled: parsed.lowStockEnabled !== false,
        expiringEnabled: parsed.expiringEnabled !== false,
      };
    }
    const legacyRaw = localStorage.getItem(SCAN_CHIME_STORAGE_KEY);
    const legacyEnabled = legacyRaw === null ? true : legacyRaw === 'true';
    return {
      lowStockEnabled: legacyEnabled,
      expiringEnabled: legacyEnabled,
    };
  } catch {
    return {lowStockEnabled: true, expiringEnabled: true};
  }
}

export function saveAudioAlertPrefs(prefs: AudioAlertPrefs): void {
  try {
    localStorage.setItem(AUDIO_ALERT_PREFS_KEY, JSON.stringify(prefs));
    const anyEnabled = prefs.lowStockEnabled || prefs.expiringEnabled;
    localStorage.setItem(SCAN_CHIME_STORAGE_KEY, anyEnabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function readScanChimeEnabled(): boolean {
  const prefs = readAudioAlertPrefs();
  return prefs.lowStockEnabled || prefs.expiringEnabled;
}

export function saveScanChimeEnabled(enabled: boolean): void {
  saveAudioAlertPrefs({
    lowStockEnabled: enabled,
    expiringEnabled: enabled,
  });
}

export function playBarcodeScanBeep(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const emitBeep = () => {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1850, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.28, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.11);
  };

  if (ctx.state === 'suspended') {
    void ctx.resume().then(emitBeep).catch(() => {});
  } else {
    emitBeep();
  }
}

export function triggerScanFeedback(): void {
  playBarcodeScanBeep();
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(65);
    }
  } catch {
    // Ignore vibration errors on unsupported browsers
  }
}

export function playStockExpiryAlertChime(severity: 'warning' | 'urgent' = 'warning'): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const nowMs = Date.now();
  if (nowMs - lastChimeTimestamp < 220) {
    return;
  }
  lastChimeTimestamp = nowMs;

  const triggerNotes = () => {
    const now = ctx.currentTime;
    const notes =
      severity === 'urgent'
        ? [
            {freq: 987.77, start: 0, dur: 0.14}, // B5
            {freq: 739.99, start: 0.16, dur: 0.14}, // F#5
            {freq: 987.77, start: 0.32, dur: 0.22}, // B5
          ]
        : [
            {freq: 783.99, start: 0, dur: 0.15}, // G5
            {freq: 1046.5, start: 0.17, dur: 0.24}, // C6
          ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.24, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + note.start + note.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + note.start);
      osc.stop(now + note.start + note.dur + 0.02);
    }
  };

  if (ctx.state === 'suspended') {
    void ctx.resume().then(triggerNotes).catch(() => {});
  } else {
    triggerNotes();
  }
}

export function triggerInventoryAlertChime(params: {
  stockState: 'out' | 'low' | 'ok';
  expiryState: 'none' | 'ok' | 'soon' | 'expired';
}): boolean {
  const {stockState, expiryState} = params;
  const prefs = readAudioAlertPrefs();
  const stockAlert = prefs.lowStockEnabled && (stockState === 'out' || stockState === 'low');
  const expiryAlert =
    prefs.expiringEnabled && (expiryState === 'expired' || expiryState === 'soon');

  if (!stockAlert && !expiryAlert) return false;

  const isUrgent =
    (stockAlert && stockState === 'out') || (expiryAlert && expiryState === 'expired');
  playStockExpiryAlertChime(isUrgent ? 'urgent' : 'warning');
  return true;
}

export function chimeForProductBatch(
  products: Product[],
  cartQtyByProductId?: Record<string, number>
): boolean {
  const prefs = readAudioAlertPrefs();
  let shouldWarn = false;
  let shouldUrgent = false;

  for (const prod of products) {
    const usedQty = cartQtyByProductId?.[prod.id] || 0;
    const projectedQty = Math.max(0, Number((prod.stockQty - usedQty).toFixed(3)));
    const projectedProd = usedQty > 0 ? {...prod, stockQty: projectedQty} : prod;
    const stockState = getStockStatus(projectedProd);
    const expiryState = getExpiryStatus(prod.expiryDate).state;

    if (prefs.lowStockEnabled && (stockState === 'out' || stockState === 'low')) {
      shouldWarn = true;
      if (stockState === 'out') shouldUrgent = true;
    }
    if (prefs.expiringEnabled && (expiryState === 'soon' || expiryState === 'expired')) {
      shouldWarn = true;
      if (expiryState === 'expired') shouldUrgent = true;
    }
  }

  if (!shouldWarn) return false;
  playStockExpiryAlertChime(shouldUrgent ? 'urgent' : 'warning');
  return true;
}

const STOCK_RANK: Record<'ok' | 'low' | 'out', number> = {
  ok: 0,
  low: 1,
  out: 2,
};

const EXPIRY_RANK: Record<'none' | 'ok' | 'soon' | 'expired', number> = {
  none: 0,
  ok: 0,
  soon: 1,
  expired: 2,
};

/**
 * Compares previous vs next product snapshots and chimes via Web Audio API oscillators
 * whenever any product newly drops below low stock (or reaches out of stock),
 * or newly enters/worsens its approaching-expiry window.
 */
export function evaluateAndChimeOnInventoryChange(
  prevProducts: Product[],
  nextProducts: Product[]
): boolean {
  const prefs = readAudioAlertPrefs();
  if (!prefs.lowStockEnabled && !prefs.expiringEnabled) return false;

  const prevMap = new Map(prevProducts.map((p) => [p.id, p]));
  let triggeredWarning = false;
  let triggeredUrgent = false;

  for (const nextProd of nextProducts) {
    const prevProd = prevMap.get(nextProd.id);
    const nextStock = getStockStatus(nextProd);
    const prevStock = prevProd ? getStockStatus(prevProd) : 'ok';

    const stockDropped =
      STOCK_RANK[nextStock] > STOCK_RANK[prevStock] ||
      (prevProd !== undefined &&
        nextProd.stockQty < prevProd.stockQty &&
        nextStock !== 'ok');

    if (prefs.lowStockEnabled && stockDropped) {
      triggeredWarning = true;
      if (nextStock === 'out') triggeredUrgent = true;
    }

    const nextExp = getExpiryStatus(nextProd.expiryDate).state;
    const prevExp = prevProd ? getExpiryStatus(prevProd.expiryDate).state : 'none';
    const expiryEnteredOrWorsened =
      EXPIRY_RANK[nextExp] > EXPIRY_RANK[prevExp];

    if (prefs.expiringEnabled && expiryEnteredOrWorsened) {
      triggeredWarning = true;
      if (nextExp === 'expired') triggeredUrgent = true;
    }
  }

  if (!triggeredWarning) return false;
  playStockExpiryAlertChime(triggeredUrgent ? 'urgent' : 'warning');
  return true;
}
