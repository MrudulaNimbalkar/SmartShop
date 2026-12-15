import type {
  Html5Qrcode as Html5QrcodeNpmType,
  Html5QrcodeSupportedFormats as Html5QrcodeFormatsNpmType,
} from 'html5-qrcode';

export const HTML5_QRCODE_CDN_URL =
  'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';

export interface Html5QrcodeRuntime {
  Html5Qrcode: typeof Html5QrcodeNpmType;
  Html5QrcodeSupportedFormats: typeof Html5QrcodeFormatsNpmType;
  source: 'cdn' | 'bundled';
}

interface GlobalWithScanner {
  Html5Qrcode?: typeof Html5QrcodeNpmType;
  Html5QrcodeSupportedFormats?: typeof Html5QrcodeFormatsNpmType;
}

let cdnLoadPromise: Promise<Html5QrcodeRuntime> | null = null;

export async function loadHtml5QrcodeFromCdn(): Promise<Html5QrcodeRuntime> {
  const g = window as unknown as GlobalWithScanner;
  if (g.Html5Qrcode && g.Html5QrcodeSupportedFormats) {
    return {
      Html5Qrcode: g.Html5Qrcode,
      Html5QrcodeSupportedFormats: g.Html5QrcodeSupportedFormats,
      source: 'cdn',
    };
  }

  if (cdnLoadPromise) return cdnLoadPromise;

  cdnLoadPromise = new Promise<Html5QrcodeRuntime>((resolve, reject) => {
    const resolveFromGlobal = (): boolean => {
      const globalObj = window as unknown as GlobalWithScanner;
      if (globalObj.Html5Qrcode && globalObj.Html5QrcodeSupportedFormats) {
        resolve({
          Html5Qrcode: globalObj.Html5Qrcode,
          Html5QrcodeSupportedFormats: globalObj.Html5QrcodeSupportedFormats,
          source: 'cdn',
        });
        return true;
      }
      return false;
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${HTML5_QRCODE_CDN_URL}"]`
    );

    const fallbackToBundled = async () => {
      try {
        const mod = await import('html5-qrcode');
        resolve({
          Html5Qrcode: mod.Html5Qrcode,
          Html5QrcodeSupportedFormats: mod.Html5QrcodeSupportedFormats,
          source: 'bundled',
        });
      } catch (err) {
        cdnLoadPromise = null;
        reject(err);
      }
    };

    if (existingScript) {
      if (resolveFromGlobal()) return;
      const onLoad = () => {
        if (!resolveFromGlobal()) void fallbackToBundled();
      };
      const onError = () => {
        void fallbackToBundled();
      };
      existingScript.addEventListener('load', onLoad, {once: true});
      existingScript.addEventListener('error', onError, {once: true});
      // Safety timeout in case existing deferred script already failed silently
      setTimeout(() => {
        if (!resolveFromGlobal()) void fallbackToBundled();
      }, 3000);
      return;
    }

    const script = document.createElement('script');
    script.src = HTML5_QRCODE_CDN_URL;
    script.async = true;
    script.onload = () => {
      if (!resolveFromGlobal()) void fallbackToBundled();
    };
    script.onerror = () => {
      void fallbackToBundled();
    };
    document.head.appendChild(script);
  });

  return cdnLoadPromise;
}
