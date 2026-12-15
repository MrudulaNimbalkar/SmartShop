import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Barcode,
  Camera,
  Minus,
  Plus,
  Scale,
  Search,
  ShoppingCart,
  Trash2,
  X,
  AlertTriangle,
  ArrowRight,
  Percent,
  IndianRupee,
  Package,
  Sparkles,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import {KNOWN_BARCODE_FALLBACKS} from '../data/defaultCatalog';
import {t} from '../i18n/translations';
import {
  BillRecord,
  CartItem,
  DiscountConfig,
  Language,
  Product,
  ShopSettings,
  UdharCustomer,
} from '../types';
import {requestAiVoiceCartParse} from '../utils/aiPricing';
import {
  hasNativeAndroidScanner,
  registerNativeScannerListener,
  triggerNativeAndroidScan,
} from '../utils/androidScannerBridge';
import {
  chimeForProductBatch,
  triggerInventoryAlertChime,
  triggerScanFeedback,
  unlockAudioContext,
} from '../utils/audioAlert';
import {encodeBarcode} from '../utils/barcodeStickers';
import {
  findProductByBarcode,
  formatINR,
  getExpiryStatus,
  getLocalDateKey,
  getStockStatus,
  lookupBarcodeOnline,
} from '../utils/billing';
import {parseVoiceCartOrder} from '../utils/voice';
import {BarcodeScannerModal} from './BarcodeScannerModal';
import {LooseItemModal} from './LooseItemModal';
import {CheckoutModal} from './CheckoutModal';
import {VoiceMicButton} from './VoiceMicButton';

interface BillingViewProps {
  lang: Language;
  uid?: string;
  settings: ShopSettings;
  products: Product[];
  bills?: BillRecord[];
  customers?: UdharCustomer[];
  billCountToday: number;
  onAddNewProduct: (product: Product) => void;
  onUpdateUpiId: (upiId: string) => void;
  onCompleteBill: (bill: BillRecord) => void;
  onOpenLedger?: () => void;
}

const ProductThumb: React.FC<{product: Product; size?: 'sm' | 'md'}> = ({
  product,
  size = 'md',
}) => {
  const [imgError, setImgError] = useState(false);
  const dim = size === 'sm' ? 'w-11 h-11' : 'w-14 h-14';
  if (product.imageUrl && !imgError) {
    return (
      <img
        src={product.imageUrl}
        alt={product.name}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${dim} rounded-[10px] object-cover border border-[#0F3D2E]/10 shrink-0 bg-white`}
      />
    );
  }
  return (
    <div
      className={`${dim} rounded-[10px] border border-[#0F3D2E]/10 bg-[#F4EEDF] flex items-center justify-center text-[#0F3D2E] shrink-0`}
    >
      {product.isLoose ? <Scale className="w-5 h-5" /> : <Package className="w-5 h-5" />}
    </div>
  );
};

export const BillingView: React.FC<BillingViewProps> = ({
  lang,
  uid = '',
  settings,
  products,
  bills = [],
  customers = [],
  billCountToday,
  onAddNewProduct,
  onUpdateUpiId,
  onCompleteBill,
  onOpenLedger,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeNotice, setBarcodeNotice] = useState<{
    kind: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [unknownBarcodeForm, setUnknownBarcodeForm] = useState<{
    code: string;
    name: string;
    price: string;
    imageUrl?: string;
    lookingUp?: boolean;
  } | null>(null);

  const barcodeGunInputRef = useRef<HTMLInputElement | null>(null);
  const unknownNameInputRef = useRef<HTMLInputElement | null>(null);
  const unknownPriceInputRef = useRef<HTMLInputElement | null>(null);
  const unknownLookupCodeRef = useRef<string>('');
  const unknownNameEditedRef = useRef(false);
  const handleBarcodeGunSubmitRef = useRef<(rawCode: string) => Promise<void>>(async () => {});

  const [cart, setCart] = useState<CartItem[]>([]);
  const [discount, setDiscount] = useState<DiscountConfig>({type: 'flat', value: 0});
  const [includeGst, setIncludeGst] = useState<boolean>(settings.gstPercent > 0);

  const [showScanner, setShowScanner] = useState(false);
  const [looseProduct, setLooseProduct] = useState<Product | null>(null);
  const [showCheckout, setShowCheckout] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [quickOrderText, setQuickOrderText] = useState('');
  const [voiceOrderLoading, setVoiceOrderLoading] = useState(false);
  const [voiceOrderNotice, setVoiceOrderNotice] = useState<{
    kind: 'success' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    setIncludeGst(settings.gstPercent > 0);
  }, [settings.gstPercent]);

  useEffect(() => {
    setCart([]);
    setDiscount({type: 'flat', value: 0});
  }, [settings.category]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.nameMr && p.nameMr.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.includes(q))
    );
  }, [products, searchQuery]);

  const looseItems = useMemo(() => filteredProducts.filter((p) => p.isLoose), [filteredProducts]);
  const packagedItems = useMemo(
    () => filteredProducts.filter((p) => !p.isLoose),
    [filteredProducts]
  );

  const addPackagedToCart = (product: Product) => {
    unlockAudioContext();
    const existingQtyInCart = cart
      .filter((c) => c.productId === product.id)
      .reduce((sum, c) => sum + c.quantity, 0);
    const projectedRemaining = Math.max(
      0,
      Number((product.stockQty - (existingQtyInCart + 1)).toFixed(3))
    );
    triggerInventoryAlertChime({
      stockState: getStockStatus({...product, stockQty: projectedRemaining}),
      expiryState: getExpiryStatus(product.expiryDate).state,
    });
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.productId === product.id && !c.isLoose);
      if (idx > -1) {
        const updated = [...prev];
        const nextQty = updated[idx].quantity + 1;
        updated[idx] = {
          ...updated[idx],
          quantity: nextQty,
          lineTotal: Number((nextQty * product.price).toFixed(2)),
        };
        return updated;
      }
      return [
        ...prev,
        {
          id: `line-${product.id}-${Date.now()}`,
          productId: product.id,
          name: lang === 'mr' && product.nameMr ? product.nameMr : product.name,
          nameMr: product.nameMr,
          imageUrl: product.imageUrl,
          isLoose: false,
          unit: product.unit,
          unitPrice: product.price,
          ...(product.costPrice !== undefined ? {costPrice: product.costPrice} : {}),
          quantity: 1,
          lineTotal: product.price,
        },
      ];
    });
  };

  const addLooseToCart = (product: Product, qtyInUnit: number, weightLabel: string) => {
    unlockAudioContext();
    const existingQtyInCart = cart
      .filter((c) => c.productId === product.id)
      .reduce((sum, c) => sum + c.quantity, 0);
    const projectedRemaining = Math.max(
      0,
      Number((product.stockQty - (existingQtyInCart + qtyInUnit)).toFixed(3))
    );
    triggerInventoryAlertChime({
      stockState: getStockStatus({...product, stockQty: projectedRemaining}),
      expiryState: getExpiryStatus(product.expiryDate).state,
    });
    setCart((prev) => [
      ...prev,
      {
        id: `line-${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: product.id,
        name: lang === 'mr' && product.nameMr ? product.nameMr : product.name,
        nameMr: product.nameMr,
        imageUrl: product.imageUrl,
        isLoose: true,
        unit: product.unit,
        unitPrice: product.price,
        ...(product.costPrice !== undefined ? {costPrice: product.costPrice} : {}),
        quantity: qtyInUnit,
        weightLabel,
        lineTotal: Number((qtyInUnit * product.price).toFixed(2)),
      },
    ]);
  };

  const handleBarcodeGunSubmit = async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;

    // Clear scanner gun box immediately on Enter
    setBarcodeInput('');
    unlockAudioContext();
    triggerScanFeedback();

    const matched = findProductByBarcode(products, code);
    if (matched) {
      if (matched.isLoose) {
        setLooseProduct(matched);
      } else {
        addPackagedToCart(matched);
      }
      setBarcodeNotice({
        kind: 'success',
        text: `Added ${matched.name} (${formatINR(matched.price)})`,
      });
      setTimeout(() => barcodeGunInputRef.current?.focus(), 20);
      return;
    }

    // Unknown barcode -> open compact quick-save form ("Save + add to bill")
    unknownNameEditedRef.current = false;
    unknownLookupCodeRef.current = code;
    const fallback = KNOWN_BARCODE_FALLBACKS[code];
    const onlineEligible = !fallback && typeof navigator !== 'undefined' && navigator.onLine;

    setUnknownBarcodeForm({
      code,
      name: fallback?.name || '',
      price: fallback ? String(fallback.suggestedPrice) : '',
      imageUrl: fallback?.imageUrl,
      lookingUp: onlineEligible,
    });
    setBarcodeNotice({
      kind: 'info',
      text: `New barcode #${code} — enter name & price to save once`,
    });

    setTimeout(() => {
      if (fallback) {
        unknownPriceInputRef.current?.focus();
      } else {
        unknownNameInputRef.current?.focus();
      }
    }, 50);

    if (onlineEligible) {
      const online = await lookupBarcodeOnline(code);
      if (unknownLookupCodeRef.current === code) {
        setUnknownBarcodeForm((prev) => {
          if (!prev || prev.code !== code) return prev;
          return {
            ...prev,
            name: !unknownNameEditedRef.current && online.found && online.name ? online.name : prev.name,
            imageUrl: online.imageUrl || prev.imageUrl,
            lookingUp: false,
          };
        });
      }
    }
  };

  handleBarcodeGunSubmitRef.current = handleBarcodeGunSubmit;

  useEffect(() => {
    return registerNativeScannerListener({
      onScan: (code) => {
        void handleBarcodeGunSubmitRef.current(code);
      },
      onError: (msg) => {
        setBarcodeNotice({
          kind: 'error',
          text: msg || 'Scanner could not start',
        });
      },
      onOpen: () => {
        unlockAudioContext();
        setShowScanner(true);
      },
    });
  }, []);

  const handleSaveUnknownBarcodeItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unknownBarcodeForm) return;
    const trimmedName = unknownBarcodeForm.name.trim();
    const numericPrice = Number(unknownBarcodeForm.price);
    if (!trimmedName || Number.isNaN(numericPrice) || numericPrice <= 0) return;

    unlockAudioContext();
    triggerScanFeedback();

    const newProduct: Product = {
      id: `prod-${Date.now()}`,
      barcode: unknownBarcodeForm.code,
      name: trimmedName,
      ...(unknownBarcodeForm.imageUrl ? {imageUrl: unknownBarcodeForm.imageUrl} : {}),
      category: settings.category,
      isLoose: false,
      unit: 'pack',
      price: Number(numericPrice.toFixed(2)),
      stockQty: 20,
      minStockAlert: 5,
      updatedAt: new Date().toISOString(),
    };

    onAddNewProduct(newProduct);
    addPackagedToCart(newProduct);
    setBarcodeNotice({
      kind: 'success',
      text: `Saved "${newProduct.name}" (${formatINR(newProduct.price)}) & added to bill`,
    });
    unknownLookupCodeRef.current = '';
    setUnknownBarcodeForm(null);
    setTimeout(() => barcodeGunInputRef.current?.focus(), 40);
  };

  const handleVoiceOrQuickOrder = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) return;
    setVoiceOrderLoading(true);
    setVoiceOrderNotice(null);

    try {
      let matched = parseVoiceCartOrder(trimmed, products);

      if (matched.length === 0 && typeof navigator !== 'undefined' && navigator.onLine) {
        const aiMatches = await requestAiVoiceCartParse({
          transcript: trimmed,
          existingProducts: products,
          lang,
        });
        matched = aiMatches
          .map((m) => {
            const prod = products.find((p) => p.id === m.productId);
            if (!prod) return null;
            return {
              product: prod,
              quantity: Math.max(0.05, Number(m.quantity) || 1),
              weightLabel: m.weightLabel,
            };
          })
          .filter(Boolean) as {product: Product; quantity: number; weightLabel?: string}[];
      }

      if (matched.length === 0) {
        setVoiceOrderNotice({
          kind: 'info',
          text: `No matching products found for "${trimmed}". Try e.g. "2 Sugar, 1 Maggi".`,
        });
        return;
      }

      unlockAudioContext();
      const qtyByProdId: Record<string, number> = {};
      cart.forEach((c) => {
        qtyByProdId[c.productId] = (qtyByProdId[c.productId] || 0) + c.quantity;
      });
      matched.forEach((m) => {
        const addAmt = m.product.isLoose
          ? Math.max(0.05, m.quantity)
          : Math.max(1, Math.round(m.quantity));
        qtyByProdId[m.product.id] = (qtyByProdId[m.product.id] || 0) + addAmt;
      });
      chimeForProductBatch(
        matched.map((m) => m.product),
        qtyByProdId
      );

      setCart((prev) => {
        const updated = [...prev];
        matched.forEach((m, idx) => {
          if (m.product.isLoose) {
            const qtyVal = Math.max(0.05, m.quantity);
            updated.push({
              id: `line-${m.product.id}-${Date.now()}-${idx}`,
              productId: m.product.id,
              name: lang === 'mr' && m.product.nameMr ? m.product.nameMr : m.product.name,
              nameMr: m.product.nameMr,
              imageUrl: m.product.imageUrl,
              isLoose: true,
              unit: m.product.unit,
              unitPrice: m.product.price,
              ...(m.product.costPrice !== undefined ? {costPrice: m.product.costPrice} : {}),
              quantity: qtyVal,
              weightLabel: m.weightLabel || `${qtyVal} ${m.product.unit}`,
              lineTotal: Number((qtyVal * m.product.price).toFixed(2)),
            });
          } else {
            const addCount = Math.max(1, Math.round(m.quantity));
            const existingIdx = updated.findIndex(
              (c) => c.productId === m.product.id && !c.isLoose
            );
            if (existingIdx > -1) {
              const nextQty = updated[existingIdx].quantity + addCount;
              updated[existingIdx] = {
                ...updated[existingIdx],
                quantity: nextQty,
                lineTotal: Number((nextQty * m.product.price).toFixed(2)),
              };
            } else {
              updated.push({
                id: `line-${m.product.id}-${Date.now()}-${idx}`,
                productId: m.product.id,
                name: lang === 'mr' && m.product.nameMr ? m.product.nameMr : m.product.name,
                nameMr: m.product.nameMr,
                imageUrl: m.product.imageUrl,
                isLoose: false,
                unit: m.product.unit,
                unitPrice: m.product.price,
                ...(m.product.costPrice !== undefined ? {costPrice: m.product.costPrice} : {}),
                quantity: addCount,
                lineTotal: Number((addCount * m.product.price).toFixed(2)),
              });
            }
          }
        });
        return updated;
      });

      const summary = matched
        .map(
          (m) =>
            `${m.weightLabel || `${m.quantity}×`} ${
              lang === 'mr' && m.product.nameMr ? m.product.nameMr : m.product.name
            }`
        )
        .join(', ');
      setVoiceOrderNotice({
        kind: 'success',
        text: `Added to bill: ${summary}`,
      });
      setQuickOrderText('');
    } finally {
      setVoiceOrderLoading(false);
    }
  };

  const updateCartQty = (lineId: string, delta: number) => {
    if (delta > 0) {
      const targetLine = cart.find((item) => item.id === lineId);
      const prod = targetLine
        ? products.find((p) => p.id === targetLine.productId)
        : undefined;
      if (targetLine && prod) {
        unlockAudioContext();
        const totalInCart = cart
          .filter((c) => c.productId === prod.id)
          .reduce((sum, c) => sum + c.quantity, 0);
        const projectedRemaining = Math.max(
          0,
          Number((prod.stockQty - (totalInCart + delta)).toFixed(3))
        );
        const projectedState = getStockStatus({...prod, stockQty: projectedRemaining});
        const expiryState = getExpiryStatus(prod.expiryDate).state;
        if (projectedState !== 'ok' || expiryState === 'soon' || expiryState === 'expired') {
          triggerInventoryAlertChime({
            stockState: projectedState,
            expiryState,
          });
        }
      }
    }

    setCart((prev) =>
      prev
        .map((item) => {
          if (item.id !== lineId) return item;
          const nextQty = item.quantity + delta;
          if (nextQty <= 0) return null;
          return {
            ...item,
            quantity: nextQty,
            lineTotal: Number((nextQty * item.unitPrice).toFixed(2)),
          };
        })
        .filter(Boolean) as CartItem[]
    );
  };

  const removeCartItem = (lineId: string) => {
    setCart((prev) => prev.filter((item) => item.id !== lineId));
  };

  const clearCart = () => {
    setCart([]);
    setDiscount({type: 'flat', value: 0});
    setMobileCartOpen(false);
  };

  const subtotal = useMemo(
    () => Number(cart.reduce((sum, item) => sum + item.lineTotal, 0).toFixed(2)),
    [cart]
  );

  const discountAmount = useMemo(() => {
    if (subtotal <= 0 || discount.value <= 0) return 0;
    const raw =
      discount.type === 'percent'
        ? (subtotal * Math.min(100, discount.value)) / 100
        : discount.value;
    return Number(Math.min(subtotal, raw).toFixed(2));
  }, [subtotal, discount]);

  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const effectiveGstPercent = includeGst ? settings.gstPercent : 0;
  const gstAmount = Number(((taxableAmount * effectiveGstPercent) / 100).toFixed(2));
  const totalAmount = Number((taxableAmount + gstAmount).toFixed(2));

  const billNumber = useMemo(() => {
    const d = new Date();
    const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `INV-${mmdd}-${String(billCountToday + 1).padStart(3, '0')}`;
  }, [billCountToday]);

  const todaySummary = useMemo(() => {
    const todayKey = getLocalDateKey();
    let totalRevenue = 0;
    let billCount = 0;
    let cashAmount = 0;
    let upiAmount = 0;

    for (const bill of bills) {
      if (bill.status !== 'completed') continue;
      if (getLocalDateKey(bill.createdAt) !== todayKey) continue;
      billCount += 1;
      totalRevenue += Number(bill.totalAmount) || 0;

      if (bill.paymentMode === 'split' && bill.paymentSplit) {
        cashAmount += Number(bill.paymentSplit.cash) || 0;
        upiAmount += Number(bill.paymentSplit.upi) || 0;
      } else if (bill.paymentMode === 'cash') {
        cashAmount += Number(bill.totalAmount) || 0;
      } else if (bill.paymentMode === 'upi') {
        upiAmount += Number(bill.totalAmount) || 0;
      }
    }

    const cashUpiTotal = cashAmount + upiAmount;
    const cashPercent = cashUpiTotal > 0 ? Math.round((cashAmount / cashUpiTotal) * 100) : 0;
    const upiPercent = cashUpiTotal > 0 ? 100 - cashPercent : 0;

    return {
      totalRevenue: Number(totalRevenue.toFixed(2)),
      billCount,
      cashAmount: Number(cashAmount.toFixed(2)),
      upiAmount: Number(upiAmount.toFixed(2)),
      cashPercent,
      upiPercent,
    };
  }, [bills]);

  const handleBillFinished = (bill: BillRecord) => {
    onCompleteBill(bill);
    setShowCheckout(false);
    setMobileCartOpen(false);
    setCart([]);
    setDiscount({type: 'flat', value: 0});
  };

  const renderCartPanel = () => (
    <div className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-5 py-4 border-b-2 border-[#C9A24B] bg-[#0F3D2E] text-white">
        <div className="flex items-center gap-2.5">
          <ShoppingCart className="w-4 h-4 text-[#C9A24B]" />
          <h2 className="font-display font-bold text-xl tracking-[-0.01em] text-white">
            {t(lang, 'currentBill')}
          </h2>
          {cart.length > 0 && (
            <span className="px-2.5 py-0.5 bg-[#C9A24B] text-[#0F3D2E] rounded-full text-[11px] font-mono-num font-bold">
              {cart.length} {t(lang, 'itemsCount')}
            </span>
          )}
        </div>
        {cart.length > 0 && (
          <button
            type="button"
            onClick={clearCart}
            className="min-h-[32px] px-3 rounded-full border border-white/25 bg-white/10 text-[11px] font-mono-num font-medium text-white hover:bg-[#D9694A] hover:border-[#D9694A] inline-flex items-center gap-1 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t(lang, 'clearBill')}</span>
          </button>
        )}
      </div>

      {/* Top Discount Input Box */}
      <div className="px-5 py-3 bg-[#FAF6EE] border-b border-[#0F3D2E]/12">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F] whitespace-nowrap">
            {t(lang, 'discountLabel')}
          </span>
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-[8px] border border-[#0F3D2E]/12 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setDiscount((d) => ({...d, type: 'flat'}))}
                className={`px-2.5 py-1 rounded-[6px] text-[11px] font-mono-num font-semibold transition inline-flex items-center gap-0.5 ${
                  discount.type === 'flat'
                    ? 'bg-[#0F3D2E] text-white'
                    : 'text-[#6B726F] hover:text-[#0F3D2E]'
                }`}
              >
                <IndianRupee className="w-3 h-3" />
                <span>Flat</span>
              </button>
              <button
                type="button"
                onClick={() => setDiscount((d) => ({...d, type: 'percent'}))}
                className={`px-2.5 py-1 rounded-[6px] text-[11px] font-mono-num font-semibold transition inline-flex items-center gap-0.5 ${
                  discount.type === 'percent'
                    ? 'bg-[#0F3D2E] text-white'
                    : 'text-[#6B726F] hover:text-[#0F3D2E]'
                }`}
              >
                <Percent className="w-3 h-3" />
                <span>%</span>
              </button>
            </div>
            <input
              type="number"
              min="0"
              step="1"
              value={discount.value || ''}
              onChange={(e) =>
                setDiscount((d) => ({
                  ...d,
                  value: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              placeholder="0"
              className="w-20 min-h-[36px] px-2.5 rounded-[8px] border border-[#0F3D2E]/15 bg-white font-mono-num font-semibold text-sm text-right text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
            />
          </div>
        </div>
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto max-h-[340px] lg:max-h-[400px] divide-y divide-[#0F3D2E]/10">
        {cart.length === 0 ? (
          <div className="py-14 px-5 text-center space-y-1.5">
            <p className="font-display italic text-xl text-[#6B726F]">{t(lang, 'emptyCart')}</p>
            <p className="text-xs text-[#98A19D]">{t(lang, 'emptyCartHint')}</p>
          </div>
        ) : (
          cart.map((item) => (
            <div key={item.id} className="px-5 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[#1E1E1E] truncate">{item.name}</div>
                <div className="text-xs text-[#6B726F] font-mono-num">
                  {item.weightLabel
                    ? `${item.weightLabel} · ${formatINR(item.unitPrice)}/${item.unit}`
                    : `${formatINR(item.unitPrice)} × ${item.quantity}`}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!item.isLoose && (
                  <div className="inline-flex items-center border border-[#0F3D2E]/15 rounded-full bg-[#FAF6EE]">
                    <button
                      type="button"
                      onClick={() => updateCartQty(item.id, -1)}
                      aria-label="Decrease quantity"
                      className="w-8 h-8 flex items-center justify-center text-[#0F3D2E] hover:bg-[#F4EEDF] rounded-l-full transition"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-7 text-center text-xs font-mono-num font-semibold text-[#1E1E1E]">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(item.id, 1)}
                      aria-label="Increase quantity"
                      className="w-8 h-8 flex items-center justify-center text-[#0F3D2E] hover:bg-[#F4EEDF] rounded-r-full transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <span className="w-16 text-right text-sm font-semibold font-mono-num text-[#0F3D2E]">
                  {formatINR(item.lineTotal)}
                </span>

                <button
                  type="button"
                  onClick={() => removeCartItem(item.id)}
                  aria-label="Cancel item"
                  className="w-8 h-8 flex items-center justify-center rounded-full text-[#98A19D] hover:text-[#D9694A] hover:bg-[#FBF0ED] transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Bill Totals Footer */}
      <div className="p-5 bg-[#FAF6EE] border-t border-[#0F3D2E]/12 space-y-3">
        <div className="space-y-1.5 text-sm">
          <div className="flex justify-between text-[#6B726F]">
            <span className="font-medium">{t(lang, 'subtotal')}</span>
            <span className="font-mono-num font-semibold text-[#1E1E1E]">{formatINR(subtotal)}</span>
          </div>
          {discountAmount > 0 && (
            <div className="flex justify-between text-[#D9694A] font-semibold">
              <span>
                {t(lang, 'discountApplied')} (
                {discount.type === 'percent' ? `${discount.value}%` : `₹${discount.value}`})
              </span>
              <span className="font-mono-num">-{formatINR(discountAmount)}</span>
            </div>
          )}
          {settings.gstPercent > 0 && (
            <div className="flex items-center justify-between text-[#6B726F]">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium">
                <input
                  type="checkbox"
                  checked={includeGst}
                  onChange={(e) => setIncludeGst(e.target.checked)}
                  className="w-4 h-4 rounded-[4px] border border-[#0F3D2E]/30 accent-[#0F3D2E]"
                />
                <span>
                  {t(lang, 'applyGst')} ({settings.gstPercent}%)
                </span>
              </label>
              <span className="font-mono-num font-semibold text-[#1E1E1E]">{formatINR(gstAmount)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-dashed border-[#C9A24B]/60">
          <span className="font-display font-bold text-xl text-[#0F3D2E]">
            {t(lang, 'grandTotal')}
          </span>
          <span className="font-mono-num font-bold text-2xl text-[#0F3D2E]">
            {formatINR(totalAmount)}
          </span>
        </div>

        <button
          type="button"
          disabled={cart.length === 0}
          onClick={() => setShowCheckout(true)}
          className="group w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-[12px] bg-[#0F3D2E] text-white font-mono-num font-semibold text-xs sm:text-sm uppercase tracking-[0.06em] shadow-[0_8px_18px_rgba(15,61,46,0.2)] hover:bg-[#164E3B] hover:scale-[1.01] disabled:opacity-40 disabled:pointer-events-none active:scale-[0.97] transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]"
        >
          <span>{t(lang, 'proceedToPay')}</span>
          <ArrowRight className="w-4 h-4 text-[#C9A24B] transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-0.5" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pb-24 lg:pb-8">
      {/* Quick-Glance Daily Sales Summary Widget */}
      <section
        aria-label="Daily sales summary"
        className="lg:col-span-12 rounded-[16px] border border-[#0F3D2E]/12 bg-white shadow-[0_6px_18px_rgba(15,61,46,0.04)] overflow-hidden"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-[#0F3D2E]/10">
          {/* Today's Revenue & Bill Count */}
          <div className="md:col-span-6 px-4 sm:px-5 py-3.5 grid grid-cols-2 gap-4 items-center">
            <div className="min-w-0">
              <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F] truncate">
                {t(lang, 'todayIncomeLabel')}
              </div>
              <div className="text-xl sm:text-2xl font-bold font-mono-num tabular-nums text-[#0F3D2E] mt-0.5 truncate">
                {formatINR(todaySummary.totalRevenue)}
              </div>
            </div>

            <div className="min-w-0 pl-4 border-l border-[#0F3D2E]/10 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F] truncate">
                  {t(lang, 'todayBills')}
                </div>
                <div className="text-xl sm:text-2xl font-bold font-mono-num tabular-nums text-[#0F3D2E] mt-0.5">
                  {todaySummary.billCount}
                </div>
              </div>
              {onOpenLedger && (
                <button
                  type="button"
                  onClick={onOpenLedger}
                  className="min-h-[40px] px-3 rounded-[10px] border border-[#0F3D2E]/12 bg-[#FAF6EE] hover:border-[#C9A24B] hover:bg-[#F4EEDF] text-[11px] font-mono-num font-semibold text-[#0F3D2E] whitespace-nowrap shrink-0 transition"
                >
                  {t(lang, 'tabLedger')} →
                </button>
              )}
            </div>
          </div>

          {/* Cash vs UPI Breakdown */}
          <div className="md:col-span-6 px-4 sm:px-5 py-3.5 bg-[#FAF6EE]/60 flex flex-col justify-center gap-2">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs font-mono-num tabular-nums">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0F3D2E] shrink-0" aria-hidden="true" />
                <span className="text-[#6B726F] font-medium">{t(lang, 'modeCash')}:</span>
                <span className="font-bold text-[#0F3D2E]">{formatINR(todaySummary.cashAmount)}</span>
                {todaySummary.cashAmount + todaySummary.upiAmount > 0 && (
                  <span className="text-[11px] text-[#6B726F]">({todaySummary.cashPercent}%)</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#C9A24B] shrink-0" aria-hidden="true" />
                <span className="text-[#6B726F] font-medium">UPI:</span>
                <span className="font-bold text-[#0F3D2E]">{formatINR(todaySummary.upiAmount)}</span>
                {todaySummary.cashAmount + todaySummary.upiAmount > 0 && (
                  <span className="text-[11px] text-[#6B726F]">({todaySummary.upiPercent}%)</span>
                )}
              </div>
            </div>

            <div
              className="h-2 w-full rounded-full bg-[#E8EFEA] overflow-hidden flex"
              role="img"
              aria-label={`Cash ${todaySummary.cashPercent} percent vs UPI ${todaySummary.upiPercent} percent`}
            >
              {todaySummary.cashAmount + todaySummary.upiAmount > 0 && (
                <>
                  <div
                    className="h-full bg-[#0F3D2E] transition-all duration-300"
                    style={{width: `${todaySummary.cashPercent}%`}}
                  />
                  <div
                    className="h-full bg-[#C9A24B] transition-all duration-300"
                    style={{width: `${todaySummary.upiPercent}%`}}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Left Catalog & Scanner Column */}
      <div className="lg:col-span-7 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={() => {
              unlockAudioContext();
              if (hasNativeAndroidScanner()) {
                triggerNativeAndroidScan();
                return;
              }
              setShowScanner(true);
            }}
            className="min-h-[48px] px-5 rounded-[10px] bg-[#0F3D2E] text-white font-mono-num font-semibold text-xs uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.16)] inline-flex items-center justify-center gap-2 hover:bg-[#164E3B] active:scale-[0.98] transition shrink-0 whitespace-nowrap"
          >
            <Camera className="w-4 h-4 text-[#C9A24B]" />
            <span>{lang === 'en' ? 'Scan' : t(lang, 'scanBarcode')}</span>
          </button>

          {/* Scanner Gun & Hand-Typed Barcode Input Box */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleBarcodeGunSubmit(barcodeInput);
            }}
            className="flex-1 flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Barcode className="w-4 h-4 text-[#0F3D2E] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={barcodeGunInputRef}
                type="text"
                inputMode="text"
                autoComplete="off"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="Scanner gun / Type barcode + Enter"
                aria-label="Barcode scanner gun or manual barcode input"
                className="w-full min-h-[48px] pl-10 pr-4 rounded-[10px] border border-[#C9A24B]/65 bg-[#FAF6EE] font-mono-num text-sm font-semibold text-[#0F3D2E] placeholder:text-[#6B726F] placeholder:font-sans placeholder:font-normal focus:outline-none focus:border-[#0F3D2E] focus:bg-white focus:ring-2 focus:ring-[#C9A24B]/25 transition"
              />
            </div>
            <button
              type="submit"
              disabled={!barcodeInput.trim()}
              className="min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white hover:bg-[#F4EEDF] disabled:opacity-45 text-[#0F3D2E] font-mono-num font-semibold text-xs uppercase tracking-[0.04em] transition shrink-0"
            >
              Add
            </button>
          </form>
        </div>

        {barcodeNotice && (
          <div
            className={`flex items-center justify-between gap-2 px-3.5 py-2 rounded-[10px] border text-xs font-mono-num font-semibold ${
              barcodeNotice.kind === 'success'
                ? 'border-[#0F3D2E]/20 bg-[#E8EFEA] text-[#0F3D2E]'
                : barcodeNotice.kind === 'error'
                ? 'border-[#D9694A]/35 bg-[#FBF0ED] text-[#D9694A]'
                : 'border-[#C9A24B]/50 bg-[#F4EEDF] text-[#0F3D2E]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {barcodeNotice.kind === 'error' ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">{barcodeNotice.text}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {barcodeNotice.kind === 'error' && (
                <button
                  type="button"
                  onClick={() => setShowScanner(true)}
                  className="px-2 py-0.5 rounded-[6px] border border-[#0F3D2E]/20 bg-white text-[11px] text-[#0F3D2E] hover:bg-[#FAF6EE]"
                >
                  Photo / Manual
                </button>
              )}
              <button
                type="button"
                onClick={() => setBarcodeNotice(null)}
                aria-label="Dismiss barcode notice"
                className="text-current hover:opacity-70 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Product Search & Voice Search */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6B726F] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                const q = searchQuery.trim();
                if (!q) return;
                const exactBarcode = findProductByBarcode(products, q);
                if (exactBarcode) {
                  e.preventDefault();
                  unlockAudioContext();
                  triggerScanFeedback();
                  if (exactBarcode.isLoose) {
                    setLooseProduct(exactBarcode);
                  } else {
                    addPackagedToCart(exactBarcode);
                  }
                  setSearchQuery('');
                }
              }}
              placeholder={t(lang, 'searchPlaceholder')}
              className="w-full min-h-[46px] pl-10 pr-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20 transition"
            />
          </div>
          <VoiceMicButton lang={lang} onTranscript={(txt) => setSearchQuery(txt)} />
        </div>

        {/* Quick Assist Voice Bill Ribbon */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleVoiceOrQuickOrder(quickOrderText);
          }}
          className="p-3.5 rounded-[14px] border border-[#C9A24B]/35 bg-[#F4EEDF] space-y-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[200px] relative">
              <Sparkles className="w-3.5 h-3.5 text-[#C9A24B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quickOrderText}
                onChange={(e) => setQuickOrderText(e.target.value)}
                placeholder="Voice/Quick Bill: e.g. 2 kg Sugar, 1 Maggi, अर्धा किलो तांदूळ"
                className="w-full min-h-[42px] pl-8 pr-3 rounded-[10px] border border-[#0F3D2E]/12 bg-white text-xs sm:text-sm font-medium text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>
            <VoiceMicButton
              lang={lang}
              compact={false}
              label="Voice Bill"
              onTranscript={(txt) => {
                setQuickOrderText(txt);
                void handleVoiceOrQuickOrder(txt);
              }}
            />
            <button
              type="submit"
              disabled={voiceOrderLoading || !quickOrderText.trim()}
              className="min-h-[44px] px-4 rounded-[10px] bg-[#0F3D2E] text-white text-xs font-mono-num font-semibold uppercase hover:bg-[#164E3B] disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap transition"
            >
              {voiceOrderLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>+ Add All</span>
            </button>
          </div>
          {voiceOrderNotice && (
            <div
              className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-[8px] border text-xs font-mono-num font-medium ${
                voiceOrderNotice.kind === 'success'
                  ? 'border-[#0F3D2E]/20 bg-[#E8EFEA] text-[#0F3D2E]'
                  : 'border-[#D9694A]/35 bg-[#FBF0ED] text-[#D9694A]'
              }`}
            >
              <span>{voiceOrderNotice.text}</span>
              <button
                type="button"
                onClick={() => setVoiceOrderNotice(null)}
                aria-label="Dismiss order notice"
                className="text-[#0F3D2E] hover:text-[#D9694A]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </form>

        {/* Loose Items Box */}
        {looseItems.length > 0 && (
          <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#0F3D2E]/10 pb-3">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-[#0F3D2E]" />
                <h2 className="font-display font-bold text-xl text-[#0F3D2E]">
                  {t(lang, 'looseItemsTitle')}
                </h2>
              </div>
              <span className="px-3 py-0.5 rounded-full bg-[#F4EEDF] border border-[#C9A24B]/35 text-[11px] font-mono-num font-medium text-[#0F3D2E]">
                Tap for weight
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {looseItems.map((item) => {
                const stockState = getStockStatus(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLooseProduct(item)}
                    className="p-3 rounded-[14px] border border-[#0F3D2E]/10 bg-[#FAF6EE] hover:border-[#C9A24B] hover:bg-white hover:shadow-[0_6px_16px_rgba(15,61,46,0.06)] text-left flex items-center gap-3 transition-all active:scale-[0.98]"
                  >
                    <ProductThumb product={item} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[#1E1E1E] truncate">
                        {lang === 'mr' && item.nameMr ? item.nameMr : item.name}
                      </div>
                      <div className="text-xs font-semibold font-mono-num text-[#0F3D2E]">
                        {formatINR(item.price)}/{item.unit}
                      </div>
                      <div
                        className={`text-[11px] font-mono-num ${
                          stockState === 'ok' ? 'text-[#6B726F]' : 'text-[#D9694A] font-semibold'
                        }`}
                      >
                        {item.stockQty} {item.unit} left
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Packaged / Catalog Products */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="font-display font-bold text-xl text-[#0F3D2E]">
              {t(lang, 'packagedItemsTitle')}
            </h2>
            <span className="px-3 py-0.5 rounded-full border border-[#0F3D2E]/12 bg-white text-xs text-[#6B726F] font-mono-num font-medium">
              {packagedItems.length} {t(lang, 'itemsCount')}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {packagedItems.map((item) => {
              const exp = getExpiryStatus(item.expiryDate);
              const stockState = getStockStatus(item);
              const hasWarning =
                exp.state === 'expired' ||
                exp.state === 'soon' ||
                stockState === 'out' ||
                stockState === 'low';

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => addPackagedToCart(item)}
                  className="min-h-[88px] p-4 rounded-[16px] border border-[#0F3D2E]/12 bg-white shadow-[0_6px_18px_rgba(15,61,46,0.04)] hover:border-[#C9A24B] hover:shadow-[0_12px_24px_rgba(15,61,46,0.08)] hover:-translate-y-0.5 text-left flex items-center gap-3.5 transition-all active:scale-[0.98]"
                >
                  <ProductThumb product={item} size="md" />

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm font-semibold text-[#1E1E1E] truncate">
                      {lang === 'mr' && item.nameMr ? item.nameMr : item.name}
                    </div>
                    <div className="text-xs text-[#6B726F] font-mono-num flex flex-wrap items-center gap-1.5">
                      <span>
                        {t(lang, 'stockLeftPrefix')} {item.stockQty} {item.unit}
                      </span>
                      {item.expiryDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {t(lang, 'expPrefix')} {item.expiryDate}
                          </span>
                        </>
                      )}
                    </div>
                    {hasWarning && (
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FBF0ED] border border-[#D9694A]/25 text-[11px] font-mono-num font-medium text-[#D9694A]">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>
                          {exp.state === 'expired'
                            ? t(lang, 'expiredLabel')
                            : exp.state === 'soon'
                            ? `${t(lang, 'expiringSoonLabel')} (${exp.daysLeft}d)`
                            : stockState === 'out'
                            ? t(lang, 'outOfStockLabel')
                            : t(lang, 'lowStockLabel')}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="text-base font-bold font-mono-num text-[#0F3D2E]">
                      {formatINR(item.price)}
                    </div>
                    <div className="inline-block mt-1 px-2.5 py-0.5 rounded-full bg-[#E8EFEA] text-[11px] font-mono-num text-[#0F3D2E] font-semibold">
                      + Add
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Desktop Right Column Sticky Cart */}
      <div className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20">
        {renderCartPanel()}
      </div>

      {/* Mobile Compact Sticky Cart Bar */}
      {cart.length > 0 && !mobileCartOpen && (
        <div className="lg:hidden fixed bottom-[66px] left-0 right-0 z-30 px-3 pb-2 pointer-events-none">
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="pointer-events-auto w-full min-h-[52px] px-4 py-2.5 rounded-[14px] border border-[#C9A24B]/50 bg-[#0F3D2E] text-white shadow-[0_10px_28px_rgba(15,61,46,0.28)] flex items-center justify-between transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.98]"
          >
            <div className="flex items-center gap-2.5">
              <ShoppingCart className="w-4 h-4 text-[#C9A24B]" />
              <span className="text-xs font-mono-num font-semibold uppercase">
                {cart.length} {t(lang, 'itemsCount')}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="font-mono-num font-bold text-base">{formatINR(totalAmount)}</span>
              <span className="px-2.5 py-1 rounded-full bg-[#C9A24B] text-[#0F3D2E] text-[11px] font-mono-num font-bold uppercase">
                {t(lang, 'proceedToPay')} →
              </span>
            </div>
          </button>
        </div>
      )}

      {/* Mobile Cart Sheet */}
      {mobileCartOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex items-end bg-[#0F3D2E]/50 backdrop-blur-sm">
          <div className="w-full max-h-[90vh] overflow-y-auto rounded-t-[22px] bg-white border-t border-[#0F3D2E]/15 shadow-[0_-16px_40px_rgba(15,61,46,0.18)]">
            <div className="flex justify-end px-4 pt-3 pb-2 bg-[#FAF6EE] border-b border-[#0F3D2E]/12">
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="min-h-[36px] px-3.5 rounded-full border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold text-[#0F3D2E]"
              >
                Close
              </button>
            </div>
            {renderCartPanel()}
          </div>
        </div>
      )}

      {showScanner && (
        <BarcodeScannerModal
          lang={lang}
          category={settings.category}
          products={products}
          onClose={() => setShowScanner(false)}
          onAddExistingToCart={addPackagedToCart}
          onSaveNewProductAndAdd={(newProd) => {
            onAddNewProduct(newProd);
            addPackagedToCart(newProd);
          }}
        />
      )}

      {/* Unknown Barcode Quick-Learn Modal (from Scanner Gun / Hand-Typed Box) */}
      {unknownBarcodeForm && (() => {
        const encodedUnknown = encodeBarcode(unknownBarcodeForm.code);
        return (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
            <div className="w-full sm:max-w-md bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.22)] overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
                <div>
                  <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                    New Item Barcode
                  </h3>
                  <p className="text-xs font-mono-num text-[#6B726F]">
                    Save once — adds directly next time
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    unknownLookupCodeRef.current = '';
                    setUnknownBarcodeForm(null);
                    setTimeout(() => barcodeGunInputRef.current?.focus(), 20);
                  }}
                  aria-label="Close new item form"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveUnknownBarcodeItem} className="p-5 space-y-4">
                {encodedUnknown && (
                  <div className="p-3 rounded-[12px] border border-[#C9A24B]/50 bg-[#FAF6EE] flex flex-col items-center">
                    <div className="w-full max-w-[220px] px-3 py-1.5 rounded-[8px] bg-white border border-[#0F3D2E]/12 flex flex-col items-center">
                      <svg
                        viewBox={`0 0 ${encodedUnknown.totalModules + 12} 40`}
                        className="w-full h-10 block"
                        preserveAspectRatio="none"
                        shapeRendering="crispEdges"
                      >
                        {encodedUnknown.runs.map((run, idx) => (
                          <rect
                            key={`${run.x}-${idx}`}
                            x={run.x + 6}
                            y={1}
                            width={run.w}
                            height={run.guard ? 38 : 33}
                            fill="#111413"
                          />
                        ))}
                      </svg>
                      <span className="mt-1 font-mono-num text-xs font-bold tracking-[0.14em] text-[#0F3D2E]">
                        {unknownBarcodeForm.code}
                      </span>
                    </div>
                  </div>
                )}

                {unknownBarcodeForm.lookingUp && (
                  <div className="flex items-center justify-center gap-2 text-xs font-mono-num text-[#6B726F]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C9A24B]" />
                    <span>{t(lang, 'searchingOnline')}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Item Name
                  </label>
                  <input
                    ref={unknownNameInputRef}
                    type="text"
                    required
                    value={unknownBarcodeForm.name}
                    onChange={(e) => {
                      unknownNameEditedRef.current = true;
                      const val = e.target.value;
                      setUnknownBarcodeForm((prev) => (prev ? {...prev, name: val} : prev));
                    }}
                    placeholder="e.g. Parle-G Biscuit 100g"
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    Price (₹)
                  </label>
                  <input
                    ref={unknownPriceInputRef}
                    type="number"
                    required
                    min="0.5"
                    step="0.5"
                    value={unknownBarcodeForm.price}
                    onChange={(e) => {
                      const val = e.target.value;
                      setUnknownBarcodeForm((prev) => (prev ? {...prev, price: val} : prev));
                    }}
                    placeholder="0.00"
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF]/50 font-mono-num font-semibold text-sm text-[#0F3D2E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>

                <div className="flex gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      unknownLookupCodeRef.current = '';
                      setUnknownBarcodeForm(null);
                      setTimeout(() => barcodeGunInputRef.current?.focus(), 20);
                    }}
                    className="min-h-[46px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold uppercase text-[#6B726F] hover:text-[#0F3D2E] transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 min-h-[46px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
                  >
                    Save + add to bill
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {looseProduct && (
        <LooseItemModal
          lang={lang}
          product={looseProduct}
          onClose={() => setLooseProduct(null)}
          onAddWeight={addLooseToCart}
        />
      )}

      {showCheckout && (
        <CheckoutModal
          lang={lang}
          uid={uid}
          settings={settings}
          customers={customers}
          items={cart}
          subtotal={subtotal}
          discountType={discount.type}
          discountValue={discount.value}
          discountAmount={discountAmount}
          gstPercent={effectiveGstPercent}
          gstAmount={gstAmount}
          totalAmount={totalAmount}
          billNumber={billNumber}
          onUpdateUpiId={onUpdateUpiId}
          onCompleteBill={handleBillFinished}
          onClose={() => setShowCheckout(false)}
        />
      )}
    </div>
  );
};
