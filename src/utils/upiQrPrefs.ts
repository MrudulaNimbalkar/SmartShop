import {ShopCategory} from '../types';

export type UpiQrMode = 'generated' | 'uploaded';

export interface UpiQrPreferences {
  mode: UpiQrMode;
  merchantName: string;
  customQrDataUrl: string;
}

const STORAGE_PREFIX = 'dukaansathi_upiqr_v1_';

function storageKey(uid: string, category: ShopCategory): string {
  return `${STORAGE_PREFIX}${uid || 'local'}_${category}`;
}

export function readUpiQrPrefs(uid: string, category: ShopCategory): UpiQrPreferences {
  try {
    const raw = localStorage.getItem(storageKey(uid, category));
    if (!raw) {
      return {mode: 'generated', merchantName: '', customQrDataUrl: ''};
    }
    const parsed = JSON.parse(raw) as Partial<UpiQrPreferences>;
    return {
      mode: parsed.mode === 'uploaded' && parsed.customQrDataUrl ? 'uploaded' : 'generated',
      merchantName: typeof parsed.merchantName === 'string' ? parsed.merchantName : '',
      customQrDataUrl: typeof parsed.customQrDataUrl === 'string' ? parsed.customQrDataUrl : '',
    };
  } catch {
    return {mode: 'generated', merchantName: '', customQrDataUrl: ''};
  }
}

export function saveUpiQrPrefs(
  uid: string,
  category: ShopCategory,
  prefs: UpiQrPreferences
): boolean {
  try {
    localStorage.setItem(storageKey(uid, category), JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

export function resizeQrImageFile(file: File, maxDim = 640): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose an image file (PNG, JPG, or WebP).'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Empty image file.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or unsupported image format.'));
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          reject(new Error('Could not determine image dimensions.'));
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        // Fill white background so transparent PNG QR codes stay scannable
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressed = canvas.toDataURL('image/png');
        resolve(compressed.length > 350_000 ? canvas.toDataURL('image/jpeg', 0.88) : compressed);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
