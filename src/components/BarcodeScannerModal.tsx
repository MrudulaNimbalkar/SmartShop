import React, {useEffect, useRef, useState} from 'react';
import {Html5Qrcode} from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  Globe,
  Search,
  Volume2,
  VolumeX,
  X,
  CheckCircle2,
  AlertCircle,
  ImagePlus,
} from 'lucide-react';
import {KNOWN_BARCODE_FALLBACKS} from '../data/defaultCatalog';
import {t} from '../i18n/translations';
import {Language, Product, ProductUnit, ShopCategory} from '../types';
import {getExpiryStatus, getStockStatus, lookupBarcodeOnline} from '../utils/billing';
import {
  playStockExpiryAlertChime,
  readScanChimeEnabled,
  saveScanChimeEnabled,
  triggerInventoryAlertChime,
  unlockAudioContext,
} from '../utils/audioAlert';

interface BarcodeScannerModalProps {
  lang: Language;
  category: ShopCategory;
  products: Product[];
  onClose: () => void;
  onAddExistingToCart: (product: Product) => void;
  onSaveNewProductAndAdd: (product: Product) => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  lang,
  category,
  products,
  onClose,
  onAddExistingToCart,
  onSaveNewProductAndAdd,
}) => {
  const scannerRegionId = 'dukaansathi-barcode-reader';
  const html5QrRef = useRef<Html5Qrcode | null>(null);
  const isHandlingRef = useRef(false);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const productsRef = useRef<Product[]>(products);
  productsRef.current = products;

  const [cameraError, setCameraError] = useState<string>('');
  const [cameraReady, setCameraReady] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [chimeEnabled, setChimeEnabled] = useState<boolean>(() => readScanChimeEnabled());
  const chimeEnabledRef = useRef(chimeEnabled);
  chimeEnabledRef.current = chimeEnabled;

  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'warning' | 'info';
    text: string;
  } | null>(null);

  const [pendingNewCode, setPendingNewCode] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newStock, setNewStock] = useState('20');
  const [newUnit, setNewUnit] = useState<ProductUnit>('pack');
  const [newExpiry, setNewExpiry] = useState('');
  const [newImageUrl, setNewImageUrl] = useState<string>('');

  useEffect(() => {
    let mounted = true;
    const qr = new Html5Qrcode(scannerRegionId);
    html5QrRef.current = qr;

    qr.start(
      {facingMode: 'environment'},
      {fps: 10, qrbox: {width: 240, height: 140}},
      (decodedText) => {
        if (!mounted || isHandlingRef.current) return;
        handleDetectedBarcode(decodedText.trim());
      },
      () => {}
    )
      .then(() => {
        if (mounted) setCameraReady(true);
      })
      .catch(() => {
        if (mounted) {
          setCameraError(
            'Camera unavailable or permission denied. Enter or tap a sample barcode below.'
          );
        }
      });

    return () => {
      mounted = false;
      const qrInstance = html5QrRef.current;
      html5QrRef.current = null;
      if (qrInstance) {
        const stopPromise = qrInstance.isScanning ? qrInstance.stop().catch(() => {}) : Promise.resolve();
        void stopPromise.finally(() => {
          try {
            qrInstance.clear();
          } catch {
            // Safe cleanup
          }
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDetectedBarcode = async (code: string) => {
    if (!code) return;
    isHandlingRef.current = true;
    setManualCode(code);

    const existing = productsRef.current.find((p) => p.barcode === code);
    if (existing) {
      onAddExistingToCart(existing);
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
        triggerInventoryAlertChime({
          stockState,
          expiryState: expiryState.state,
        });
      }

      setStatusBanner(
        hasAlert
          ? {
              type: 'warning',
              text: `Added ${existing.name} (₹${existing.price}) — ${alertReasons.join(' · ')}`,
            }
          : {
              type: 'success',
              text: `Added ${existing.name} (₹${existing.price}) to bill`,
            }
      );

      setTimeout(() => {
        isHandlingRef.current = false;
        onClose();
      }, hasAlert ? 1350 : 650);
      return;
    }

    setSearchingOnline(true);
    setPendingNewCode(code);
    const online = await lookupBarcodeOnline(code);
    const fallback = KNOWN_BARCODE_FALLBACKS[code];
    setSearchingOnline(false);

    if (online.found && online.name) {
      setNewName(online.name);
      setNewPrice(fallback ? String(fallback.suggestedPrice) : '');
      setNewImageUrl(online.imageUrl || fallback?.imageUrl || '');
      setStatusBanner({
        type: 'info',
        text: `Fetched product details: ${online.name}`,
      });
    } else if (fallback) {
      setNewName(fallback.name);
      setNewPrice(String(fallback.suggestedPrice));
      setNewImageUrl(fallback.imageUrl || '');
      setStatusBanner({
        type: 'info',
        text: `Matched product: ${fallback.name}`,
      });
    } else {
      setNewName('');
      setNewPrice('');
      setNewImageUrl('');
      setStatusBanner({
        type: 'info',
        text: 'New barcode! Enter product name, price, and optional photo to save.',
      });
    }
    isHandlingRef.current = false;
  };

  const handleProductPhotoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 320;
        const scale = Math.min(1, size / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setNewImageUrl(canvas.toDataURL('image/jpeg', 0.65));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleManualLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    unlockAudioContext();
    handleDetectedBarcode(manualCode.trim());
  };

  const handleSaveNewProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingNewCode || !newName.trim() || !newPrice) return;
    unlockAudioContext();
    const product: Product = {
      id: `prod-${Date.now()}`,
      barcode: pendingNewCode,
      name: newName.trim(),
      imageUrl: newImageUrl || undefined,
      category,
      isLoose: false,
      unit: newUnit,
      price: Math.max(0, Number(newPrice)),
      stockQty: Math.max(0, Number(newStock) || 10),
      minStockAlert: 5,
      expiryDate: newExpiry || undefined,
      updatedAt: new Date().toISOString(),
    };
    const stockState = getStockStatus(product);
    const expiryState = getExpiryStatus(product.expiryDate);
    if (chimeEnabledRef.current) {
      triggerInventoryAlertChime({
        stockState,
        expiryState: expiryState.state,
      });
    }
    onSaveNewProductAndAdd(product);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[10px] border border-[#C9A24B]/45 bg-[#F4EEDF] flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5 text-[#0F3D2E]" />
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0F3D2E] truncate">
              {t(lang, 'scannerTitle')}
            </h2>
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
              <span>{chimeEnabled ? 'Chime On' : 'Chime Off'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close scanner"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {!pendingNewCode && (
            <>
              <div className="relative rounded-[14px] overflow-hidden bg-[#0F3D2E] border border-[#0F3D2E]/20">
                <div id={scannerRegionId} className="w-full min-h-[210px]" />
                {!cameraReady && !cameraError && (
                  <div className="absolute inset-0 flex items-center justify-center text-sm font-mono-num text-[#F4EEDF]">
                    Starting camera...
                  </div>
                )}
              </div>

              {cameraError ? (
                <div className="flex items-start gap-2.5 p-3.5 rounded-[12px] bg-[#FBF0ED] border border-[#D9694A]/35 text-xs sm:text-sm font-medium text-[#1E1E1E]">
                  <AlertCircle className="w-4 h-4 text-[#D9694A] shrink-0 mt-0.5" />
                  <span>{cameraError}</span>
                </div>
              ) : (
                <p className="text-xs text-center text-[#6B726F]">{t(lang, 'scannerHint')}</p>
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
                        handleDetectedBarcode(sample.code);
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

          {searchingOnline && (
            <div className="py-6 text-center text-sm font-mono-num text-[#6B726F]">
              {t(lang, 'searchingOnline')}
            </div>
          )}

          {pendingNewCode && !searchingOnline && (
            <form onSubmit={handleSaveNewProduct} className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                  {t(lang, 'newBarcodeFound')}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full border border-[#0F3D2E]/15 bg-[#FAF6EE] font-mono-num text-xs font-semibold text-[#0F3D2E]">
                  {pendingNewCode}
                </span>
              </div>

              <div className="flex items-center gap-4 p-3 rounded-[14px] border border-[#0F3D2E]/12 bg-[#FAF6EE]">
                <input
                  ref={imgInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleProductPhotoPick}
                  className="hidden"
                />
                {newImageUrl ? (
                  <img
                    src={newImageUrl}
                    alt={newName || 'Scanned product'}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-[10px] object-cover border border-[#0F3D2E]/15 bg-white shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-[10px] bg-white border border-[#0F3D2E]/15 flex items-center justify-center text-[#6B726F] shrink-0">
                    <ImagePlus className="w-6 h-6" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F]">
                    Product Photo
                  </div>
                  <button
                    type="button"
                    onClick={() => imgInputRef.current?.click()}
                    className="mt-1 min-h-[36px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
                  >
                    {newImageUrl ? 'Change Photo' : 'Add / Snap Photo'}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Enter product name"
                  className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Selling Price (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="0.5"
                    step="0.5"
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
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
                    <option value="litre">Litre</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Opening Stock
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={newStock}
                    onChange={(e) => setNewStock(e.target.value)}
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    value={newExpiry}
                    onChange={(e) => setNewExpiry(e.target.value)}
                    className="w-full min-h-[46px] px-3 rounded-[10px] border border-[#0F3D2E]/15 text-sm text-[#1E1E1E]"
                  />
                </div>
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingNewCode(null);
                    setStatusBanner(null);
                  }}
                  className="min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#FAF6EE] transition"
                >
                  Rescan
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[48px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
                >
                  {t(lang, 'addToBill')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
