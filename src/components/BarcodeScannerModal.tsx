import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Camera,
  Globe,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ScanLine,
} from 'lucide-react';
import {KNOWN_BARCODE_FALLBACKS} from '../data/defaultCatalog';
import {t} from '../i18n/translations';
import {Language, Product, ProductUnit, ShopCategory} from '../types';
import {encodeBarcode} from '../utils/barcodeStickers';
import {
  findProductByBarcode,
  getExpiryStatus,
  getStockStatus,
  lookupBarcodeOnline,
} from '../utils/billing';
import {loadHtml5QrcodeFromCdn} from '../utils/html5QrcodeCdn';
import {
  hasNativeAndroidScanner,
  registerNativeScannerListener,
  triggerNativeAndroidScan,
} from '../utils/androidScannerBridge';
import {
  playStockExpiryAlertChime,
  readScanChimeEnabled,
  saveScanChimeEnabled,
  triggerInventoryAlertChime,
  triggerScanFeedback,
  unlockAudioContext,
} from '../utils/audioAlert';
import {VoiceMicButton} from './VoiceMicButton';

const CAMERA_ERROR_MESSAGE =
  'Camera permission allow karo. Camera ke liye https link chahiye.';
const DUPLICATE_COOLDOWN_MS = 1500;

interface CameraDevice {
  id: string;
  label: string;
}

interface BarcodeScannerModalProps {
  lang: Language;
  category: ShopCategory;
  products: Product[];
  mode?: 'billing' | 'stock-pick';
  submitLabel?: string;
  onClose: () => void;
  onAddExistingToCart?: (product: Product) => void;
  onSaveNewProductAndAdd?: (product: Product) => void;
  onSelectForStock?: (
    barcode: string,
    existingProduct?: Product,
    prefill?: {name?: string; price?: string; imageUrl?: string}
  ) => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  lang,
  category,
  products,
  mode = 'billing',
  submitLabel,
  onClose,
  onAddExistingToCart,
  onSaveNewProductAndAdd,
  onSelectForStock,
}) => {
  const scannerRegionId = 'dukaansathi-barcode-reader';
  const html5QrRef = useRef<InstanceType<
    Awaited<ReturnType<typeof loadHtml5QrcodeFromCdn>>['Html5Qrcode']
  > | null>(null);
  const stopChainRef = useRef<Promise<void>>(Promise.resolve());
  const lastScannedRef = useRef<{code: string; at: number}>({code: '', at: 0});
  const pendingNewCodeRef = useRef<string | null>(null);
  const scanFileInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);
  const nameEditedRef = useRef(false);
  const priceEditedRef = useRef(false);
  const activeLookupCodeRef = useRef<string>('');
  const productsRef = useRef<Product[]>(products);
  productsRef.current = products;
  const nativeScannerAvailable = useMemo(() => hasNativeAndroidScanner(), []);
  const nativeAutoTriggeredRef = useRef(false);

  const [cameraError, setCameraError] = useState<string>('');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraSession, setCameraSession] = useState(0);
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [activeCameraId, setActiveCameraId] = useState<string>('');
  const [photoScanLoading, setPhotoScanLoading] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);

  const [manualCode, setManualCode] = useState('');
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [chimeEnabled, setChimeEnabled] = useState<boolean>(() => readScanChimeEnabled());
  const chimeEnabledRef = useRef(chimeEnabled);
  chimeEnabledRef.current = chimeEnabled;

  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'warning' | 'info';
    text: string;
  } | null>(null);

  const [lastMatchedCard, setLastMatchedCard] = useState<{
    code: string;
    name: string;
    price: number;
    count: number;
  } | null>(null);

  const [pendingNewCode, setPendingNewCode] = useState<string | null>(null);
  pendingNewCodeRef.current = pendingNewCode;

  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newUnit, setNewUnit] = useState<ProductUnit>('pack');
  const [newStock, setNewStock] = useState('20');
  const [newImageUrl, setNewImageUrl] = useState<string>('');

  const encodedVisibleBarcode = useMemo(() => {
    const code = pendingNewCode || lastMatchedCard?.code || '';
    return code ? encodeBarcode(code) : null;
  }, [pendingNewCode, lastMatchedCard]);

  const stopScannerCleanly = useCallback(async () => {
    const qrInstance = html5QrRef.current;
    html5QrRef.current = null;
    if (!qrInstance) return;
    try {
      if (qrInstance.isScanning) {
        await qrInstance.stop().catch(() => {});
      }
      qrInstance.clear();
    } catch {
      // Safe cleanup
    }
  }, []);

  const handleDetectedBarcode = useCallback(
    async (rawCode: string, fromCamera = false) => {
      const code = rawCode.trim();
      if (!code) return;

      if (fromCamera && pendingNewCodeRef.current) {
        return;
      }

      const now = Date.now();
      if (
        fromCamera &&
        lastScannedRef.current.code === code &&
        now - lastScannedRef.current.at < DUPLICATE_COOLDOWN_MS
      ) {
        // Ignore duplicate detection of the exact same code within 1.5 seconds
        return;
      }

      lastScannedRef.current = {code, at: now};
      setManualCode(code);
      setCameraError('');
      triggerScanFeedback();

      const existing = findProductByBarcode(productsRef.current, code);
      if (existing) {
        if (mode === 'stock-pick' && onSelectForStock) {
          await stopScannerCleanly();
          onSelectForStock(existing.barcode?.trim() || code, existing);
          onClose();
          return;
        }

        // Continuous scanning: add immediately to bill and keep scanning!
        onAddExistingToCart?.(existing);
        setScannedCount((c) => {
          const next = c + 1;
          setLastMatchedCard({
            code: existing.barcode?.trim() || code,
            name: existing.name,
            price: existing.price,
            count: next,
          });
          return next;
        });

        const stockState = getStockStatus(existing);
        const expiryState = getExpiryStatus(existing.expiryDate);
        const alertReasons: string[] = [];

        if (expiryState.state === 'expired') {
          alertReasons.push(t(lang, 'expiredLabel'));
        } else if (expiryState.state === 'soon') {
          alertReasons.push(`${t(lang, 'expiringSoonLabel')} (${expiryState.daysLeft}d)`);
        }

        if (stockState === 'out') {
          alertReasons.push(t(lang, 'outOfStockLabel'));
        } else if (stockState === 'low') {
          alertReasons.push(`${t(lang, 'lowStockLabel')}: ${existing.stockQty} ${existing.unit}`);
        }

        const hasAlert = alertReasons.length > 0;
        if (hasAlert && chimeEnabledRef.current) {
          setTimeout(() => {
            triggerInventoryAlertChime({
              stockState,
              expiryState: expiryState.state,
            });
          }, 140);
        }

        setStatusBanner(
          hasAlert
            ? {
                type: 'warning',
                text: `Added ${existing.name} (₹${existing.price.toFixed(2)}) — ${alertReasons.join(' · ')}`,
              }
            : {
                type: 'success',
                text: `Added ${existing.name} (₹${existing.price.toFixed(2)}) — scan next item`,
              }
        );
        return;
      }

      // Unknown barcode -> pause camera while user fills small Name + Price form
      await stopScannerCleanly();

      if (mode === 'stock-pick' && onSelectForStock) {
        const fb = KNOWN_BARCODE_FALLBACKS[code];
        onSelectForStock(
          code,
          undefined,
          fb
            ? {
                name: fb.name,
                price: String(fb.suggestedPrice),
                imageUrl: fb.imageUrl || '',
              }
            : undefined
        );
        onClose();
        return;
      }

      nameEditedRef.current = false;
      priceEditedRef.current = false;
      activeLookupCodeRef.current = code;

      const fallback = KNOWN_BARCODE_FALLBACKS[code];
      setPendingNewCode(code);

      if (fallback) {
        setNewName(fallback.name);
        setNewPrice(String(fallback.suggestedPrice));
        setNewImageUrl(fallback.imageUrl || '');
        setStatusBanner({
          type: 'info',
          text: `New barcode ${code} — matched "${fallback.name}". Confirm & save.`,
        });
      } else {
        setNewName('');
        setNewPrice('');
        setNewImageUrl('');
        setStatusBanner({
          type: 'info',
          text: `Unknown barcode ${code} — enter name & price below.`,
        });
      }

      setTimeout(() => {
        if (fallback) {
          priceInputRef.current?.focus();
        } else {
          nameInputRef.current?.focus();
        }
      }, 60);

      // Non-blocking background lookup
      if (!fallback && typeof navigator !== 'undefined' && navigator.onLine) {
        setSearchingOnline(true);
        const online = await lookupBarcodeOnline(code);
        if (activeLookupCodeRef.current === code) {
          setSearchingOnline(false);
          if (online.found && online.name) {
            if (!nameEditedRef.current) {
              setNewName(online.name);
            }
            if (online.imageUrl) {
              setNewImageUrl((prev) => prev || online.imageUrl || '');
            }
            setStatusBanner({
              type: 'success',
              text: `Barcode ${code}: found "${online.name}". Enter price & save.`,
            });
            if (!priceEditedRef.current) {
              setTimeout(() => priceInputRef.current?.focus(), 40);
            }
          }
        }
      } else {
        setSearchingOnline(false);
      }
    },
    [lang, mode, onAddExistingToCart, onClose, onSelectForStock, stopScannerCleanly]
  );

  // Route window.onNativeScan / onNativeScanError to this modal while open
  useEffect(() => {
    return registerNativeScannerListener({
      onScan: (code) => {
        unlockAudioContext();
        void handleDetectedBarcode(code, false);
      },
      onError: (msg) => {
        setCameraError(msg || 'Scanner could not start');
      },
      onOpen: () => {
        triggerNativeAndroidScan();
      },
    });
  }, [handleDetectedBarcode]);

  // Start / Restart live back camera whenever scanner region is visible (!pendingNewCode)
  useEffect(() => {
    if (pendingNewCode) return;
    if (nativeScannerAvailable) {
      if (!nativeAutoTriggeredRef.current) {
        nativeAutoTriggeredRef.current = true;
        triggerNativeAndroidScan();
      }
      return;
    }
    let mounted = true;

    const startCamera = async () => {
      await stopChainRef.current;
      if (!mounted) return;
      const el = document.getElementById(scannerRegionId);
      if (!el) return;

      setCameraReady(false);
      setCameraError('');

      try {
        const {Html5Qrcode, Html5QrcodeSupportedFormats} = await loadHtml5QrcodeFromCdn();
        if (!mounted) return;

        const formats = [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
        ];

        const qr = new Html5Qrcode(scannerRegionId, {
          verbose: false,
          formatsToSupport: formats,
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true,
          },
        });
        html5QrRef.current = qr;

        const scanConfig = {
          fps: 15,
          disableFlip: false,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => ({
            width: Math.max(180, Math.min(340, Math.floor(viewfinderWidth * 0.86))),
            height: Math.max(110, Math.min(180, Math.floor(viewfinderHeight * 0.56))),
          }),
        };

        const onSuccess = (decodedText: string) => {
          if (!mounted) return;
          const cleaned = decodedText.trim();
          if (!cleaned) return;
          unlockAudioContext();
          void handleDetectedBarcode(cleaned, true);
        };

        if (activeCameraId) {
          await qr.start(activeCameraId, scanConfig, onSuccess, () => {});
        } else {
          try {
            await qr.start({facingMode: 'environment'}, scanConfig, onSuccess, () => {});
          } catch {
            const list = await Html5Qrcode.getCameras().catch(() => []);
            if (!mounted) return;
            if (list.length > 0) {
              setCameras(list.map((c) => ({id: c.id, label: c.label || 'Camera'})));
              const backCam =
                list.find((c) => /back|rear|environment/i.test(c.label)) ||
                list[list.length - 1];
              setActiveCameraId(backCam.id);
              await qr.start(backCam.id, scanConfig, onSuccess, () => {});
            } else {
              throw new Error('No cameras found');
            }
          }
        }

        if (mounted) {
          setCameraReady(true);
          Html5Qrcode.getCameras()
            .then((list) => {
              if (mounted && list.length > 0) {
                setCameras(list.map((c) => ({id: c.id, label: c.label || 'Camera'})));
              }
            })
            .catch(() => {});
        }
      } catch {
        if (mounted) {
          setCameraReady(false);
          setCameraError(CAMERA_ERROR_MESSAGE);
        }
      }
    };

    void startCamera();

    return () => {
      mounted = false;
      stopChainRef.current = stopScannerCleanly();
    };
  }, [
    activeCameraId,
    cameraSession,
    handleDetectedBarcode,
    nativeScannerAvailable,
    pendingNewCode,
    stopScannerCleanly,
  ]);

  const handleScanFromPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    unlockAudioContext();
    setPhotoScanLoading(true);
    setCameraError('');
    try {
      await stopScannerCleanly();
      const {Html5Qrcode, Html5QrcodeSupportedFormats} = await loadHtml5QrcodeFromCdn();
      const tempId = `${scannerRegionId}-file-tmp`;
      let tempEl = document.getElementById(tempId);
      if (!tempEl) {
        tempEl = document.createElement('div');
        tempEl.id = tempId;
        tempEl.style.display = 'none';
        document.body.appendChild(tempEl);
      }
      const fileQr = new Html5Qrcode(tempId, {
        verbose: false,
        formatsToSupport: [
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
        ],
        experimentalFeatures: {useBarCodeDetectorIfSupported: true},
      });
      try {
        const decoded = await fileQr.scanFile(file, false);
        fileQr.clear();
        tempEl.remove();
        if (decoded?.trim()) {
          await handleDetectedBarcode(decoded.trim(), false);
          return;
        }
      } catch {
        try {
          fileQr.clear();
        } catch {
          // ignore
        }
        tempEl.remove();
      }
      setCameraError(
        'Could not read barcode from that photo. Hold the barcode flat in bright light or type the number below.'
      );
      setCameraSession((n) => n + 1);
    } finally {
      setPhotoScanLoading(false);
    }
  };

  const handleManualLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (!trimmed) return;
    unlockAudioContext();
    setManualCode('');
    void handleDetectedBarcode(trimmed, false);
  };

  const handleRescan = () => {
    activeLookupCodeRef.current = '';
    nameEditedRef.current = false;
    priceEditedRef.current = false;
    setPendingNewCode(null);
    setStatusBanner(null);
    setSearchingOnline(false);
    setManualCode('');
    setNewName('');
    setNewPrice('');
    setNewImageUrl('');
    setCameraSession((s) => s + 1);
  };

  const handleSwitchCamera = () => {
    if (cameras.length < 2) return;
    const currentIdx = cameras.findIndex((c) => c.id === activeCameraId);
    const nextIdx = (currentIdx + 1) % cameras.length;
    setActiveCameraId(cameras[nextIdx].id);
  };

  const handleSaveNewProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingNewCode || !newName.trim() || !newPrice) return;
    unlockAudioContext();
    triggerScanFeedback();

    const savedCode = pendingNewCode;
    const product: Product = {
      id: `prod-${Date.now()}`,
      barcode: savedCode,
      name: newName.trim(),
      imageUrl: newImageUrl || undefined,
      category,
      isLoose: false,
      unit: newUnit,
      price: Math.max(0, Number(newPrice)),
      stockQty: Math.max(1, Number(newStock) || 20),
      minStockAlert: 5,
      updatedAt: new Date().toISOString(),
    };

    onSaveNewProductAndAdd?.(product);

    // Prevent double scan of the same packet for 1.5s while resuming continuous scan
    lastScannedRef.current = {code: savedCode, at: Date.now()};
    setScannedCount((c) => {
      const next = c + 1;
      setLastMatchedCard({
        code: savedCode,
        name: product.name,
        price: product.price,
        count: next,
      });
      return next;
    });

    setStatusBanner({
      type: 'success',
      text: `Saved "${product.name}" (₹${product.price.toFixed(2)}) & added to bill — ready for next scan`,
    });

    // Clear form and resume continuous camera scanning
    activeLookupCodeRef.current = '';
    nameEditedRef.current = false;
    priceEditedRef.current = false;
    setPendingNewCode(null);
    setNewName('');
    setNewPrice('');
    setNewImageUrl('');
    setManualCode('');
    setCameraSession((s) => s + 1);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[10px] border border-[#C9A24B]/45 bg-[#F4EEDF] flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5 text-[#0F3D2E]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0F3D2E] truncate">
                {t(lang, 'scannerTitle')}
              </h2>
              {scannedCount > 0 && mode === 'billing' && (
                <div className="text-[11px] font-mono-num font-semibold text-[#0F3D2E]">
                  {scannedCount} scanned · continuous mode active
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={chimeEnabled}
              onClick={() => {
                unlockAudioContext();
                const next = !chimeEnabled;
                setChimeEnabled(next);
                saveScanChimeEnabled(next);
                if (next) {
                  playStockExpiryAlertChime('warning');
                }
              }}
              title="Toggle low-stock & expiry audio alert chime"
              className={`min-h-[40px] px-3 rounded-[10px] border text-xs font-mono-num font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition active:scale-[0.97] ${
                chimeEnabled
                  ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B]'
                  : 'bg-white border-[#0F3D2E]/15 text-[#6B726F] hover:text-[#0F3D2E]'
              }`}
            >
              {chimeEnabled ? (
                <Volume2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline">{chimeEnabled ? 'Chime On' : 'Chime Off'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close scanner"
              className="min-h-[40px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#F4EEDF] inline-flex items-center gap-1 transition"
            >
              <span>{scannedCount > 0 ? 'Done' : ''}</span>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <input
            ref={scanFileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleScanFromPhoto(e)}
            className="hidden"
          />

          {!pendingNewCode && (
            <>
              {nativeScannerAvailable ? (
                <div className="rounded-[14px] border border-[#C9A24B]/60 bg-[#FAF6EE] p-5 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-[12px] bg-[#0F3D2E] text-[#C9A24B] flex items-center justify-center">
                    <ScanLine className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[#0F3D2E]">
                      Android ML Kit Barcode Scanner Ready
                    </div>
                    <p className="text-xs text-[#6B726F]">
                      Uses Google Play Services fast auto-zoom scanner, or scan from photo / type below.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        unlockAudioContext();
                        setCameraError('');
                        triggerNativeAndroidScan();
                      }}
                      className="min-h-[44px] px-5 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-2 transition"
                    >
                      <Camera className="w-4 h-4 text-[#C9A24B]" />
                      <span>Scan Barcode</span>
                    </button>
                    <button
                      type="button"
                      disabled={photoScanLoading}
                      onClick={() => scanFileInputRef.current?.click()}
                      className="min-h-[44px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white hover:bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 disabled:opacity-60 transition"
                    >
                      {photoScanLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#C9A24B]" />
                      ) : (
                        <ScanLine className="w-4 h-4 text-[#0F3D2E]" />
                      )}
                      <span>Photo</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="relative rounded-[14px] overflow-hidden bg-[#0F3D2E] border border-[#0F3D2E]/20 min-h-[240px]">
                  <div id={scannerRegionId} className="w-full min-h-[240px]" />

                  {cameraReady && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-4">
                      <div className="w-[82%] max-w-[300px] h-[126px] rounded-[12px] border-2 border-[#C9A24B] shadow-[0_0_0_9999px_rgba(10,30,22,0.28)] relative flex items-center justify-center">
                        <div className="w-[92%] h-[2px] bg-[#D9694A] shadow-[0_0_10px_#D9694A]" />
                      </div>
                    </div>
                  )}

                  {!cameraReady && !cameraError && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm font-mono-num text-[#F4EEDF] bg-[#0F3D2E]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#C9A24B]" />
                      <span>Starting back camera...</span>
                    </div>
                  )}

                  <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5 z-10">
                    {cameras.length > 1 && (
                      <button
                        type="button"
                        onClick={handleSwitchCamera}
                        className="min-h-[34px] px-2.5 rounded-[8px] bg-[#0F3D2E]/85 backdrop-blur-sm border border-[#C9A24B]/50 text-white text-[11px] font-mono-num font-semibold inline-flex items-center gap-1 hover:bg-[#0F3D2E]"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-[#C9A24B]" />
                        <span>Flip</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={photoScanLoading}
                      onClick={() => scanFileInputRef.current?.click()}
                      className="min-h-[34px] px-2.5 rounded-[8px] bg-[#0F3D2E]/85 backdrop-blur-sm border border-[#C9A24B]/50 text-white text-[11px] font-mono-num font-semibold inline-flex items-center gap-1 hover:bg-[#0F3D2E] disabled:opacity-60"
                    >
                      {photoScanLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A24B]" />
                      ) : (
                        <ScanLine className="w-3.5 h-3.5 text-[#C9A24B]" />
                      )}
                      <span>Scan Photo</span>
                    </button>
                  </div>
                </div>
              )}

              {cameraError ? (
                <div className="flex items-start justify-between gap-2.5 p-3.5 rounded-[12px] bg-[#FBF0ED] border border-[#D9694A]/35 text-xs sm:text-sm font-semibold text-[#D9694A]">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-[#D9694A] shrink-0 mt-0.5" />
                    <span>{cameraError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (nativeScannerAvailable) {
                        setCameraError('');
                        triggerNativeAndroidScan();
                      } else {
                        setCameraSession((s) => s + 1);
                      }
                    }}
                    className="px-2.5 py-1 rounded-[8px] bg-white border border-[#0F3D2E]/15 text-xs font-mono-num font-semibold text-[#0F3D2E] shrink-0"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <p className="text-xs text-center text-[#6B726F]">
                  {nativeScannerAvailable
                    ? 'Google ML Kit scanner active'
                    : `${t(lang, 'scannerHint')} · Continuous scan (1.5s duplicate guard)`}
                </p>
              )}

              <form onSubmit={handleManualLookup} className="flex gap-2">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder={t(lang, 'manualBarcode')}
                  className="flex-1 min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
                />
                <button
                  type="submit"
                  className="min-h-[46px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-1.5 whitespace-nowrap transition"
                >
                  <Search className="w-4 h-4 text-[#C9A24B]" />
                  <span>{t(lang, 'lookupOnline')}</span>
                </button>
              </form>

              <div>
                <p className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-2">
                  {t(lang, 'sampleBarcodes')}
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    {code: '8901058000105', label: 'Maggi (8901058...)'},
                    {code: '8901491101837', label: 'Lays (8901491...)'},
                    {code: '8901030820656', label: 'Surf Excel (8901030...)'},
                  ].map((sample) => (
                    <button
                      key={sample.code}
                      type="button"
                      onClick={() => {
                        unlockAudioContext();
                        void handleDetectedBarcode(sample.code, false);
                      }}
                      className="px-3.5 py-1.5 min-h-[40px] rounded-full border border-[#0F3D2E]/15 bg-[#FAF6EE] text-xs font-mono-num font-semibold text-[#0F3D2E] hover:bg-[#F4EEDF] hover:border-[#C9A24B] transition"
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Crisp Visual Barcode Preview + Number Card */}
          {encodedVisibleBarcode && (pendingNewCode || lastMatchedCard) && (
            <div className="p-3.5 rounded-[14px] border border-[#C9A24B]/55 bg-[#FAF6EE] flex flex-col items-center gap-1.5">
              <div className="text-[10px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F]">
                Scanned Barcode ({encodedVisibleBarcode.format})
              </div>
              <div className="w-full max-w-[260px] px-3 py-2 rounded-[10px] bg-white border border-[#0F3D2E]/15 flex flex-col items-center">
                <svg
                  viewBox={`0 0 ${encodedVisibleBarcode.totalModules + 12} 42`}
                  className="w-full h-11 block"
                  preserveAspectRatio="none"
                  shapeRendering="crispEdges"
                  aria-label={`Barcode ${encodedVisibleBarcode.code}`}
                >
                  {encodedVisibleBarcode.runs.map((run, idx) => (
                    <rect
                      key={`${run.x}-${idx}`}
                      x={run.x + 6}
                      y={1}
                      width={run.w}
                      height={run.guard ? 40 : 35}
                      fill="#111413"
                    />
                  ))}
                </svg>
                <div className="mt-1 font-mono-num text-sm font-bold tracking-[0.14em] text-[#0F3D2E]">
                  {pendingNewCode || lastMatchedCard?.code}
                </div>
              </div>
              {!pendingNewCode && lastMatchedCard && (
                <div className="text-sm font-semibold text-[#0F3D2E] text-center">
                  {lastMatchedCard.name} · ₹{lastMatchedCard.price.toFixed(2)}
                </div>
              )}
            </div>
          )}

          {statusBanner && (
            <div
              className={`flex items-center gap-2.5 p-3.5 rounded-[12px] border text-sm font-medium ${
                statusBanner.type === 'success'
                  ? 'bg-[#E8EFEA] border-[#0F3D2E]/25 text-[#0F3D2E]'
                  : statusBanner.type === 'warning'
                  ? 'bg-[#FBF0ED] border-[#D9694A]/40 text-[#D9694A]'
                  : 'bg-[#F4EEDF] border-[#C9A24B]/45 text-[#1E1E1E]'
              }`}
            >
              {statusBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              ) : statusBanner.type === 'warning' ? (
                <AlertTriangle className="w-4 h-4 text-[#D9694A] shrink-0" />
              ) : (
                <Globe className="w-4 h-4 text-[#C9A24B] shrink-0" />
              )}
              <span>{statusBanner.text}</span>
            </div>
          )}

          {pendingNewCode && searchingOnline && (
            <div className="flex items-center justify-center gap-2 text-xs font-mono-num text-[#6B726F]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A24B]" />
              <span>{t(lang, 'searchingOnline')}</span>
            </div>
          )}

          {pendingNewCode && (
            <form onSubmit={handleSaveNewProduct} className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                  {t(lang, 'newBarcodeFound')}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full border border-[#0F3D2E]/15 bg-[#FAF6EE] font-mono-num text-xs font-semibold text-[#0F3D2E]">
                  #{pendingNewCode}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                  Product Name
                </label>
                <div className="flex gap-2">
                  <input
                    ref={nameInputRef}
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => {
                      nameEditedRef.current = true;
                      setNewName(e.target.value);
                    }}
                    placeholder="Enter product name"
                    className="flex-1 min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                  <VoiceMicButton
                    lang={lang}
                    onTranscript={(txt) => {
                      nameEditedRef.current = true;
                      setNewName(txt);
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Selling Price (₹)
                  </label>
                  <input
                    ref={priceInputRef}
                    type="number"
                    required
                    min="0.5"
                    step="0.5"
                    value={newPrice}
                    onChange={(e) => {
                      priceEditedRef.current = true;
                      setNewPrice(e.target.value);
                    }}
                    placeholder="0.00"
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF]/50 font-mono-num font-semibold text-sm text-[#0F3D2E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Unit
                  </label>
                  <select
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value as ProductUnit)}
                    className="w-full min-h-[46px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E]"
                  >
                    <option value="pack">Pack</option>
                    <option value="pcs">Pcs</option>
                    <option value="strip">Strip</option>
                    <option value="kg">Kg</option>
                    <option value="litre">Litre</option>
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Stock Qty
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={newStock}
                    onChange={(e) => setNewStock(e.target.value)}
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E]"
                  />
                </div>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleRescan}
                  className="min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#FAF6EE] transition"
                >
                  Rescan
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[48px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
                >
                  {submitLabel || 'Save + add to bill'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
