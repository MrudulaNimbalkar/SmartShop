import React, {useMemo, useState} from 'react';
import {
  Barcode,
  CheckCircle2,
  Download,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  X,
} from 'lucide-react';
import {Language, Product} from '../types';
import {formatINR} from '../utils/billing';
import {
  downloadBarcodeStickerSheetPdf,
  encodeBarcode,
  generateUniqueEan13,
  printBarcodeStickerSheet,
  StickerPrintItem,
  StickerSheetLayout,
} from '../utils/barcodeStickers';

interface BarcodeStickerModalProps {
  lang: Language;
  shopName: string;
  products: Product[];
  initialProductId?: string | null;
  onSaveProduct: (product: Product) => void;
  onClose: () => void;
}

const DEFAULT_QTY = 6;

function getProductDisplayName(p: Product, lang: Language): string {
  return lang === 'mr' && p.nameMr ? p.nameMr : p.name;
}

export const BarcodeStickerModal: React.FC<BarcodeStickerModalProps> = ({
  lang,
  shopName,
  products,
  initialProductId,
  onSaveProduct,
  onClose,
}) => {
  const initialTarget = initialProductId
    ? products.find((p) => p.id === initialProductId) || null
    : null;

  const [includeBarcoded, setIncludeBarcoded] = useState<boolean>(
    Boolean(initialTarget?.barcode?.trim())
  );
  const [search, setSearch] = useState('');
  const [layout, setLayout] = useState<StickerSheetLayout>('a4-24');
  const [showPrice, setShowPrice] = useState(true);
  const [showShopName, setShowShopName] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');

  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    if (initialTarget) {
      const stockSuggest =
        initialTarget.stockQty > 0 ? Math.min(24, Math.max(1, Math.round(initialTarget.stockQty))) : DEFAULT_QTY;
      initial[initialTarget.id] = stockSuggest;
      return initial;
    }
    products.forEach((p) => {
      if (!p.barcode?.trim()) {
        initial[p.id] = DEFAULT_QTY;
      }
    });
    return initial;
  });

  const [generatedCodes, setGeneratedCodes] = useState<Record<string, string>>(() => {
    const used = new Set<string>();
    products.forEach((p) => {
      const existing = p.barcode?.trim();
      if (existing) used.add(existing);
    });
    const map: Record<string, string> = {};
    products.forEach((p, idx) => {
      if (!p.barcode?.trim()) {
        const code = generateUniqueEan13(p.id || p.name, used, idx);
        used.add(code);
        map[p.id] = code;
      }
    });
    return map;
  });

  const missingBarcodeProducts = useMemo(
    () => products.filter((p) => !p.barcode?.trim()),
    [products]
  );

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const hasBarcode = Boolean(p.barcode?.trim());
      if (!includeBarcoded && hasBarcode && !(quantities[p.id] > 0)) return false;
      if (!q) return true;
      const effectiveCode = p.barcode?.trim() || generatedCodes[p.id] || '';
      return (
        p.name.toLowerCase().includes(q) ||
        (p.nameMr && p.nameMr.toLowerCase().includes(q)) ||
        effectiveCode.toLowerCase().includes(q)
      );
    });
  }, [products, includeBarcoded, quantities, search, generatedCodes]);

  const getEffectiveCode = (p: Product): string => {
    return p.barcode?.trim() || generatedCodes[p.id] || '';
  };

  const selectedItems = useMemo<StickerPrintItem[]>(() => {
    const list: StickerPrintItem[] = [];
    for (const p of products) {
      const qty = Math.max(0, Math.round(quantities[p.id] || 0));
      if (qty <= 0) continue;
      const barcode = p.barcode?.trim() || generatedCodes[p.id] || '';
      if (!barcode) continue;
      list.push({
        product: p,
        barcode,
        quantity: qty,
        displayName: getProductDisplayName(p, lang),
      });
    }
    return list;
  }, [products, quantities, generatedCodes, lang]);

  const totalStickers = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.quantity, 0),
    [selectedItems]
  );

  const unsavedNewBarcodeCount = useMemo(
    () =>
      selectedItems.filter((item) => !item.product.barcode?.trim() && Boolean(item.barcode)).length,
    [selectedItems]
  );

  const totalPages = useMemo(() => {
    if (totalStickers === 0) return 0;
    if (layout === 'thermal-50x25') return totalStickers;
    const perPage = layout === 'a4-40' ? 40 : 24;
    return Math.ceil(totalStickers / perPage);
  }, [totalStickers, layout]);

  const previewStickers = useMemo(() => {
    const previews: Array<{
      key: string;
      name: string;
      barcode: string;
      priceText: string;
      encoded: ReturnType<typeof encodeBarcode>;
    }> = [];
    for (const item of selectedItems) {
      const encoded = encodeBarcode(item.barcode);
      const priceText = `${formatINR(item.product.price)}/${item.product.unit}`;
      for (let i = 0; i < item.quantity; i += 1) {
        if (previews.length >= 12) return previews;
        previews.push({
          key: `${item.product.id}-${i}`,
          name: item.displayName,
          barcode: encoded.code,
          priceText,
          encoded,
        });
      }
    }
    return previews;
  }, [selectedItems]);

  const setItemQty = (productId: string, nextQty: number) => {
    const clamped = Math.max(0, Math.min(200, Math.round(nextQty) || 0));
    setQuantities((prev) => {
      if (clamped === 0) {
        const copy = {...prev};
        delete copy[productId];
        return copy;
      }
      return {...prev, [productId]: clamped};
    });
    setStatusMsg('');
  };

  const handleSelectMissing = () => {
    const next: Record<string, number> = {};
    missingBarcodeProducts.forEach((p) => {
      next[p.id] = quantities[p.id] > 0 ? quantities[p.id] : DEFAULT_QTY;
    });
    setQuantities(next);
    setStatusMsg('');
  };

  const handleClearAll = () => {
    setQuantities({});
    setStatusMsg('');
  };

  const handleMatchStock = () => {
    setQuantities((prev) => {
      const next: Record<string, number> = {};
      const targetList =
        Object.keys(prev).length > 0
          ? products.filter((p) => (prev[p.id] || 0) > 0)
          : missingBarcodeProducts;
      targetList.forEach((p) => {
        next[p.id] = p.stockQty > 0 ? Math.min(48, Math.max(1, Math.round(p.stockQty))) : 1;
      });
      return next;
    });
    setStatusMsg('');
  };

  const handleRegenerateCode = (product: Product) => {
    const used = new Set<string>();
    products.forEach((p) => {
      if (p.barcode?.trim()) used.add(p.barcode.trim());
    });
    Object.entries(generatedCodes).forEach(([id, code]) => {
      if (id !== product.id && code) used.add(code);
    });
    const fresh = generateUniqueEan13(
      `${product.id}-${Date.now()}`,
      used,
      Math.floor(Math.random() * 1000)
    );
    setGeneratedCodes((prev) => ({...prev, [product.id]: fresh}));
    setStatusMsg('');
  };

  const commitGeneratedBarcodes = (): number => {
    let saved = 0;
    const nowIso = new Date().toISOString();
    selectedItems.forEach((item) => {
      if (!item.product.barcode?.trim() && item.barcode) {
        onSaveProduct({
          ...item.product,
          barcode: item.barcode,
          updatedAt: nowIso,
        });
        saved += 1;
      }
    });
    return saved;
  };

  const handleSaveBarcodesOnly = () => {
    const count = commitGeneratedBarcodes();
    if (count > 0) {
      setStatusMsg(
        `Saved new scannable EAN-13 barcodes to ${count} item${count > 1 ? 's' : ''} in inventory.`
      );
    } else {
      setStatusMsg('All selected items already have saved barcodes.');
    }
  };

  const handleDownloadPdf = () => {
    if (totalStickers === 0) return;
    const saved = commitGeneratedBarcodes();
    const ok = downloadBarcodeStickerSheetPdf({
      items: selectedItems,
      shopName,
      layout,
      showPrice,
      showShopName,
    });
    if (ok) {
      setStatusMsg(
        saved > 0
          ? `Downloaded PDF sticker sheet (${totalStickers} labels) and saved ${saved} new barcode${saved > 1 ? 's' : ''}.`
          : `Downloaded PDF sticker sheet (${totalStickers} labels).`
      );
    }
  };

  const handlePrintSheet = () => {
    if (totalStickers === 0) return;
    const saved = commitGeneratedBarcodes();
    const ok = printBarcodeStickerSheet({
      items: selectedItems,
      shopName,
      layout,
      showPrice,
      showShopName,
    });
    if (ok) {
      setStatusMsg(
        saved > 0
          ? `Sent ${totalStickers} sticker${totalStickers > 1 ? 's' : ''} to print & saved ${saved} new barcode${saved > 1 ? 's' : ''} to inventory.`
          : `Sent ${totalStickers} sticker${totalStickers > 1 ? 's' : ''} to print.`
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/55 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-5xl bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.24)] max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[10px] border border-[#C9A24B]/55 bg-[#F4EEDF] flex items-center justify-center shrink-0">
              <Barcode className="w-5 h-5 text-[#0F3D2E]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0F3D2E] truncate">
                Barcode Sticker Sheet
              </h2>
              <p className="text-xs font-mono-num text-[#6B726F] truncate">
                {missingBarcodeProducts.length} item{missingBarcodeProducts.length === 1 ? '' : 's'} without barcode · Auto-generates scannable EAN-13
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close barcode sticker modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#0F3D2E]/12">
          {/* Left: Product Picker & Label Quantities */}
          <div className="lg:col-span-7 p-4 sm:p-5 space-y-3.5 flex flex-col min-h-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[190px]">
                <Search className="w-4 h-4 text-[#6B726F] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter items or barcode..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-white"
                />
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={includeBarcoded}
                onClick={() => setIncludeBarcoded((prev) => !prev)}
                className={`min-h-[40px] px-3 rounded-[10px] border text-xs font-mono-num font-semibold whitespace-nowrap transition ${
                  includeBarcoded
                    ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                    : 'bg-white border-[#0F3D2E]/15 text-[#0F3D2E] hover:bg-[#FAF6EE]'
                }`}
              >
                {includeBarcoded ? 'Showing All Items' : 'Missing Barcodes Only'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSelectMissing}
                disabled={missingBarcodeProducts.length === 0}
                className="min-h-[36px] px-3 rounded-[8px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold hover:bg-[#eae0c9] disabled:opacity-45 transition whitespace-nowrap"
              >
                Select Missing ({missingBarcodeProducts.length})
              </button>
              <button
                type="button"
                onClick={handleMatchStock}
                className="min-h-[36px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold hover:bg-[#FAF6EE] transition whitespace-nowrap"
              >
                Match Stock Qty
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="min-h-[36px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-[#6B726F] text-xs font-mono-num font-semibold hover:text-[#D9694A] hover:border-[#D9694A]/35 transition whitespace-nowrap"
              >
                Clear Selection
              </button>
            </div>

            <div className="divide-y divide-[#0F3D2E]/10 rounded-[14px] border border-[#0F3D2E]/12 bg-white overflow-y-auto max-h-[340px] lg:max-h-[400px]">
              {visibleProducts.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-sm font-medium text-[#6B726F]">
                    {!includeBarcoded && missingBarcodeProducts.length === 0
                      ? 'Every item in this category already has a barcode!'
                      : 'No matching items found.'}
                  </p>
                  {!includeBarcoded && missingBarcodeProducts.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setIncludeBarcoded(true)}
                      className="min-h-[36px] px-3.5 rounded-[8px] border border-[#C9A24B] bg-[#F4EEDF] text-xs font-mono-num font-semibold text-[#0F3D2E]"
                    >
                      Include Items With Existing Barcodes
                    </button>
                  )}
                </div>
              ) : (
                visibleProducts.map((p) => {
                  const qty = quantities[p.id] || 0;
                  const hasSavedBarcode = Boolean(p.barcode?.trim());
                  const code = getEffectiveCode(p);
                  return (
                    <div
                      key={p.id}
                      className={`px-3.5 py-3 flex items-center justify-between gap-3 transition ${
                        qty > 0 ? 'bg-[#FAF6EE]/70' : 'bg-white'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-semibold text-[#1E1E1E] truncate">
                            {getProductDisplayName(p, lang)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num font-semibold shrink-0 ${
                              hasSavedBarcode
                                ? 'bg-[#E8EFEA] text-[#0F3D2E]'
                                : 'bg-[#F4EEDF] text-[#8E6B1F] border border-[#C9A24B]/40'
                            }`}
                          >
                            {hasSavedBarcode ? 'Saved' : 'New EAN-13'}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-mono-num text-[#6B726F]">
                          <span className="font-semibold text-[#0F3D2E]">
                            {formatINR(p.price)}/{p.unit}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Stock {p.stockQty}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#1E1E1E] font-medium">#{code}</span>
                          {!hasSavedBarcode && (
                            <button
                              type="button"
                              onClick={() => handleRegenerateCode(p)}
                              title="Generate another barcode number"
                              aria-label="Regenerate barcode number"
                              className="inline-flex items-center gap-1 text-[11px] text-[#0F3D2E] hover:underline"
                            >
                              <RefreshCw className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setItemQty(p.id, qty - 1)}
                          aria-label="Decrease sticker quantity"
                          className="min-h-[36px] min-w-[36px] rounded-[8px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] flex items-center justify-center hover:bg-[#FAF6EE] transition"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min="0"
                          max="200"
                          value={qty}
                          onChange={(e) => setItemQty(p.id, Number(e.target.value))}
                          aria-label={`Sticker quantity for ${p.name}`}
                          className="w-14 min-h-[36px] px-1.5 text-center rounded-[8px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm font-semibold text-[#0F3D2E] tabular-nums focus:outline-none focus:border-[#0F3D2E]"
                        />
                        <button
                          type="button"
                          onClick={() => setItemQty(p.id, qty + 1)}
                          aria-label="Increase sticker quantity"
                          className="min-h-[36px] min-w-[36px] rounded-[8px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] flex items-center justify-center hover:bg-[#FAF6EE] transition"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Sheet Layout Controls + Live Preview */}
          <div className="lg:col-span-5 p-4 sm:p-5 bg-[#FAF6EE]/55 space-y-4">
            <div className="space-y-2">
              <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F]">
                Sheet / Label Format
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  {id: 'a4-24' as const, title: 'A4 · 24/sheet', sub: '3×8 labels'},
                  {id: 'a4-40' as const, title: 'A4 · 40/sheet', sub: '4×10 compact'},
                  {id: 'thermal-50x25' as const, title: 'Thermal', sub: '50×25 mm'},
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLayout(opt.id)}
                    className={`min-h-[52px] px-2.5 py-2 rounded-[10px] border text-left transition ${
                      layout === opt.id
                        ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white shadow-sm'
                        : 'bg-white border-[#0F3D2E]/15 text-[#0F3D2E] hover:bg-[#F4EEDF]'
                    }`}
                  >
                    <div className="text-xs font-mono-num font-semibold whitespace-nowrap">
                      {opt.title}
                    </div>
                    <div
                      className={`text-[10px] font-mono-num ${
                        layout === opt.id ? 'text-[#F4EEDF]' : 'text-[#6B726F]'
                      }`}
                    >
                      {opt.sub}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={showShopName}
                onClick={() => setShowShopName((v) => !v)}
                className={`min-h-[38px] px-3 rounded-[8px] border text-xs font-mono-num font-semibold transition ${
                  showShopName
                    ? 'bg-[#E8EFEA] border-[#0F3D2E]/35 text-[#0F3D2E]'
                    : 'bg-white border-[#0F3D2E]/15 text-[#6B726F]'
                }`}
              >
                {showShopName ? '✓ Shop Name' : 'Shop Name Off'}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={showPrice}
                onClick={() => setShowPrice((v) => !v)}
                className={`min-h-[38px] px-3 rounded-[8px] border text-xs font-mono-num font-semibold transition ${
                  showPrice
                    ? 'bg-[#E8EFEA] border-[#0F3D2E]/35 text-[#0F3D2E]'
                    : 'bg-white border-[#0F3D2E]/15 text-[#6B726F]'
                }`}
              >
                {showPrice ? '✓ Price Tag (₹)' : 'Price Tag Off'}
              </button>
            </div>

            {/* Live Preview */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F]">
                <span>Live Sticker Preview</span>
                <span className="text-[#0F3D2E] tabular-nums">
                  {totalStickers} label{totalStickers === 1 ? '' : 's'} · {totalPages}{' '}
                  {layout === 'thermal-50x25' ? 'label' : 'page'}
                  {totalPages === 1 ? '' : 's'}
                </span>
              </div>

              {previewStickers.length === 0 ? (
                <div className="p-6 rounded-[14px] border border-dashed border-[#0F3D2E]/25 bg-white text-center text-xs font-medium text-[#6B726F]">
                  Select at least 1 sticker quantity on the left to preview and print your barcode sheet.
                </div>
              ) : (
                <div className="p-3 rounded-[14px] border border-[#0F3D2E]/15 bg-white max-h-[280px] overflow-y-auto">
                  <div
                    className={`grid gap-2 ${
                      layout === 'thermal-50x25'
                        ? 'grid-cols-1 sm:grid-cols-2'
                        : layout === 'a4-40'
                        ? 'grid-cols-2 sm:grid-cols-3'
                        : 'grid-cols-2'
                    }`}
                  >
                    {previewStickers.map((s) => (
                      <div
                        key={s.key}
                        className="p-2 rounded-[8px] border border-dashed border-[#0F3D2E]/25 bg-white flex flex-col justify-between gap-1"
                      >
                        {showShopName && (
                          <div className="text-[9px] font-mono-num font-bold uppercase tracking-[0.04em] text-[#0F3D2E] text-center truncate">
                            {shopName.trim() || 'SmartShop'}
                          </div>
                        )}
                        <div className="text-[11px] font-semibold text-[#111413] text-center truncate leading-tight">
                          {s.name}
                        </div>
                        <svg
                          viewBox={`0 0 ${s.encoded.totalModules + 12} 36`}
                          className="w-full h-9 block"
                          preserveAspectRatio="none"
                          shapeRendering="crispEdges"
                          aria-label={`Barcode ${s.barcode}`}
                        >
                          {s.encoded.runs.map((run, idx) => (
                            <rect
                              key={`${run.x}-${idx}`}
                              x={run.x + 6}
                              y={1}
                              width={run.w}
                              height={run.guard ? 34 : 30}
                              fill="#111413"
                            />
                          ))}
                        </svg>
                        <div className="flex items-baseline justify-between gap-1 font-mono-num text-[10px]">
                          <span className="font-semibold text-[#111413] truncate">{s.barcode}</span>
                          {showPrice && (
                            <span className="font-bold text-[#0F3D2E] whitespace-nowrap">
                              {s.priceText}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  {totalStickers > previewStickers.length && (
                    <div className="mt-2.5 text-center text-[11px] font-mono-num text-[#6B726F]">
                      +{totalStickers - previewStickers.length} more stickers included in print / PDF
                    </div>
                  )}
                </div>
              )}
            </div>

            {statusMsg && (
              <div className="flex items-start gap-2 rounded-[10px] border border-[#0F3D2E]/25 bg-[#E8EFEA] px-3 py-2.5 text-xs font-medium text-[#0F3D2E]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusMsg}</span>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#0F3D2E]/12 bg-[#FAF6EE] flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-xs font-mono-num text-[#6B726F]">
            {unsavedNewBarcodeCount > 0 ? (
              <span>
                Printing or downloading saves{' '}
                <strong className="text-[#0F3D2E]">{unsavedNewBarcodeCount}</strong> new barcode
                {unsavedNewBarcodeCount === 1 ? '' : 's'} into stock.
              </span>
            ) : (
              <span>Ready to print or export PDF sticker sheet.</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {unsavedNewBarcodeCount > 0 && (
              <button
                type="button"
                onClick={handleSaveBarcodesOnly}
                className="min-h-[44px] px-4 rounded-[10px] border border-[#0F3D2E]/20 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-1.5 hover:bg-[#F4EEDF] transition whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>Save Barcodes ({unsavedNewBarcodeCount})</span>
              </button>
            )}

            <button
              type="button"
              disabled={totalStickers === 0}
              onClick={handleDownloadPdf}
              className="min-h-[44px] px-4 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-1.5 hover:bg-[#eae0c9] disabled:opacity-45 transition whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Download PDF Sheet</span>
            </button>

            <button
              type="button"
              disabled={totalStickers === 0}
              onClick={handlePrintSheet}
              className="min-h-[44px] px-5 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] inline-flex items-center gap-2 disabled:opacity-45 transition whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-[#C9A24B]" />
              <span>Print Sticker Sheet</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
