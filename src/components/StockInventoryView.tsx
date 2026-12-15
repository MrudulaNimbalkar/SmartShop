import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  FileText,
  Loader2,
  Package,
  PackagePlus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
  Edit3,
  ImagePlus,
} from 'lucide-react';
import {t} from '../i18n/translations';
import {
  Language,
  Product,
  ProductUnit,
  ShopCategory,
  StockInLog,
  StockInLogItem,
} from '../types';
import {
  AiPriceSuggestion,
  requestAiInvoiceScan,
  requestAiSellingPrice,
} from '../utils/aiPricing';
import {formatINR, getExpiryStatus, getLocalDateKey, getStockStatus} from '../utils/billing';
import {encodeBarcode} from '../utils/barcodeStickers';
import {BarcodeScannerModal} from './BarcodeScannerModal';
import {BarcodeStickerModal} from './BarcodeStickerModal';
import {VoiceMicButton} from './VoiceMicButton';

interface StockInventoryViewProps {
  lang: Language;
  category: ShopCategory;
  shopName?: string;
  products: Product[];
  stockLogs?: StockInLog[];
  onSaveProduct: (product: Product) => void;
  onDeleteProduct: (productId: string) => void;
  onLogStockIn: (log: StockInLog, newProducts?: Product[]) => void;
}

export const StockInventoryView: React.FC<StockInventoryViewProps> = ({
  lang,
  category,
  shopName = 'SmartShop',
  products,
  stockLogs = [],
  onSaveProduct,
  onDeleteProduct,
  onLogStockIn,
}) => {
  const [filter, setFilter] = useState<'all' | 'alerts' | 'loose'>('all');
  const [onlyLowOrOut, setOnlyLowOrOut] = useState(false);
  const [search, setSearch] = useState('');
  const [showStickerModal, setShowStickerModal] = useState(false);
  const [stickerInitialProductId, setStickerInitialProductId] = useState<string | null>(null);
  const [stockSuccessNotice, setStockSuccessNotice] = useState('');
  const [stockLogsRange, setStockLogsRange] = useState<'today' | 'all'>('today');
  const [scannerTarget, setScannerTarget] = useState<'product-form' | 'stock-in' | null>(null);

  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);
  const [formName, setFormName] = useState('');
  const [formNameMr, setFormNameMr] = useState('');
  const [formImageUrl, setFormImageUrl] = useState('');
  const [formBarcode, setFormBarcode] = useState('');
  const [formIsLoose, setFormIsLoose] = useState(false);
  const [formUnit, setFormUnit] = useState<ProductUnit>('pack');
  const [formPrice, setFormPrice] = useState('');
  const [formCostPrice, setFormCostPrice] = useState('');
  const [formStock, setFormStock] = useState('');
  const [formMinAlert, setFormMinAlert] = useState('5');
  const [formExpiry, setFormExpiry] = useState('');
  const [prodAiLoading, setProdAiLoading] = useState(false);
  const [prodAiError, setProdAiError] = useState('');
  const [prodAiResult, setProdAiResult] = useState<AiPriceSuggestion | null>(null);
  const prodPhotoRef = useRef<HTMLInputElement | null>(null);

  const [showStockInModal, setShowStockInModal] = useState(false);
  const [stockPhoto, setStockPhoto] = useState<string>('');
  const [supplierNote, setSupplierNote] = useState('');
  const [selectedProdId, setSelectedProdId] = useState<string>(products[0]?.id || '');
  const [addedQty, setAddedQty] = useState('10');
  const [stockCostPrice, setStockCostPrice] = useState('');
  const [stockSellingPrice, setStockSellingPrice] = useState('');
  const [stockAiLoading, setStockAiLoading] = useState(false);
  const [stockAiError, setStockAiError] = useState('');
  const [stockFormError, setStockFormError] = useState('');
  const [stockAiResult, setStockAiResult] = useState<AiPriceSuggestion | null>(null);
  const [invoiceScanLoading, setInvoiceScanLoading] = useState(false);
  const [invoiceScanMsg, setInvoiceScanMsg] = useState('');
  const [scannedDraftProducts, setScannedDraftProducts] = useState<Record<string, Product>>({});
  const [pendingEntries, setPendingEntries] = useState<StockInLogItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (products.length === 0) {
      setSelectedProdId('');
    } else if (!products.some((p) => p.id === selectedProdId)) {
      setSelectedProdId(products[0].id);
    }
  }, [products, selectedProdId]);

  useEffect(() => {
    const prod = products.find((p) => p.id === selectedProdId);
    if (prod) {
      setStockCostPrice(prod.costPrice !== undefined ? String(prod.costPrice) : '');
      setStockSellingPrice(String(prod.price));
      setStockAiResult(null);
      setStockAiError('');
    }
  }, [selectedProdId, products]);

  const alertProducts = useMemo(() => {
    return products.filter((p) => {
      const exp = getExpiryStatus(p.expiryDate);
      const st = getStockStatus(p);
      return exp.state === 'expired' || exp.state === 'soon' || st === 'out' || st === 'low';
    });
  }, [products]);

  const lowOrOutCount = useMemo(
    () => products.filter((p) => getStockStatus(p) !== 'ok').length,
    [products]
  );

  const missingBarcodeCount = useMemo(
    () => products.filter((p) => !p.barcode?.trim()).length,
    [products]
  );

  const todayKey = getLocalDateKey();
  const todayStockStats = useMemo(() => {
    const todaysLogs = stockLogs.filter((l) => getLocalDateKey(l.createdAt) === todayKey);
    const totalUnits = todaysLogs.reduce(
      (sum, l) => sum + l.items.reduce((acc, i) => acc + (Number(i.addedQty) || 0), 0),
      0
    );
    const totalItems = todaysLogs.reduce((sum, l) => sum + l.items.length, 0);
    return {
      todaysLogs,
      totalUnits: Number(totalUnits.toFixed(2)),
      totalItems,
      deliveryCount: todaysLogs.length,
    };
  }, [stockLogs, todayKey]);

  const visibleStockLogs = useMemo(
    () => (stockLogsRange === 'today' ? todayStockStats.todaysLogs : stockLogs.slice(0, 20)),
    [stockLogsRange, todayStockStats.todaysLogs, stockLogs]
  );

  const formEncodedBarcode = useMemo(() => {
    const trimmed = formBarcode.trim();
    return trimmed ? encodeBarcode(trimmed) : null;
  }, [formBarcode]);

  const displayedProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      const st = getStockStatus(p);
      if (onlyLowOrOut && st === 'ok') return false;
      if (filter === 'loose' && !p.isLoose) return false;
      if (filter === 'alerts') {
        const exp = getExpiryStatus(p.expiryDate);
        if (exp.state !== 'expired' && exp.state !== 'soon' && st === 'ok') return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.nameMr && p.nameMr.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.includes(q))
      );
    });
    if (onlyLowOrOut) {
      return [...list].sort((a, b) => {
        const sa = getStockStatus(a) === 'out' ? 0 : 1;
        const sb = getStockStatus(b) === 'out' ? 0 : 1;
        return sa - sb;
      });
    }
    return list;
  }, [products, filter, onlyLowOrOut, search]);

  const openAddProduct = () => {
    setEditingProduct(null);
    setFormName('');
    setFormNameMr('');
    setFormImageUrl('');
    setFormBarcode('');
    setFormIsLoose(false);
    setFormUnit('pack');
    setFormPrice('');
    setFormCostPrice('');
    setFormStock('20');
    setFormMinAlert('5');
    setFormExpiry('');
    setProdAiResult(null);
    setProdAiError('');
    setShowProductModal(true);
  };

  const openEditProduct = (p: Product) => {
    setEditingProduct(p);
    setFormName(p.name);
    setFormNameMr(p.nameMr || '');
    setFormImageUrl(p.imageUrl || '');
    setFormBarcode(p.barcode || '');
    setFormIsLoose(p.isLoose);
    setFormUnit(p.unit);
    setFormPrice(String(p.price));
    setFormCostPrice(p.costPrice !== undefined ? String(p.costPrice) : '');
    setFormStock(String(p.stockQty));
    setFormMinAlert(String(p.minStockAlert));
    setFormExpiry(p.expiryDate || '');
    setProdAiResult(null);
    setProdAiError('');
    setShowProductModal(true);
  };

  const handleProductPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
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
          setFormImageUrl(canvas.toDataURL('image/jpeg', 0.65));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveProductSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formPrice) return;
    const parsedCost = Number(formCostPrice);
    const prod: Product = {
      id: editingProduct ? editingProduct.id : `prod-${Date.now()}`,
      barcode: formBarcode.trim() || undefined,
      name: formName.trim(),
      nameMr: formNameMr.trim() || undefined,
      imageUrl: formImageUrl || undefined,
      category,
      isLoose: formIsLoose,
      unit: formUnit,
      price: Math.max(0, Number(formPrice)),
      ...(formCostPrice.trim() !== '' && !isNaN(parsedCost) && parsedCost >= 0
        ? {costPrice: parsedCost}
        : {}),
      stockQty: Math.max(0, Number(formStock) || 0),
      minStockAlert: Math.max(0, Number(formMinAlert) || 5),
      expiryDate: formExpiry || undefined,
      updatedAt: new Date().toISOString(),
    };
    onSaveProduct(prod);
    setShowProductModal(false);
  };

  const handlePhotoCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxWidth = 640;
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setStockPhoto(canvas.toDataURL('image/jpeg', 0.6));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAskAiForProduct = async () => {
    setProdAiError('');
    const parsedCost = Number(formCostPrice) || 0;
    if (parsedCost <= 0 && !formImageUrl && !formName.trim()) {
      setProdAiError('Enter Buy Cost (₹) or snap a product photo first.');
      return;
    }
    setProdAiLoading(true);
    try {
      const suggestion = await requestAiSellingPrice({
        productName: formName.trim(),
        shopCategory: category,
        unit: formUnit,
        costPrice: parsedCost,
        imageDataUrl: formImageUrl.startsWith('data:image/') ? formImageUrl : undefined,
        lang,
      });
      setProdAiResult(suggestion);
      if (!formName.trim() && suggestion.detectedProductName) {
        setFormName(suggestion.detectedProductName);
      }
      if (!formCostPrice && suggestion.buyCostPrice > 0) {
        setFormCostPrice(String(suggestion.buyCostPrice));
      }
      if (!formPrice && suggestion.suggestedSellingPrice > 0) {
        setFormPrice(String(suggestion.suggestedSellingPrice));
      }
    } catch (err) {
      setProdAiError(err instanceof Error ? err.message : 'Unable to analyze product.');
    } finally {
      setProdAiLoading(false);
    }
  };

  const handleAskAiForStockIn = async () => {
    setStockAiError('');
    const prod = products.find((p) => p.id === selectedProdId);
    const parsedCost = Number(stockCostPrice) || 0;
    if (parsedCost <= 0 && !stockPhoto && !prod) {
      setStockAiError('Snap a photo or enter Buy Cost (₹) first.');
      return;
    }
    setStockAiLoading(true);
    try {
      const suggestion = await requestAiSellingPrice({
        productName: prod ? (lang === 'mr' && prod.nameMr ? prod.nameMr : prod.name) : '',
        shopCategory: category,
        unit: prod?.unit || 'pcs',
        costPrice: parsedCost,
        imageDataUrl: stockPhoto.startsWith('data:image/') ? stockPhoto : undefined,
        lang,
      });
      setStockAiResult(suggestion);
      if (!stockCostPrice && suggestion.buyCostPrice > 0) {
        setStockCostPrice(String(suggestion.buyCostPrice));
      }
      if (suggestion.suggestedSellingPrice > 0) {
        setStockSellingPrice(String(suggestion.suggestedSellingPrice));
      }
    } catch (err) {
      setStockAiError(err instanceof Error ? err.message : 'Unable to fetch AI pricing.');
    } finally {
      setStockAiLoading(false);
    }
  };

  const buildStockEntryFromSelection = (): StockInLogItem | null => {
    const prod = products.find((p) => p.id === selectedProdId);
    const qty = Number(addedQty);
    if (!prod || isNaN(qty) || qty <= 0) return null;
    const parsedCost = Number(stockCostPrice);
    const parsedSell = Number(stockSellingPrice);
    return {
      productId: prod.id,
      productName: lang === 'mr' && prod.nameMr ? prod.nameMr : prod.name,
      addedQty: qty,
      unit: prod.unit,
      ...(stockCostPrice.trim() !== '' && !isNaN(parsedCost) && parsedCost >= 0
        ? {costPrice: parsedCost}
        : {}),
      ...(stockSellingPrice.trim() !== '' && !isNaN(parsedSell) && parsedSell > 0
        ? {sellingPrice: parsedSell}
        : {}),
    };
  };

  const handleAddPendingEntry = () => {
    const entry = buildStockEntryFromSelection();
    if (!entry) {
      setStockFormError('Select a product and enter quantity > 0.');
      return;
    }
    setStockFormError('');

    setPendingEntries((prev) => {
      const existingIdx = prev.findIndex((x) => x.productId === entry.productId);
      if (existingIdx > -1) {
        const copy = [...prev];
        copy[existingIdx] = {
          ...copy[existingIdx],
          addedQty: Number((copy[existingIdx].addedQty + entry.addedQty).toFixed(3)),
          costPrice: entry.costPrice ?? copy[existingIdx].costPrice,
          sellingPrice: entry.sellingPrice ?? copy[existingIdx].sellingPrice,
        };
        return copy;
      }
      return [...prev, entry];
    });
    setAddedQty('');
  };

  const handleScanWholesaleBill = async () => {
    if (!stockPhoto) {
      setStockAiError('Take or upload a wholesale bill / challan photo first.');
      return;
    }
    setStockAiError('');
    setInvoiceScanMsg('');
    setInvoiceScanLoading(true);
    try {
      const result = await requestAiInvoiceScan({
        imageDataUrl: stockPhoto,
        shopCategory: category,
        existingProducts: products,
        lang,
      });

      if (result.supplierNote && !supplierNote.trim()) {
        setSupplierNote(result.supplierNote);
      }

      if (result.items.length === 0) {
        setInvoiceScanMsg('No clear line items detected. Try a closer, well-lit bill photo.');
        return;
      }

      const nowIso = new Date().toISOString();
      const baseStamp = Date.now();
      const newDrafts: Record<string, Product> = {};
      const extractedEntries: StockInLogItem[] = [];

      result.items.forEach((item, idx) => {
        const matched = item.matchedProductId
          ? products.find((p) => p.id === item.matchedProductId)
          : undefined;
        const unit = matched ? matched.unit : item.unit;
        const qty = Math.max(0.1, Number(item.quantity) || 1);
        const buyCost = Math.max(0, Number(item.buyCostPrice) || 0);
        const sellPrice = Math.max(
          1,
          Number(item.suggestedSellingPrice) ||
            (matched ? matched.price : Math.ceil(buyCost * 1.18))
        );

        if (matched) {
          extractedEntries.push({
            productId: matched.id,
            productName: lang === 'mr' && matched.nameMr ? matched.nameMr : matched.name,
            addedQty: qty,
            unit,
            ...(buyCost > 0 ? {costPrice: buyCost} : {}),
            ...(sellPrice > 0 ? {sellingPrice: sellPrice} : {}),
          });
        } else {
          const draftId = `prod-${baseStamp}-${idx}`;
          newDrafts[draftId] = {
            id: draftId,
            name: item.name || `Item ${idx + 1}`,
            category,
            isLoose: Boolean(item.isLoose || unit === 'kg' || unit === 'litre' || unit === 'meter'),
            unit,
            price: sellPrice,
            ...(buyCost > 0 ? {costPrice: buyCost} : {}),
            stockQty: qty,
            minStockAlert: unit === 'kg' || unit === 'litre' ? 2 : 5,
            updatedAt: nowIso,
          };
          extractedEntries.push({
            productId: draftId,
            productName: `${item.name} (New)`,
            addedQty: qty,
            unit,
            ...(buyCost > 0 ? {costPrice: buyCost} : {}),
            ...(sellPrice > 0 ? {sellingPrice: sellPrice} : {}),
          });
        }
      });

      setScannedDraftProducts((prev) => ({...prev, ...newDrafts}));
      setPendingEntries((prev) => {
        const merged = [...prev];
        for (const next of extractedEntries) {
          const existingIdx = merged.findIndex((x) => x.productId === next.productId);
          if (existingIdx > -1) {
            merged[existingIdx] = {
              ...merged[existingIdx],
              addedQty: Number((merged[existingIdx].addedQty + next.addedQty).toFixed(2)),
              costPrice: next.costPrice ?? merged[existingIdx].costPrice,
              sellingPrice: next.sellingPrice ?? merged[existingIdx].sellingPrice,
            };
          } else {
            merged.push(next);
          }
        }
        return merged;
      });
      setAddedQty('');
      setStockFormError('');
      setInvoiceScanMsg(
        `Scanned ${extractedEntries.length} item(s) from bill! Verify quantities & prices below before saving.`
      );
    } catch (err) {
      setStockAiError(err instanceof Error ? err.message : 'Unable to scan wholesale bill.');
    } finally {
      setInvoiceScanLoading(false);
    }
  };

  const handleUpdatePendingEntry = (
    productId: string,
    patch: Partial<Pick<StockInLogItem, 'addedQty' | 'costPrice' | 'sellingPrice'>>
  ) => {
    setPendingEntries((prev) =>
      prev.map((entry) => (entry.productId === productId ? {...entry, ...patch} : entry))
    );
  };

  const handleRemovePendingEntry = (productId: string) => {
    setPendingEntries((prev) => prev.filter((entry) => entry.productId !== productId));
  };

  const handleConfirmStockIn = () => {
    const merged = [...pendingEntries.filter((x) => x.addedQty > 0)];
    const activeSelection = buildStockEntryFromSelection();
    if (activeSelection) {
      const idx = merged.findIndex((x) => x.productId === activeSelection.productId);
      if (idx > -1) {
        merged[idx] = {
          ...merged[idx],
          addedQty: Number((merged[idx].addedQty + activeSelection.addedQty).toFixed(3)),
          costPrice: activeSelection.costPrice ?? merged[idx].costPrice,
          sellingPrice: activeSelection.sellingPrice ?? merged[idx].sellingPrice,
        };
      } else {
        merged.push(activeSelection);
      }
    }

    if (merged.length === 0) {
      setStockFormError('Select a product and enter incoming stock quantity (> 0).');
      return;
    }

    setStockFormError('');
    const newProductsToCreate: Product[] = [];
    for (const entry of merged) {
      const draft = scannedDraftProducts[entry.productId];
      if (draft) {
        newProductsToCreate.push({
          ...draft,
          stockQty: entry.addedQty,
          price: entry.sellingPrice ?? draft.price,
          ...(entry.costPrice !== undefined ? {costPrice: entry.costPrice} : {}),
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const totalAddedUnits = Number(
      merged.reduce((s, item) => s + (Number(item.addedQty) || 0), 0).toFixed(2)
    );

    const log: StockInLog = {
      id: `stk-${Date.now()}`,
      createdAt: new Date().toISOString(),
      supplierNote: supplierNote.trim() || 'Stock delivery',
      photoDataUrl: stockPhoto || undefined,
      items: merged,
    };
    onLogStockIn(log, newProductsToCreate);
    setShowStockInModal(false);
    setStockPhoto('');
    setSupplierNote('');
    setPendingEntries([]);
    setScannedDraftProducts({});
    setInvoiceScanMsg('');
    setStockAiResult(null);
    setStockAiError('');
    setStockFormError('');
    setAddedQty('10');
    setStockLogsRange('today');
    setStockSuccessNotice(
      `Today's stock updated: +${totalAddedUnits} units across ${merged.length} item${merged.length > 1 ? 's' : ''}.`
    );
    setTimeout(() => setStockSuccessNotice(''), 5500);
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      {stockSuccessNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-4 py-3 rounded-[12px] bg-[#E8EFEA] border border-[#0F3D2E]/25 text-xs sm:text-sm font-semibold text-[#0F3D2E]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
            <span className="truncate">{stockSuccessNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setStockSuccessNotice('')}
            aria-label="Dismiss stock notice"
            className="p-1 text-[#0F3D2E]/70 hover:text-[#0F3D2E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => {
              setSelectedProdId(products[0]?.id || '');
              setAddedQty('10');
              setPendingEntries([]);
              setScannedDraftProducts({});
              setInvoiceScanMsg('');
              setStockAiError('');
              setStockFormError('');
              setShowStockInModal(true);
            }}
            className="min-h-[48px] px-5 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] inline-flex items-center gap-2 transition whitespace-nowrap"
          >
            <Camera className="w-4 h-4 text-[#C9A24B]" />
            <span>{t(lang, 'stockInCameraBtn')}</span>
          </button>

          <button
            type="button"
            onClick={openAddProduct}
            className="min-h-[48px] px-4 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-2 hover:bg-[#eae0c9] transition whitespace-nowrap"
          >
            <PackagePlus className="w-4 h-4 text-[#0F3D2E]" />
            <span>{t(lang, 'addNewProductBtn')}</span>
          </button>

          <button
            type="button"
            disabled={products.length === 0}
            onClick={() => {
              setStickerInitialProductId(null);
              setShowStickerModal(true);
            }}
            className="min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/20 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-2 hover:bg-[#E8EFEA] hover:border-[#0F3D2E]/40 disabled:opacity-45 transition whitespace-nowrap"
          >
            <Barcode className="w-4 h-4 text-[#0F3D2E]" />
            <span>
              Barcode Stickers{missingBarcodeCount > 0 ? ` (${missingBarcodeCount})` : ''}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-80">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6B726F] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'searchPlaceholder')}
              className="w-full min-h-[46px] pl-10 pr-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>
          <VoiceMicButton lang={lang} onTranscript={(txt) => setSearch(txt)} />
        </div>
      </div>

      {/* Today's Incoming Stock Summary & Arrivals */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PackagePlus className="w-4 h-4 text-[#0F3D2E]" />
            <h2 className="font-display font-bold text-xl text-[#0F3D2E]">
              {t(lang, 'todayStockInTitle')}
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[#0F3D2E] text-[#C9A24B] text-xs font-mono-num font-bold tabular-nums">
              +{todayStockStats.totalUnits} ({todayStockStats.totalItems} {t(lang, 'itemsCount')})
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-white rounded-[10px] border border-[#0F3D2E]/15">
              {[
                {id: 'today' as const, label: `Today (${todayStockStats.deliveryCount})`},
                {id: 'all' as const, label: `All (${stockLogs.length})`},
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStockLogsRange(tab.id)}
                  className={`min-h-[34px] px-3 rounded-[8px] text-[11px] font-mono-num font-semibold uppercase transition whitespace-nowrap ${
                    stockLogsRange === tab.id
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-[#6B726F] hover:text-[#0F3D2E]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedProdId(products[0]?.id || '');
                setAddedQty('10');
                setPendingEntries([]);
                setScannedDraftProducts({});
                setInvoiceScanMsg('');
                setStockAiError('');
                setStockFormError('');
                setShowStockInModal(true);
              }}
              className="min-h-[38px] px-3.5 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#eae0c9] transition whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Stock</span>
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {visibleStockLogs.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-dashed border-[#0F3D2E]/20 bg-[#FAF6EE]/60 px-4 py-3.5 text-sm text-[#6B726F]">
              <span>
                {stockLogsRange === 'today'
                  ? t(lang, 'noStockInToday')
                  : 'No incoming stock records yet.'}
              </span>
              <span className="text-xs font-mono-num font-semibold text-[#0F3D2E]">
                {t(lang, 'todayStockUnitsLabel')}: +{todayStockStats.totalUnits}
              </span>
            </div>
          ) : (
            <div className="divide-y divide-[#0F3D2E]/10 rounded-[14px] border border-[#0F3D2E]/12 overflow-hidden">
              {visibleStockLogs.map((log) => {
                const logUnits = Number(
                  log.items.reduce((s, item) => s + (Number(item.addedQty) || 0), 0).toFixed(2)
                );
                return (
                  <div
                    key={log.id}
                    className="px-4 py-3 flex items-start justify-between gap-3 bg-white hover:bg-[#FAF6EE]/50 transition"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      {log.photoDataUrl ? (
                        <img
                          src={log.photoDataUrl}
                          alt={log.supplierNote}
                          className="w-11 h-11 rounded-[8px] object-cover border border-[#0F3D2E]/15 shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-[8px] border border-[#C9A24B]/40 bg-[#F4EEDF] flex items-center justify-center text-[#0F3D2E] shrink-0">
                          <PackagePlus className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#1E1E1E] truncate">
                            {log.supplierNote || 'Stock delivery'}
                          </span>
                          <span className="text-[11px] font-mono-num text-[#6B726F]">
                            {new Date(log.createdAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <div className="text-xs font-mono-num text-[#0F3D2E] font-medium flex flex-wrap gap-x-2 gap-y-0.5">
                          {log.items.map((item, idx) => (
                            <span key={`${log.id}-${item.productId}-${idx}`}>
                              {item.productName}:{' '}
                              <strong className="text-[#D9694A]">
                                +{item.addedQty} {item.unit}
                              </strong>
                              {item.sellingPrice !== undefined
                                ? ` (₹${Number(item.sellingPrice).toFixed(0)})`
                                : ''}
                              {idx < log.items.length - 1 ? ' ·' : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <span className="px-2.5 py-1 rounded-full bg-[#E8EFEA] text-[#0F3D2E] font-mono-num text-xs font-bold tabular-nums shrink-0">
                      +{logUnits}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Expiry & Low-Stock Reminders */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-[#0F3D2E]/10 pb-2.5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#D9694A]" />
            <h2 className="font-display font-bold text-xl text-[#0F3D2E]">
              {t(lang, 'alertsTitle')}
            </h2>
          </div>
          <span className="px-2.5 py-0.5 rounded-full border border-[#0F3D2E]/15 bg-[#FAF6EE] text-xs font-mono-num font-semibold text-[#0F3D2E]">
            {alertProducts.length} {t(lang, 'itemsCount')}
          </span>
        </div>

        {alertProducts.length === 0 ? (
          <div className="flex items-center gap-2 text-sm font-medium text-[#0F3D2E] bg-[#E8EFEA] border border-[#0F3D2E]/20 rounded-[12px] px-4 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{t(lang, 'allHealthy')}</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {alertProducts.map((p) => {
              const exp = getExpiryStatus(p.expiryDate);
              const st = getStockStatus(p);
              const messages: string[] = [];
              if (exp.state === 'expired') messages.push(t(lang, 'expiredLabel'));
              else if (exp.state === 'soon')
                messages.push(`${t(lang, 'expiringSoonLabel')} (${exp.daysLeft}d)`);
              if (st === 'out') messages.push(t(lang, 'outOfStockLabel'));
              else if (st === 'low')
                messages.push(`${t(lang, 'lowStockLabel')}: ${p.stockQty} ${p.unit}`);

              return (
                <div
                  key={p.id}
                  className="p-3.5 rounded-[14px] border border-[#D9694A]/35 bg-[#FBF0ED] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#1E1E1E] truncate">
                      {lang === 'mr' && p.nameMr ? p.nameMr : p.name}
                    </div>
                    <div className="text-xs font-mono-num font-semibold text-[#D9694A] mt-0.5">
                      {messages.join(' · ')}
                      {p.expiryDate ? ` · ${p.expiryDate}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditProduct(p)}
                    className="min-h-[38px] px-3 rounded-[8px] bg-white border border-[#0F3D2E]/15 text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#F4EEDF] shrink-0 transition"
                  >
                    Restock
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Filter Segmented Control + Full Product List */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1 p-1 bg-white rounded-[10px] border border-[#0F3D2E]/15">
              {[
                {id: 'all' as const, label: 'All Items'},
                {id: 'alerts' as const, label: `Alerts (${alertProducts.length})`},
                {id: 'loose' as const, label: 'Loose Items'},
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-[8px] text-xs font-mono-num font-semibold uppercase transition whitespace-nowrap ${
                    filter === tab.id
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-[#6B726F] hover:text-[#0F3D2E]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={onlyLowOrOut}
              onClick={() => setOnlyLowOrOut((prev) => !prev)}
              className={`min-h-[44px] px-3.5 py-2 rounded-[10px] border text-xs font-mono-num font-semibold inline-flex items-center gap-2 whitespace-nowrap transition active:scale-[0.97] ${
                onlyLowOrOut
                  ? 'bg-[#D9694A] border-[#D9694A] text-white shadow-sm'
                  : 'bg-white border-[#0F3D2E]/15 text-[#0F3D2E] hover:border-[#D9694A]/60 hover:bg-[#FBF0ED]'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 shrink-0 ${onlyLowOrOut ? 'text-white' : 'text-[#D9694A]'}`}
              />
              <span>Low / Out of Stock ({lowOrOutCount})</span>
            </button>
          </div>

          <span className="text-xs font-mono-num font-semibold text-[#6B726F]">
            {displayedProducts.length} {t(lang, 'itemsCount')}
          </span>
        </div>

        <div className="divide-y divide-[#0F3D2E]/10">
          {displayedProducts.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-3">
              <p className="text-sm font-medium text-[#6B726F]">
                {onlyLowOrOut
                  ? 'No items are currently running low or out of stock for this filter.'
                  : 'No matching inventory items found.'}
              </p>
              {(onlyLowOrOut || filter !== 'all' || search.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setOnlyLowOrOut(false);
                    setFilter('all');
                    setSearch('');
                  }}
                  className="min-h-[40px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE] text-xs font-mono-num font-semibold text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF] transition"
                >
                  Show All Items
                </button>
              )}
            </div>
          ) : (
            displayedProducts.map((item) => {
            const exp = getExpiryStatus(item.expiryDate);
            const st = getStockStatus(item);
            return (
              <div
                key={item.id}
                className="px-5 py-4 flex items-center justify-between gap-4 hover:bg-[#FAF6EE]/60 transition"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-[10px] object-cover border border-[#0F3D2E]/15 shrink-0 bg-white"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-[10px] border border-[#C9A24B]/45 bg-[#F4EEDF] flex items-center justify-center text-[#0F3D2E] shrink-0">
                      <Package className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm font-semibold text-[#1E1E1E] truncate">
                      {lang === 'mr' && item.nameMr ? item.nameMr : item.name}
                    </div>
                    <div className="text-xs text-[#6B726F] font-mono-num flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#0F3D2E]">
                        Sell {formatINR(item.price)}/{item.unit}
                      </span>
                      {item.costPrice !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#1E1E1E]">
                            Buy {formatINR(item.costPrice)} (+{formatINR(Math.max(0, item.price - item.costPrice))})
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className={st !== 'ok' ? 'text-[#D9694A] font-semibold' : ''}>
                        {t(lang, 'stockLeftPrefix')} {item.stockQty} {item.unit}
                        {st === 'out'
                          ? ` (${t(lang, 'outOfStockLabel')})`
                          : st === 'low'
                          ? ` (${t(lang, 'lowStockLabel')})`
                          : ''}
                      </span>
                      {item.expiryDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              exp.state === 'expired' || exp.state === 'soon'
                                ? 'text-[#D9694A] font-semibold'
                                : ''
                            }
                          >
                            {t(lang, 'expPrefix')} {item.expiryDate}
                          </span>
                        </>
                      )}
                      {item.barcode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>#{item.barcode}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setStickerInitialProductId(item.id);
                      setShowStickerModal(true);
                    }}
                    title={
                      item.barcode?.trim()
                        ? `View / print barcode (#${item.barcode})`
                        : 'Generate & print barcode sticker'
                    }
                    aria-label="Barcode sticker"
                    className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border transition ${
                      item.barcode?.trim()
                        ? 'border-[#0F3D2E]/15 bg-[#FAF6EE] text-[#0F3D2E] hover:bg-[#F4EEDF]'
                        : 'border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] hover:bg-[#eae0c9]'
                    }`}
                  >
                    <Barcode className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditProduct(item)}
                    aria-label="Edit product"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteProduct(item.id)}
                    aria-label="Delete product"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-transparent text-[#6B726F] hover:border-[#D9694A]/35 hover:bg-[#FBF0ED] hover:text-[#D9694A] transition"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
            })
          )}
        </div>
      </section>

      {/* Camera Stock-In Modal */}
      {showStockInModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-[10px] border border-[#C9A24B]/45 bg-[#F4EEDF] flex items-center justify-center">
                  <Camera className="w-5 h-5 text-[#0F3D2E]" />
                </div>
                <h2 className="font-display text-2xl font-bold text-[#0F3D2E]">
                  {t(lang, 'stockInTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowStockInModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoCapture}
                className="hidden"
              />

              {stockPhoto ? (
                <div className="space-y-2.5">
                  <div className="relative rounded-[14px] overflow-hidden border border-[#0F3D2E]/15">
                    <img
                      src={stockPhoto}
                      alt="Captured incoming stock"
                      className="w-full h-44 object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="absolute bottom-3 right-3 px-3.5 py-2 rounded-[8px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase shadow-sm"
                    >
                      {t(lang, 'retakePhoto')}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={invoiceScanLoading}
                    onClick={() => void handleScanWholesaleBill()}
                    className="w-full min-h-[44px] px-4 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase hover:bg-[#eae0c9] inline-flex items-center justify-center gap-2 disabled:opacity-60 transition"
                  >
                    {invoiceScanLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>AI Reading Wholesale Bill Items...</span>
                      </>
                    ) : (
                      <>
                        <FileText className="w-4 h-4" />
                        <span>Scan Wholesale Bill / Challan with AI</span>
                      </>
                    )}
                  </button>
                  {invoiceScanMsg && (
                    <div className="text-xs font-mono-num font-semibold text-[#0F3D2E] bg-[#E8EFEA] border border-[#0F3D2E]/20 rounded-[10px] px-3 py-2">
                      {invoiceScanMsg}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[112px] rounded-[14px] border border-dashed border-[#0F3D2E]/35 bg-[#FAF6EE] hover:bg-[#F4EEDF] flex flex-col items-center justify-center gap-2 text-[#0F3D2E] transition"
                >
                  <Camera className="w-6 h-6 text-[#0F3D2E]" />
                  <span className="text-xs font-mono-num font-semibold uppercase">
                    {t(lang, 'takeStockPhoto')}
                  </span>
                </button>
              )}

              <div>
                <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                  {t(lang, 'supplierNoteLabel')}
                </label>
                <input
                  type="text"
                  value={supplierNote}
                  onChange={(e) => setSupplierNote(e.target.value)}
                  placeholder="e.g. Wholesale Challan #45"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>

              <div className="p-4 rounded-[14px] bg-[#FAF6EE] border border-[#0F3D2E]/12 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F]">
                    {t(lang, 'selectProduct')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setScannerTarget('stock-in')}
                    className="min-h-[34px] px-3 rounded-[8px] border border-[#C9A24B] bg-white text-[#0F3D2E] text-[11px] font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#F4EEDF] transition"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#0F3D2E]" />
                    <span>{t(lang, 'scanBarcode')}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <select
                      aria-label={t(lang, 'selectProduct')}
                      value={selectedProdId}
                      onChange={(e) => setSelectedProdId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E]"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {lang === 'mr' && p.nameMr ? p.nameMr : p.name} ({p.unit} · Stock {p.stockQty})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <input
                      type="number"
                      min="0.1"
                      step="any"
                      value={addedQty}
                      onChange={(e) => {
                        setAddedQty(e.target.value);
                        setStockFormError('');
                      }}
                      placeholder={t(lang, 'qtyAdded')}
                      aria-label={t(lang, 'qtyAdded')}
                      className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm text-[#1E1E1E]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                      Bought For / Buy Cost (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={stockCostPrice}
                      onChange={(e) => setStockCostPrice(e.target.value)}
                      placeholder="विकत घेतलेली किंमत"
                      className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num font-semibold text-sm text-[#1E1E1E]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                      Sell For / Retail Price (₹)
                    </label>
                    <input
                      type="number"
                      min="0.5"
                      step="0.5"
                      value={stockSellingPrice}
                      onChange={(e) => setStockSellingPrice(e.target.value)}
                      placeholder="विक्री किंमत"
                      className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] font-mono-num font-semibold text-sm text-[#0F3D2E]"
                    />
                  </div>
                </div>

                {/* AI Profit & Selling Price Advisor for Stock-In Photo */}
                <button
                  type="button"
                  disabled={stockAiLoading}
                  onClick={() => void handleAskAiForStockIn()}
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center justify-center gap-2 disabled:opacity-60 transition"
                >
                  {stockAiLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#C9A24B]" />
                      <span>AI calculating profitable selling price...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 text-[#C9A24B]" />
                      <span>AI Suggest Selling Price (Photo + Buy Cost)</span>
                    </>
                  )}
                </button>

                {stockAiError && (
                  <p className="text-xs font-mono-num font-semibold text-[#D9694A] bg-[#FBF0ED] border border-[#D9694A]/35 rounded-[10px] px-3 py-2">
                    {stockAiError}
                  </p>
                )}

                {stockAiResult && (
                  <div className="p-3.5 rounded-[14px] border border-[#0F3D2E]/15 bg-white space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num font-semibold uppercase text-[#6B726F]">
                      <span>{stockAiResult.detectedProductName}</span>
                      <span className="text-[#D9694A]">
                        {stockAiResult.source === 'gemini-ai' ? 'Gemini AI' : 'Offline Estimate'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 font-mono-num text-center">
                      <div className="p-2 rounded-[10px] border border-[#0F3D2E]/12 bg-[#FAF6EE]">
                        <div className="text-[10px] text-[#6B726F] uppercase">Bought For</div>
                        <div className="text-sm font-bold text-[#0F3D2E] tabular-nums">
                          {formatINR(stockAiResult.buyCostPrice)}
                        </div>
                      </div>
                      <div className="p-2 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF]">
                        <div className="text-[10px] text-[#0F3D2E] uppercase font-semibold">
                          AI Sell For
                        </div>
                        <div className="text-sm font-bold text-[#0F3D2E] tabular-nums">
                          {formatINR(stockAiResult.suggestedSellingPrice)}
                        </div>
                      </div>
                      <div className="p-2 rounded-[10px] border border-[#D9694A]/35 bg-[#FBF0ED]">
                        <div className="text-[10px] text-[#D9694A] uppercase font-semibold">
                          Profit/Unit
                        </div>
                        <div className="text-sm font-bold text-[#D9694A] tabular-nums">
                          +{formatINR(stockAiResult.profitPerUnit)} ({stockAiResult.recommendedMarginPercent}%)
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-[#1E1E1E] leading-snug">{stockAiResult.reasoning}</p>
                    <button
                      type="button"
                      onClick={() =>
                        setStockSellingPrice(String(stockAiResult.suggestedSellingPrice))
                      }
                      className="w-full min-h-[38px] rounded-[8px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase hover:bg-[#eae0c9] transition"
                    >
                      Apply Sell Price {formatINR(stockAiResult.suggestedSellingPrice)}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleAddPendingEntry}
                  className="w-full min-h-[42px] rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#F4EEDF] inline-flex items-center justify-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Item to Stock Entry</span>
                </button>

                {pendingEntries.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] font-mono-num font-semibold uppercase text-[#6B726F]">
                      Items Ready to Save ({pendingEntries.length})
                    </div>
                    <div className="divide-y divide-[#0F3D2E]/10 bg-white rounded-[12px] border border-[#0F3D2E]/15 px-3">
                      {pendingEntries.map((entry) => (
                        <div key={entry.productId} className="py-2.5 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#1E1E1E] truncate">
                              {entry.productName} ({entry.unit})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemovePendingEntry(entry.productId)}
                              aria-label="Remove item"
                              className="p-1 rounded border border-transparent text-[#6B726F] hover:border-[#D9694A]/35 hover:text-[#D9694A]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 font-mono-num">
                            <div>
                              <label className="block text-[9px] uppercase text-[#6B726F]">
                                Qty
                              </label>
                              <input
                                type="number"
                                min="0.1"
                                step="any"
                                value={entry.addedQty}
                                onChange={(e) =>
                                  handleUpdatePendingEntry(entry.productId, {
                                    addedQty: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-full min-h-[32px] px-2 rounded-[6px] border border-[#0F3D2E]/15 text-xs font-semibold text-[#1E1E1E]"
                              />
                            </div>
                            <div>
                              <label className="block text-[9px] uppercase text-[#6B726F]">
                                Buy (₹)
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={entry.costPrice ?? ''}
                                onChange={(e) =>
                                  handleUpdatePendingEntry(entry.productId, {
                                    costPrice:
                                      e.target.value === ''
                                        ? undefined
                                        : Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-full min-h-[32px] px-2 rounded-[6px] border border-[#0F3D2E]/15 text-xs font-semibold text-[#1E1E1E]"
                              />
                            </div>
                            <div>
                              <label className="block text-[9px] uppercase text-[#6B726F]">
                                Sell (₹)
                              </label>
                              <input
                                type="number"
                                min="0.5"
                                step="0.5"
                                value={entry.sellingPrice ?? ''}
                                onChange={(e) =>
                                  handleUpdatePendingEntry(entry.productId, {
                                    sellingPrice:
                                      e.target.value === ''
                                        ? undefined
                                        : Math.max(0.5, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-full min-h-[32px] px-2 rounded-[6px] border border-[#C9A24B] bg-[#F4EEDF] text-xs font-semibold text-[#0F3D2E]"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-[#0F3D2E]/12 bg-[#FAF6EE] space-y-2.5">
              {stockFormError && (
                <div className="text-xs font-mono-num font-semibold text-[#D9694A] bg-[#FBF0ED] border border-[#D9694A]/35 rounded-[8px] px-3 py-2">
                  {stockFormError}
                </div>
              )}
              <button
                type="button"
                onClick={handleConfirmStockIn}
                className="w-full min-h-[50px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
              >
                {t(lang, 'saveStockIn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
              <h2 className="font-display text-2xl font-bold text-[#0F3D2E]">
                {editingProduct ? 'Edit Product' : t(lang, 'addNewProductBtn')}
              </h2>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProductSubmit} className="p-5 space-y-4 overflow-y-auto">
              <div className="flex items-center gap-4 p-3 rounded-[14px] border border-[#0F3D2E]/12 bg-[#FAF6EE]">
                <input
                  ref={prodPhotoRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleProductPhotoUpload}
                  className="hidden"
                />
                {formImageUrl ? (
                  <img
                    src={formImageUrl}
                    alt={formName || 'Product'}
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
                    Product Image
                  </div>
                  <button
                    type="button"
                    onClick={() => prodPhotoRef.current?.click()}
                    className="mt-1 min-h-[36px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
                  >
                    {formImageUrl ? 'Change Photo' : 'Upload / Snap Photo'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Product Name
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      className="flex-1 min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                    />
                    <VoiceMicButton lang={lang} onTranscript={(txt) => setFormName(txt)} />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Regional Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={formNameMr}
                    onChange={(e) => setFormNameMr(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-[12px] bg-[#FAF6EE] border border-[#0F3D2E]/12">
                <label className="text-sm font-medium text-[#1E1E1E] cursor-pointer select-none">
                  Loose Item (sold by weight / measure)
                </label>
                <input
                  type="checkbox"
                  checked={formIsLoose}
                  onChange={(e) => {
                    setFormIsLoose(e.target.checked);
                    if (e.target.checked && formUnit === 'pack') setFormUnit('kg');
                  }}
                  className="w-5 h-5 rounded-[4px] border border-[#0F3D2E]/30 accent-[#0F3D2E]"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Selling Price (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="0.5"
                    step="0.5"
                    value={formPrice}
                    onChange={(e) => setFormPrice(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Buy Cost (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={formCostPrice}
                    onChange={(e) => setFormCostPrice(e.target.value)}
                    placeholder="Optional"
                    className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Unit
                  </label>
                  <select
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value as ProductUnit)}
                    className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E]"
                  >
                    <option value="pack">Pack</option>
                    <option value="pcs">Pcs</option>
                    <option value="kg">Kg</option>
                    <option value="litre">Litre</option>
                    <option value="meter">Meter</option>
                    <option value="strip">Strip</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Stock Qty
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formStock}
                    onChange={(e) => setFormStock(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
              </div>

              {/* AI Price Comparison & Recommendation inside Add/Edit Product */}
              <div className="p-3.5 rounded-[14px] border border-[#0F3D2E]/12 bg-[#FAF6EE] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-mono-num font-semibold text-[#0F3D2E]">
                    {formCostPrice && formPrice ? (
                      <>
                        Bought ₹{Number(formCostPrice).toFixed(0)} → Sell ₹
                        {Number(formPrice).toFixed(0)} ·{' '}
                        <span className="text-[#D9694A]">
                          Profit {formatINR(Number(formPrice) - Number(formCostPrice))}
                        </span>
                      </>
                    ) : (
                      'AI Price & Profit Advisor'
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={prodAiLoading}
                    onClick={() => void handleAskAiForProduct()}
                    className="min-h-[38px] px-3.5 rounded-[8px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 disabled:opacity-60 transition"
                  >
                    {prodAiLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A24B]" />
                        <span>Analyzing...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-[#C9A24B]" />
                        <span>AI Suggest Sell Price</span>
                      </>
                    )}
                  </button>
                </div>

                {prodAiError && (
                  <p className="text-xs font-mono-num font-semibold text-[#D9694A] bg-[#FBF0ED] border border-[#D9694A]/35 rounded-[10px] px-3 py-2">
                    {prodAiError}
                  </p>
                )}

                {prodAiResult && (
                  <div className="p-3 rounded-[12px] border border-[#0F3D2E]/15 bg-white space-y-2">
                    <div className="grid grid-cols-3 gap-2 font-mono-num text-center">
                      <div className="p-2 rounded-[10px] border border-[#0F3D2E]/12 bg-[#FAF6EE]">
                        <div className="text-[10px] text-[#6B726F] uppercase">Bought For</div>
                        <div className="text-sm font-bold text-[#0F3D2E] tabular-nums">
                          {formatINR(prodAiResult.buyCostPrice)}
                        </div>
                      </div>
                      <div className="p-2 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF]">
                        <div className="text-[10px] text-[#0F3D2E] font-semibold uppercase">AI Sell For</div>
                        <div className="text-sm font-bold text-[#0F3D2E] tabular-nums">
                          {formatINR(prodAiResult.suggestedSellingPrice)}
                        </div>
                      </div>
                      <div className="p-2 rounded-[10px] border border-[#D9694A]/35 bg-[#FBF0ED]">
                        <div className="text-[10px] text-[#D9694A] font-semibold uppercase">
                          Profit
                        </div>
                        <div className="text-sm font-bold text-[#D9694A] tabular-nums">
                          +{formatINR(prodAiResult.profitPerUnit)} ({prodAiResult.recommendedMarginPercent}%)
                        </div>
                      </div>
                    </div>
                    <p className="text-xs text-[#1E1E1E]">{prodAiResult.reasoning}</p>
                    <button
                      type="button"
                      onClick={() => setFormPrice(String(prodAiResult.suggestedSellingPrice))}
                      className="w-full min-h-[36px] rounded-[8px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase hover:bg-[#eae0c9] transition"
                    >
                      Use Selling Price {formatINR(prodAiResult.suggestedSellingPrice)}
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Barcode (Optional)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={formBarcode}
                      onChange={(e) => setFormBarcode(e.target.value)}
                      placeholder="Scan or type"
                      className="flex-1 min-w-0 min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                    />
                    <button
                      type="button"
                      onClick={() => setScannerTarget('product-form')}
                      title="Scan product barcode with camera"
                      aria-label="Scan barcode"
                      className="min-h-[44px] min-w-[44px] px-2.5 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] flex items-center justify-center hover:bg-[#eae0c9] transition shrink-0"
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Min Stock Alert
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={formMinAlert}
                    onChange={(e) => setFormMinAlert(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    value={formExpiry}
                    onChange={(e) => setFormExpiry(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
              </div>

              {formEncodedBarcode && (
                <div className="p-3 rounded-[12px] border border-[#0F3D2E]/15 bg-[#FAF6EE] flex flex-col items-center">
                  <svg
                    viewBox={`0 0 ${formEncodedBarcode.totalModules + 12} 36`}
                    className="w-48 h-9 block"
                    preserveAspectRatio="none"
                    shapeRendering="crispEdges"
                    aria-label={`Barcode ${formEncodedBarcode.code}`}
                  >
                    {formEncodedBarcode.runs.map((run, idx) => (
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
                  <span className="mt-1 font-mono-num text-xs font-bold tracking-[0.12em] text-[#0F3D2E]">
                    {formBarcode.trim()}
                  </span>
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[50px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
              >
                Save Product
              </button>
            </form>
          </div>
        </div>
      )}
      {showStickerModal && (
        <BarcodeStickerModal
          lang={lang}
          shopName={shopName}
          products={products}
          initialProductId={stickerInitialProductId}
          onSaveProduct={onSaveProduct}
          onClose={() => {
            setShowStickerModal(false);
            setStickerInitialProductId(null);
          }}
        />
      )}
      {scannerTarget && (
        <BarcodeScannerModal
          lang={lang}
          category={category}
          products={products}
          mode={scannerTarget === 'product-form' ? 'stock-pick' : 'billing'}
          submitLabel={scannerTarget === 'stock-in' ? 'Add to Stock Entry' : undefined}
          onClose={() => setScannerTarget(null)}
          onSelectForStock={(code, existing, prefill) => {
            if (scannerTarget === 'product-form') {
              setFormBarcode(code);
              if (existing && !editingProduct) {
                setFormName((prev) => prev || existing.name);
                setFormPrice((prev) => prev || String(existing.price));
              } else if (prefill) {
                if (prefill.name) setFormName((prev) => prev || prefill.name || '');
                if (prefill.price) setFormPrice((prev) => prev || prefill.price || '');
                if (prefill.imageUrl) setFormImageUrl((prev) => prev || prefill.imageUrl || '');
              }
            }
          }}
          onAddExistingToCart={(existing) => {
            setSelectedProdId(existing.id);
            setAddedQty((prev) => (prev && Number(prev) > 0 ? prev : '10'));
            setStockFormError('');
            setScannerTarget(null);
          }}
          onSaveNewProductAndAdd={(newProd) => {
            setScannedDraftProducts((prev) => ({...prev, [newProd.id]: newProd}));
            setPendingEntries((prev) => [
              ...prev,
              {
                productId: newProd.id,
                productName: `${newProd.name} (New)`,
                addedQty: newProd.stockQty,
                unit: newProd.unit,
                ...(newProd.costPrice !== undefined ? {costPrice: newProd.costPrice} : {}),
                sellingPrice: newProd.price,
              },
            ]);
            setAddedQty('');
            setStockFormError('');
            setScannerTarget(null);
          }}
        />
      )}
    </div>
  );
};
