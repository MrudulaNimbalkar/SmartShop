import React, {useEffect, useMemo, useRef, useState} from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Download,
  FileText,
  Landmark,
  MessageCircle,
  Printer,
  QrCode,
  Banknote,
  BookOpenCheck,
  SlidersHorizontal,
  Split,
  Trash2,
  Upload,
  X,
  AlertCircle,
  WifiOff,
} from 'lucide-react';
import {t} from '../i18n/translations';
import {
  BillRecord,
  CartItem,
  Language,
  PaymentMode,
  PaymentSplit,
  ShopSettings,
  UdharCustomer,
} from '../types';
import {
  buildUpiUri,
  downloadBlobFile,
  formatINR,
  generateBillPdf,
  printThermalReceipt,
  sendUdharMessageOnly,
  shareBillOnWhatsApp,
  shareUdharOnWhatsApp,
} from '../utils/billing';
import {enqueueWhatsAppPdf} from '../utils/whatsappQueue';
import {
  readUpiQrPrefs,
  resizeQrImageFile,
  saveUpiQrPrefs,
  UpiQrMode,
  UpiQrPreferences,
} from '../utils/upiQrPrefs';
import {VoiceMicButton} from './VoiceMicButton';

interface CheckoutModalProps {
  lang: Language;
  uid?: string;
  settings: ShopSettings;
  customers?: UdharCustomer[];
  items: CartItem[];
  subtotal: number;
  discountType: 'flat' | 'percent';
  discountValue: number;
  discountAmount: number;
  gstPercent: number;
  gstAmount: number;
  totalAmount: number;
  billNumber: string;
  onUpdateUpiId: (upiId: string) => void;
  onCompleteBill: (bill: BillRecord) => void;
  onClose: () => void;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  lang,
  uid = '',
  settings,
  customers = [],
  items,
  subtotal,
  discountType,
  discountValue,
  discountAmount,
  gstPercent,
  gstAmount,
  totalAmount,
  billNumber,
  onUpdateUpiId,
  onCompleteBill,
  onClose,
}) => {
  const billIdRef = useRef(`bill-${Date.now()}`);
  const createdAtRef = useRef(new Date().toISOString());
  const pendingRecordRef = useRef<BillRecord | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const onCompleteBillRef = useRef(onCompleteBill);
  onCompleteBillRef.current = onCompleteBill;

  const [paymentMode, setPaymentMode] = useState<PaymentMode>('upi');
  const [splitCash, setSplitCash] = useState<string>('');
  const [splitUpi, setSplitUpi] = useState<string>('');
  const [splitBank, setSplitBank] = useState<string>('');
  const [splitUdhar, setSplitUdhar] = useState<string>('');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [quickUpi, setQuickUpi] = useState(settings.upiId);
  const [qrPrefs, setQrPrefs] = useState<UpiQrPreferences>(() =>
    readUpiQrPrefs(uid, settings.category)
  );
  const [showQrCustomizer, setShowQrCustomizer] = useState(false);
  const [draftQrMode, setDraftQrMode] = useState<UpiQrMode>(() => qrPrefs.mode);
  const [draftMerchantName, setDraftMerchantName] = useState(() => qrPrefs.merchantName);
  const [draftUploadedQr, setDraftUploadedQr] = useState(() => qrPrefs.customQrDataUrl);
  const [qrUploadError, setQrUploadError] = useState('');
  const [qrSavedFeedback, setQrSavedFeedback] = useState('');
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  const [billCompleted, setBillCompleted] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [shareStatus, setShareStatus] = useState<{
    kind: 'success' | 'offline';
    text: string;
  } | null>(null);

  const activeUpiId = settings.upiId || quickUpi.trim();
  const effectiveMerchantName = qrPrefs.merchantName.trim() || settings.shopName;
  const usingUploadedQr = qrPrefs.mode === 'uploaded' && Boolean(qrPrefs.customQrDataUrl);

  useEffect(() => {
    const loaded = readUpiQrPrefs(uid, settings.category);
    setQrPrefs(loaded);
    setDraftQrMode(loaded.mode);
    setDraftMerchantName(loaded.merchantName);
    setDraftUploadedQr(loaded.customQrDataUrl);
  }, [uid, settings.category]);

  useEffect(() => {
    setQuickUpi(settings.upiId);
  }, [settings.upiId]);

  const flushPendingCompletion = () => {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    if (pendingRecordRef.current) {
      const recordToFlush = pendingRecordRef.current;
      pendingRecordRef.current = null;
      onCompleteBillRef.current(recordToFlush);
    }
  };

  useEffect(() => {
    return () => {
      flushPendingCompletion();
    };
  }, []);

  const parsedSplit: PaymentSplit = useMemo(() => {
    return {
      cash: Math.max(0, Number(splitCash) || 0),
      upi: Math.max(0, Number(splitUpi) || 0),
      bank: Math.max(0, Number(splitBank) || 0),
      udhar: Math.max(0, Number(splitUdhar) || 0),
    };
  }, [splitCash, splitUpi, splitBank, splitUdhar]);

  const splitSum = Number(
    (parsedSplit.cash + parsedSplit.upi + parsedSplit.bank + parsedSplit.udhar).toFixed(2)
  );
  const splitRemaining = Number((totalAmount - splitSum).toFixed(2));
  const upiQrAmount =
    paymentMode === 'upi' ? totalAmount : paymentMode === 'split' ? parsedSplit.upi : 0;
  const cashDueAmount =
    paymentMode === 'cash' ? totalAmount : paymentMode === 'split' ? parsedSplit.cash : 0;

  const hasCashInput = cashReceived.trim() !== '';
  const parsedCashReceived = Math.max(0, Number(cashReceived) || 0);
  const changeToReturn = Number(Math.max(0, parsedCashReceived - cashDueAmount).toFixed(2));
  const cashShortAmount = Number(Math.max(0, cashDueAmount - parsedCashReceived).toFixed(2));

  const FAST_CASH_DENOMINATIONS = [100, 200, 500, 2000] as const;

  const savedCustomerChips = useMemo(
    () => customers.filter((c) => Boolean(c.phone?.trim())).slice(0, 6),
    [customers]
  );

  useEffect(() => {
    let cancelled = false;
    if (activeUpiId && upiQrAmount > 0) {
      const uri = buildUpiUri({
        upiId: activeUpiId,
        shopName: effectiveMerchantName,
        amount: upiQrAmount,
        billNumber,
      });
      QRCode.toDataURL(uri, {
        width: 220,
        margin: 2,
        color: {dark: '#0F3D2E', light: '#ffffff'},
      })
        .then((url) => {
          if (!cancelled) setQrDataUrl(url);
        })
        .catch(() => {
          if (!cancelled) setQrDataUrl('');
        });
    } else {
      setQrDataUrl('');
    }
    return () => {
      cancelled = true;
    };
  }, [activeUpiId, effectiveMerchantName, upiQrAmount, billNumber]);

  const handleQrImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQrUploadError('');
    try {
      const dataUrl = await resizeQrImageFile(file);
      setDraftUploadedQr(dataUrl);
      setDraftQrMode('uploaded');
    } catch (err) {
      setQrUploadError(
        err instanceof Error ? err.message : 'Unable to process selected QR image.'
      );
    }
  };

  const handleApplyQrSettings = () => {
    setQrUploadError('');
    const cleanMerchant = draftMerchantName.trim();

    if (draftQrMode === 'uploaded') {
      if (!draftUploadedQr) {
        setQrUploadError('Please upload a shop QR image first.');
        return;
      }
      const nextPrefs: UpiQrPreferences = {
        mode: 'uploaded',
        merchantName: cleanMerchant,
        customQrDataUrl: draftUploadedQr,
      };
      const savedOk = saveUpiQrPrefs(uid, settings.category, nextPrefs);
      if (!savedOk) {
        setQrUploadError('Uploaded QR image is too large to save locally. Try a smaller image.');
        return;
      }
      setQrPrefs(nextPrefs);
      setShowQrCustomizer(false);
      setQrSavedFeedback('Uploaded shop QR applied.');
      window.setTimeout(() => setQrSavedFeedback(''), 2500);
      return;
    }

    const cleanUpi = quickUpi.trim();
    if (!cleanUpi) {
      setQrUploadError('Please enter a UPI ID (e.g. yourshop@okaxis).');
      return;
    }
    if (cleanUpi !== settings.upiId) {
      onUpdateUpiId(cleanUpi);
    }
    const nextPrefs: UpiQrPreferences = {
      mode: 'generated',
      merchantName: cleanMerchant,
      customQrDataUrl: draftUploadedQr,
    };
    saveUpiQrPrefs(uid, settings.category, nextPrefs);
    setQrPrefs(nextPrefs);
    setShowQrCustomizer(false);
    setQrSavedFeedback('Custom UPI QR generated.');
    window.setTimeout(() => setQrSavedFeedback(''), 2500);
  };

  const handleDownloadCustomQr = () => {
    const src = usingUploadedQr ? qrPrefs.customQrDataUrl : qrDataUrl;
    if (!src) return;
    const img = new Image();
    img.onload = () => {
      const width = 420;
      const height = 500;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#FAF6EE';
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = '#0F3D2E';
      ctx.fillRect(0, 0, width, 86);

      ctx.fillStyle = '#C9A24B';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('SCAN & PAY VIA UPI', width / 2, 30);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(effectiveMerchantName.slice(0, 28), width / 2, 62);

      const qrBoxSize = 276;
      const qrBoxX = (width - qrBoxSize) / 2;
      const qrBoxY = 112;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);
      ctx.strokeStyle = '#C9A24B';
      ctx.lineWidth = 3;
      ctx.strokeRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize);

      const pad = 16;
      ctx.drawImage(img, qrBoxX + pad, qrBoxY + pad, qrBoxSize - pad * 2, qrBoxSize - pad * 2);

      ctx.fillStyle = '#0F3D2E';
      ctx.font = 'bold 20px monospace';
      ctx.fillText(formatINR(upiQrAmount), width / 2, 428);

      ctx.fillStyle = '#6B726F';
      ctx.font = '14px monospace';
      ctx.fillText(
        usingUploadedQr ? 'Custom Shop QR' : activeUpiId,
        width / 2,
        458
      );

      canvas.toBlob((blob) => {
        if (!blob) return;
        const slug = effectiveMerchantName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'shop';
        downloadBlobFile(blob, `upi-qr-${slug}.png`);
      }, 'image/png');
    };
    img.src = src;
  };

  const fillRemainingInto = (target: 'cash' | 'upi' | 'bank' | 'udhar') => {
    const others =
      (target === 'cash' ? 0 : parsedSplit.cash) +
      (target === 'upi' ? 0 : parsedSplit.upi) +
      (target === 'bank' ? 0 : parsedSplit.bank) +
      (target === 'udhar' ? 0 : parsedSplit.udhar);
    const rem = Math.max(0, Number((totalAmount - others).toFixed(2)));
    const val = rem > 0 ? String(rem) : '';
    if (target === 'cash') setSplitCash(val);
    if (target === 'upi') setSplitUpi(val);
    if (target === 'bank') setSplitBank(val);
    if (target === 'udhar') setSplitUdhar(val);
    setErrorMsg('');
  };

  const buildBillObject = (): BillRecord => ({
    id: billIdRef.current,
    billNumber,
    createdAt: createdAtRef.current,
    items,
    subtotal,
    discountType,
    discountValue,
    discountAmount,
    gstPercent,
    gstAmount,
    totalAmount,
    paymentMode,
    ...(paymentMode === 'split' ? {paymentSplit: parsedSplit} : {}),
    customerName: customerName.trim() || undefined,
    customerPhone: customerPhone.replace(/\D/g, '') || undefined,
    status: 'completed',
  });

  const validateBeforeSave = (): string | null => {
    if (paymentMode === 'udhar' && !customerName.trim()) {
      return 'Please speak or enter customer name for Udhar.';
    }
    if (paymentMode === 'split') {
      if (Math.abs(splitRemaining) > 0.05) {
        return `Split payments must total ${formatINR(totalAmount)} (Remaining: ${formatINR(splitRemaining)}).`;
      }
      if (parsedSplit.udhar > 0 && !customerName.trim()) {
        return 'Please enter customer name since part of this split bill is on Udhar.';
      }
    }
    return null;
  };

  const handleCustomerNameChange = (nextName: string) => {
    setCustomerName(nextName);
    if (!customerPhone.trim() && nextName.trim()) {
      const matched = customers.find(
        (c) => c.name.trim().toLowerCase() === nextName.trim().toLowerCase() && Boolean(c.phone?.trim())
      );
      if (matched) {
        setCustomerPhone(matched.phone);
      }
    }
  };

  const buildProjectedUdharCustomer = (record: BillRecord): UdharCustomer => {
    const cleanPhone = customerPhone.replace(/\D/g, '').slice(-10);
    const trimmedName = (record.customerName || customerName || 'Customer').trim();
    const existing = customers.find(
      (c) =>
        (cleanPhone && c.phone === cleanPhone) ||
        c.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    const udharAmount =
      record.paymentMode === 'udhar'
        ? record.totalAmount
        : record.paymentMode === 'split'
        ? Math.max(0, Number(record.paymentSplit?.udhar) || 0)
        : 0;
    const itemsSummary = record.items
      .map((i) => `${i.name} (${i.weightLabel || `${i.quantity} ${i.unit}`})`)
      .join(', ');
    const tx = {
      id: `utx-preview-${Date.now()}`,
      createdAt: record.createdAt,
      type: 'credit_given' as const,
      amount: udharAmount,
      note: `Bill ${record.billNumber}: ${itemsSummary}`,
      billNumber: record.billNumber,
    };
    if (existing) {
      const nextCredit = Number((existing.totalCredit + udharAmount).toFixed(2));
      return {
        ...existing,
        phone: cleanPhone || existing.phone,
        totalCredit: nextCredit,
        balanceDue: Number((nextCredit - existing.totalPaid).toFixed(2)),
        updatedAt: record.createdAt,
        history: [tx, ...existing.history],
      };
    }
    return {
      id: `udh-preview-${Date.now()}`,
      name: trimmedName,
      phone: cleanPhone,
      totalCredit: udharAmount,
      totalPaid: 0,
      balanceDue: udharAmount,
      updatedAt: record.createdAt,
      history: [tx],
    };
  };

  const handleSaveBill = () => {
    if (billCompleted) return;
    const validationErr = validateBeforeSave();
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }
    setErrorMsg('');
    const record = buildBillObject();
    pendingRecordRef.current = record;
    setBillCompleted(true);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finishDelayMs = prefersReducedMotion ? 120 : 760;

    finishTimerRef.current = window.setTimeout(() => {
      flushPendingCompletion();
    }, finishDelayMs);
  };

  const handleDownloadPdf = () => {
    const record = buildBillObject();
    const {blob, filename} = generateBillPdf(record, settings, lang);
    downloadBlobFile(blob, filename);
    setShareStatus({kind: 'success', text: `PDF downloaded: ${filename}`});
  };

  const handlePrintThermal = () => {
    const record = buildBillObject();
    const ok = printThermalReceipt(record, settings);
    if (ok) {
      setShareStatus({kind: 'success', text: '80mm thermal print dialog opened.'});
    }
  };

  const triggerWhatsAppForRecord = async (
    record: BillRecord,
    udharMode: 'message' | 'pdf' = 'pdf'
  ) => {
    const cleanPhone = customerPhone.replace(/\D/g, '');
    const isUdharBill =
      record.paymentMode === 'udhar' ||
      (record.paymentMode === 'split' && (record.paymentSplit?.udhar || 0) > 0);

    if (isUdharBill && record.customerName) {
      const projected = buildProjectedUdharCustomer(record);
      const targetPhone =
        cleanPhone.length >= 10 ? cleanPhone.slice(-10) : projected.phone || '';

      if (udharMode === 'message') {
        if (targetPhone.length < 10) {
          setErrorMsg(
            'Enter customer\'s 10-digit WhatsApp number to send their itemized Udhar message directly.'
          );
          return;
        }
        setErrorMsg('');
        const res = sendUdharMessageOnly(projected, settings, targetPhone, [record]);
        if (res.method === 'queued-offline') {
          if (uid) {
            enqueueWhatsAppPdf({
              uid,
              category: settings.category,
              kind: 'udhar',
              customerId: projected.id,
              customerName: projected.name,
              customerPhone: targetPhone,
              amount: projected.balanceDue,
              filename: res.filename,
              messageText: res.messageText,
            });
          }
          setShareStatus({
            kind: 'offline',
            text: `Offline: Udhar message queued for +91 ${targetPhone}.`,
          });
        } else {
          setShareStatus({
            kind: 'success',
            text: `WhatsApp chat opened directly for +91 ${targetPhone} with itemized Udhar message.`,
          });
        }
        return;
      }

      const res = await shareUdharOnWhatsApp(projected, settings, targetPhone, [record]);

      if (res.method === 'queued-offline') {
        if (uid) {
          enqueueWhatsAppPdf({
            uid,
            category: settings.category,
            kind: 'udhar',
            customerId: projected.id,
            customerName: projected.name,
            customerPhone: targetPhone,
            amount: projected.balanceDue,
            filename: res.filename,
            messageText: res.messageText,
          });
        }
        setShareStatus({
          kind: 'offline',
          text: `Offline: ${res.filename} downloaded & queued for WhatsApp. Tap Send when internet is back.`,
        });
      } else if (res.method === 'native-share') {
        setShareStatus({
          kind: 'success',
          text: `Actual PDF (${res.filename}) ready in Share Sheet — pick WhatsApp & select ${projected.name}.`,
        });
      } else if (res.method === 'whatsapp-web') {
        setShareStatus({
          kind: 'success',
          text: targetPhone
            ? `PDF (${res.filename}) downloaded & WhatsApp chat opened for +91 ${targetPhone} — attach PDF in chat.`
            : `PDF (${res.filename}) downloaded & WhatsApp opened — pick customer & attach PDF.`,
        });
      }
      return;
    }

    const res = await shareBillOnWhatsApp(record, settings, cleanPhone, lang);
    if (res.method === 'queued-offline') {
      if (uid) {
        enqueueWhatsAppPdf({
          uid,
          category: settings.category,
          kind: 'bill',
          bill: record,
          customerName: record.customerName || 'Customer',
          customerPhone: cleanPhone,
          amount: record.totalAmount,
          filename: res.filename,
          messageText: res.messageText,
        });
      }
      setShareStatus({
        kind: 'offline',
        text: `Offline: ${res.filename} downloaded & queued for WhatsApp. Tap Send when internet is back.`,
      });
    } else if (res.method === 'native-share') {
      setShareStatus({
        kind: 'success',
        text: `PDF (${res.filename}) ready in Share Sheet — pick WhatsApp to attach & send.`,
      });
    } else if (res.method === 'whatsapp-web') {
      setShareStatus({
        kind: 'success',
        text: cleanPhone
          ? `PDF (${res.filename}) downloaded & WhatsApp opened for +91 ${cleanPhone}. Attach the downloaded PDF in chat.`
          : `PDF (${res.filename}) downloaded & WhatsApp opened. Pick any customer & attach the PDF.`,
      });
    }
  };

  const handleWhatsAppShare = async (udharMode: 'message' | 'pdf' = 'pdf') => {
    const record = buildBillObject();
    await triggerWhatsAppForRecord(record, udharMode);
  };

  const handleSaveAndSendUdhar = (mode: 'message' | 'pdf') => {
    if (billCompleted) return;
    const validationErr = validateBeforeSave();
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }
    const cleanPhone = customerPhone.replace(/\D/g, '');
    if (mode === 'message' && cleanPhone.length < 10) {
      setErrorMsg(
        'Enter customer\'s 10-digit WhatsApp number to send the itemized Udhar message directly (saved automatically for future bills), or tap Save Udhar Bill.'
      );
      return;
    }
    if (mode === 'pdf' && cleanPhone.length > 0 && cleanPhone.length < 10) {
      setErrorMsg('Enter a valid 10-digit WhatsApp number (or leave blank to pick in Share Sheet).');
      return;
    }
    setErrorMsg('');
    const record = buildBillObject();
    void triggerWhatsAppForRecord(record, mode);
    pendingRecordRef.current = record;
    setBillCompleted(true);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finishDelayMs = prefersReducedMotion ? 120 : 760;

    finishTimerRef.current = window.setTimeout(() => {
      flushPendingCompletion();
    }, finishDelayMs);
  };

  const requiresCustomerName =
    paymentMode === 'udhar' || (paymentMode === 'split' && parsedSplit.udhar > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] max-h-[94vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#0F3D2E]">
              {t(lang, 'checkoutTitle')}
            </h2>
            <p className="text-xs text-[#6B726F] font-mono-num">
              {billNumber} · {items.length} {t(lang, 'itemsCount')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full border border-[#0F3D2E]/12 bg-white text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Forest & Gold Payable Summary */}
          <div className="flex items-center justify-between p-4 rounded-[16px] border border-[#C9A24B]/40 bg-[#0F3D2E] text-white shadow-[0_8px_20px_rgba(15,61,46,0.16)]">
            <div>
              <div className="text-[11px] font-mono-num uppercase tracking-[0.08em] text-[#C9A24B]">
                {t(lang, 'grandTotal')}
              </div>
              <div className="text-2xl sm:text-3xl font-bold font-mono-num">
                {formatINR(totalAmount)}
              </div>
            </div>
            <div className="text-right text-xs text-white/80 font-mono-num space-y-0.5">
              <div>
                {t(lang, 'subtotal')}: {formatINR(subtotal)}
              </div>
              {discountAmount > 0 && (
                <div className="text-[#C9A24B] font-semibold">
                  {t(lang, 'discountApplied')}: -{formatINR(discountAmount)}
                </div>
              )}
              {gstAmount > 0 && (
                <div>
                  {t(lang, 'gstLabel')} ({gstPercent}%): {formatINR(gstAmount)}
                </div>
              )}
            </div>
          </div>

          {/* 5 Payment Modes: UPI, Cash, Bank, Udhar, Split */}
          <div>
            <p className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#0F3D2E] mb-2">
              {t(lang, 'paymentMode')}
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {[
                {id: 'upi' as PaymentMode, label: t(lang, 'modeUpi'), icon: QrCode},
                {id: 'cash' as PaymentMode, label: t(lang, 'modeCash'), icon: Banknote},
                {id: 'bank' as PaymentMode, label: t(lang, 'modeBank'), icon: Landmark},
                {id: 'udhar' as PaymentMode, label: t(lang, 'modeUdhar'), icon: BookOpenCheck},
                {id: 'split' as PaymentMode, label: 'Split', icon: Split},
              ].map(({id, label, icon: Icon}) => {
                const active = paymentMode === id;
                const isUdhar = id === 'udhar';
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setPaymentMode(id);
                      if (id === 'split' && splitSum === 0) {
                        setSplitCash(String(Math.floor(totalAmount / 2)));
                        setSplitUpi(String(Number((totalAmount - Math.floor(totalAmount / 2)).toFixed(2))));
                      }
                      setErrorMsg('');
                    }}
                    className={`min-h-[54px] flex flex-col items-center justify-center gap-1 rounded-[12px] border px-1.5 py-2 text-[11px] font-mono-num font-semibold transition ${
                      active
                        ? isUdhar
                          ? 'border-[#D9694A] bg-[#FBF0ED] text-[#D9694A] shadow-sm'
                          : 'border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] shadow-sm'
                        : 'border-[#0F3D2E]/12 bg-white text-[#6B726F] hover:border-[#C9A24B]/50 hover:text-[#0F3D2E]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="truncate max-w-full">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Split Payment Breakdown Inputs */}
          {paymentMode === 'split' && (
            <div className="rounded-[14px] border border-[#0F3D2E]/12 bg-[#FAF6EE] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-mono-num font-semibold">
                <span className="uppercase text-[#0F3D2E]">Split Payment Amounts</span>
                <span
                  className={
                    Math.abs(splitRemaining) <= 0.05 ? 'text-[#0F3D2E]' : 'text-[#D9694A]'
                  }
                >
                  {Math.abs(splitRemaining) <= 0.05
                    ? 'Matched Total ✓'
                    : splitRemaining > 0
                    ? `Left: ${formatINR(splitRemaining)}`
                    : `Over by ${formatINR(Math.abs(splitRemaining))}`}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {[
                  {key: 'cash' as const, label: 'Cash (₹)', val: splitCash, setter: setSplitCash},
                  {key: 'upi' as const, label: 'UPI (₹)', val: splitUpi, setter: setSplitUpi},
                  {key: 'bank' as const, label: 'Bank (₹)', val: splitBank, setter: setSplitBank},
                  {key: 'udhar' as const, label: 'Udhar (₹)', val: splitUdhar, setter: setSplitUdhar},
                ].map((field) => (
                  <div key={field.key} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-mono-num font-semibold uppercase text-[#6B726F]">
                        {field.label}
                      </label>
                      <button
                        type="button"
                        onClick={() => fillRemainingInto(field.key)}
                        className="text-[10px] font-mono-num font-semibold text-[#D9694A] hover:underline"
                      >
                        Fill Left
                      </button>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={field.val}
                      onChange={(e) => {
                        field.setter(e.target.value);
                        setErrorMsg('');
                      }}
                      placeholder="0"
                      className="w-full min-h-[40px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num font-semibold text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {(paymentMode === 'upi' || (paymentMode === 'split' && parsedSplit.upi > 0)) && (
            <div className="rounded-[14px] border border-[#0F3D2E]/12 bg-[#FAF6EE] p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-left min-w-0">
                  <div className="text-xs font-mono-num font-semibold uppercase tracking-[0.05em] text-[#0F3D2E] truncate">
                    {usingUploadedQr
                      ? 'Custom Shop UPI QR'
                      : `${t(lang, 'scanToPayExact')} (${settings.upiApp})`}
                  </div>
                  <div className="text-[11px] text-[#6B726F] truncate">
                    Merchant: <span className="font-semibold text-[#0F3D2E]">{effectiveMerchantName}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQrUploadError('');
                    setDraftQrMode(qrPrefs.mode);
                    setDraftMerchantName(qrPrefs.merchantName);
                    setDraftUploadedQr(qrPrefs.customQrDataUrl);
                    setShowQrCustomizer((prev) => !prev);
                  }}
                  className={`min-h-[40px] px-3 rounded-[10px] border text-xs font-mono-num font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition active:scale-[0.97] ${
                    showQrCustomizer
                      ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B]'
                      : 'bg-white border-[#0F3D2E]/15 text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{showQrCustomizer ? 'Close' : 'Custom QR'}</span>
                </button>
              </div>

              {qrSavedFeedback && (
                <div className="flex items-center gap-2 rounded-[10px] border border-[#0F3D2E]/20 bg-[#E8EFEA] px-3 py-2 text-xs font-medium text-[#0F3D2E]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#0F3D2E]" />
                  <span>{qrSavedFeedback}</span>
                </div>
              )}

              {(showQrCustomizer || (!usingUploadedQr && !activeUpiId)) && (
                <div className="rounded-[12px] border border-[#C9A24B]/40 bg-white p-3.5 space-y-3 text-left">
                  {!usingUploadedQr && !activeUpiId && !showQrCustomizer && (
                    <div className="flex items-start gap-2 text-xs font-medium text-[#D9694A]">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{t(lang, 'configureUpiWarn')}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftQrMode('generated');
                        setQrUploadError('');
                      }}
                      className={`min-h-[42px] px-3 rounded-[10px] border text-xs font-mono-num font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                        draftQrMode === 'generated'
                          ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B] shadow-sm'
                          : 'bg-[#FAF6EE] border-[#0F3D2E]/12 text-[#0F3D2E] hover:border-[#C9A24B]'
                      }`}
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>Generate QR</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftQrMode('uploaded');
                        setQrUploadError('');
                      }}
                      className={`min-h-[42px] px-3 rounded-[10px] border text-xs font-mono-num font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                        draftQrMode === 'uploaded'
                          ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B] shadow-sm'
                          : 'bg-[#FAF6EE] border-[#0F3D2E]/12 text-[#0F3D2E] hover:border-[#C9A24B]'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload QR</span>
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.05em] text-[#6B726F] mb-1">
                      Custom Merchant Name
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={draftMerchantName}
                      onChange={(e) => setDraftMerchantName(e.target.value)}
                      placeholder={settings.shopName || 'e.g. Shree Ganesh Kirana'}
                      className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/60 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-white"
                    />
                  </div>

                  {draftQrMode === 'generated' ? (
                    <div className="space-y-2.5">
                      <div>
                        <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.05em] text-[#6B726F] mb-1">
                          Shop UPI ID
                        </label>
                        <input
                          type="text"
                          value={quickUpi}
                          onChange={(e) => {
                            setQuickUpi(e.target.value);
                            setQrUploadError('');
                          }}
                          placeholder="yourshop@okaxis / @ybl"
                          className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/60 text-sm font-mono-num text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyQrSettings}
                        className="w-full min-h-[44px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] transition active:scale-[0.98]"
                      >
                        Generate &amp; Apply QR
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <input
                        ref={qrFileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleQrImageUpload(e)}
                        className="hidden"
                      />
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => qrFileInputRef.current?.click()}
                          className="flex-1 min-h-[44px] px-3.5 rounded-[10px] border border-dashed border-[#0F3D2E]/30 bg-[#FAF6EE] hover:border-[#C9A24B] hover:bg-[#F4EEDF] text-xs font-mono-num font-semibold text-[#0F3D2E] inline-flex items-center justify-center gap-2 transition"
                        >
                          <Upload className="w-4 h-4 text-[#C9A24B]" />
                          <span>{draftUploadedQr ? 'Change QR Image' : 'Upload QR Image (PNG / JPG)'}</span>
                        </button>
                        {draftUploadedQr && (
                          <button
                            type="button"
                            onClick={() => {
                              setDraftUploadedQr('');
                              if (qrPrefs.mode === 'uploaded') {
                                const fallback: UpiQrPreferences = {
                                  mode: 'generated',
                                  merchantName: draftMerchantName.trim(),
                                  customQrDataUrl: '',
                                };
                                saveUpiQrPrefs(uid, settings.category, fallback);
                                setQrPrefs(fallback);
                              }
                            }}
                            aria-label="Remove uploaded QR image"
                            className="min-h-[44px] min-w-[44px] rounded-[10px] border border-[#D9694A]/35 bg-[#FBF0ED] text-[#D9694A] hover:bg-[#D9694A] hover:text-white inline-flex items-center justify-center transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {draftUploadedQr && (
                        <div className="flex items-center gap-3 p-2.5 rounded-[10px] border border-[#0F3D2E]/12 bg-[#FAF6EE]">
                          <img
                            src={draftUploadedQr}
                            alt="Uploaded UPI QR preview"
                            className="w-16 h-16 rounded-[8px] border border-[#C9A24B]/40 bg-white object-contain shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-[#0F3D2E] truncate">
                              {draftMerchantName.trim() || settings.shopName}
                            </div>
                            <div className="text-[11px] font-mono-num text-[#6B726F]">
                              Ready to show customers
                            </div>
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={handleApplyQrSettings}
                        className="w-full min-h-[44px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] transition active:scale-[0.98]"
                      >
                        Save &amp; Use Uploaded QR
                      </button>
                    </div>
                  )}

                  {qrUploadError && (
                    <p className="text-xs font-medium text-[#D9694A] bg-[#FBF0ED] border border-[#D9694A]/30 rounded-[8px] px-3 py-2">
                      {qrUploadError}
                    </p>
                  )}
                </div>
              )}

              {(usingUploadedQr || activeUpiId) && (
                <div className="text-center space-y-2.5">
                  {(usingUploadedQr ? qrPrefs.customQrDataUrl : qrDataUrl) && (
                    <div className="inline-block bg-white p-3 rounded-[14px] border border-[#C9A24B]/40 shadow-[0_6px_18px_rgba(15,61,46,0.06)]">
                      <img
                        src={usingUploadedQr ? qrPrefs.customQrDataUrl : qrDataUrl}
                        alt={`UPI QR for ${effectiveMerchantName} - ${formatINR(upiQrAmount)}`}
                        className="w-40 h-40 mx-auto object-contain"
                      />
                    </div>
                  )}
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[#0F3D2E]">{effectiveMerchantName}</div>
                    <div className="text-base font-bold font-mono-num text-[#0F3D2E] tabular-nums">
                      {formatINR(upiQrAmount)}
                    </div>
                    <div className="text-xs font-mono-num text-[#6B726F]">
                      {usingUploadedQr ? 'Custom uploaded shop QR' : activeUpiId}
                    </div>
                  </div>
                  {(usingUploadedQr ? qrPrefs.customQrDataUrl : qrDataUrl) && (
                    <button
                      type="button"
                      onClick={handleDownloadCustomQr}
                      className="min-h-[40px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF] inline-flex items-center gap-1.5 text-xs font-mono-num font-semibold transition active:scale-[0.97]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download QR Card</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {paymentMode === 'bank' && (
            <div className="rounded-[14px] border border-[#0F3D2E]/12 bg-[#FAF6EE] p-4 text-sm space-y-1">
              <div className="font-semibold text-[#0F3D2E]">
                {settings.bankName || 'Add bank details in Settings'}
              </div>
              {settings.accountNumber && (
                <div className="text-xs font-mono-num text-[#6B726F]">
                  A/C: {settings.accountNumber} · IFSC: {settings.ifscCode}
                </div>
              )}
            </div>
          )}

          {(paymentMode === 'cash' || (paymentMode === 'split' && parsedSplit.cash > 0)) && (
            <div className="rounded-[14px] border border-[#0F3D2E]/12 bg-[#FAF6EE] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#0F3D2E]">
                  {t(lang, 'cashReceivedLabel')}
                </label>
                {hasCashInput && (
                  <button
                    type="button"
                    onClick={() => setCashReceived('')}
                    className="text-[11px] font-mono-num font-semibold text-[#D9694A] hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-mono-num font-semibold text-[#6B726F]">
                  ₹
                </span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  value={cashReceived}
                  onChange={(e) => setCashReceived(e.target.value)}
                  placeholder={`e.g. ${Math.max(500, Math.ceil(cashDueAmount / 100) * 100)}`}
                  className="w-full min-h-[48px] pl-9 pr-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num font-bold text-base text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20"
                />
              </div>

              <div className="space-y-2">
                {cashDueAmount > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono-num font-medium text-[#6B726F]">
                      Fast Cash
                    </span>
                    <button
                      type="button"
                      onClick={() => setCashReceived(String(Number(cashDueAmount.toFixed(2))))}
                      className={`min-h-[40px] px-3 py-1.5 rounded-[10px] border text-xs font-mono-num font-semibold whitespace-nowrap shrink-0 transition active:scale-[0.97] ${
                        hasCashInput && Math.abs(parsedCashReceived - cashDueAmount) < 0.01
                          ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B] shadow-sm'
                          : 'bg-white border-[#0F3D2E]/15 text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF]'
                      }`}
                    >
                      {t(lang, 'exactCashBtn')} ({formatINR(cashDueAmount)})
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-4 gap-2">
                  {FAST_CASH_DENOMINATIONS.map((amt) => {
                    const active = hasCashInput && Math.abs(parsedCashReceived - amt) < 0.01;
                    return (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setCashReceived(String(amt))}
                        className={`min-h-[44px] px-2 py-2 rounded-[10px] border text-xs sm:text-sm font-mono-num font-semibold tabular-nums whitespace-nowrap transition active:scale-[0.97] ${
                          active
                            ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B] shadow-sm'
                            : 'bg-white border-[#0F3D2E]/15 text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF]'
                        }`}
                      >
                        ₹{amt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {hasCashInput && parsedCashReceived >= cashDueAmount && (
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-[12px] border border-[#0F3D2E]/20 bg-[#E8EFEA]">
                  <span className="text-xs font-mono-num font-semibold uppercase text-[#0F3D2E]">
                    {t(lang, 'returnChangeLabel')}
                  </span>
                  <span className="text-xl sm:text-2xl font-mono-num font-bold text-[#0F3D2E]">
                    {formatINR(changeToReturn)}
                  </span>
                </div>
              )}

              {hasCashInput && parsedCashReceived < cashDueAmount && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-[12px] border border-[#D9694A]/35 bg-[#FBF0ED]">
                  <span className="text-xs font-mono-num font-semibold uppercase text-[#D9694A]">
                    {t(lang, 'cashShortLabel')}
                  </span>
                  <span className="text-base font-mono-num font-bold text-[#D9694A]">
                    {formatINR(cashShortAmount)}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="space-y-3 pt-3 border-t border-[#0F3D2E]/12">
            {savedCustomerChips.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {savedCustomerChips.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCustomerName(c.name);
                      setCustomerPhone(c.phone);
                    }}
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-mono-num font-medium transition ${
                      customerPhone === c.phone
                        ? 'border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] font-semibold'
                        : 'border-[#0F3D2E]/12 bg-[#FAF6EE] text-[#1E1E1E] hover:border-[#C9A24B]'
                    }`}
                  >
                    {c.name} · {c.phone}
                  </button>
                ))}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#0F3D2E] mb-1">
                {t(lang, 'customerNameLabel')} {requiresCustomerName ? '*' : ''}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => handleCustomerNameChange(e.target.value)}
                  placeholder={t(lang, 'customerNamePlaceholder')}
                  className="flex-1 min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20"
                />
                <VoiceMicButton lang={lang} onTranscript={(txt) => handleCustomerNameChange(txt)} />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#0F3D2E] mb-1">
                {t(lang, 'customerWhatsapp')}
              </label>
              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-mono-num font-semibold text-[#6B726F]">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={12}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, ''))}
                    placeholder="98XXXXXXXX"
                    className="w-full min-h-[46px] pl-12 pr-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20"
                  />
                </div>
                <button
                  type="button"
                  onClick={handlePrintThermal}
                  title="Print 80mm thermal receipt"
                  className="min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF] inline-flex items-center gap-1.5 text-xs font-mono-num font-semibold uppercase shrink-0 transition"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  title={t(lang, 'downloadPdf')}
                  className="min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF] inline-flex items-center gap-1.5 text-xs font-mono-num font-semibold uppercase shrink-0 transition"
                >
                  <Download className="w-4 h-4" />
                  <span>PDF</span>
                </button>
              </div>
            </div>

            {requiresCustomerName ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleWhatsAppShare('message')}
                  className="min-h-[46px] px-3 inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[#0F3D2E]/20 bg-[#E8EFEA] text-[#0F3D2E] font-mono-num font-semibold uppercase text-xs hover:bg-[#dce7e0] transition"
                >
                  <MessageCircle className="w-4 h-4 text-[#0F3D2E]" />
                  <span>Send Message</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleWhatsAppShare('pdf')}
                  className="min-h-[46px] px-3 inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[#C9A24B] bg-[#FAF6EE] text-[#0F3D2E] font-mono-num font-semibold uppercase text-xs hover:bg-[#F4EEDF] transition"
                >
                  <FileText className="w-4 h-4 text-[#0F3D2E]" />
                  <span>Send PDF</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleWhatsAppShare('pdf')}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE] text-[#0F3D2E] font-mono-num font-semibold uppercase text-xs hover:border-[#C9A24B] hover:bg-[#F4EEDF] transition"
              >
                <MessageCircle className="w-4 h-4 text-[#0F3D2E]" />
                <span>{t(lang, 'sendWhatsappPdf')}</span>
              </button>
            )}

            {shareStatus && (
              <div
                className={`flex items-start gap-2 rounded-[10px] border px-3.5 py-2.5 text-xs font-medium ${
                  shareStatus.kind === 'offline'
                    ? 'border-[#D9694A]/35 bg-[#FBF0ED] text-[#1E1E1E]'
                    : 'border-[#C9A24B]/40 bg-[#F4EEDF] text-[#0F3D2E]'
                }`}
              >
                {shareStatus.kind === 'offline' ? (
                  <WifiOff className="w-4 h-4 text-[#D9694A] shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#0F3D2E] shrink-0 mt-0.5" />
                )}
                <span>{shareStatus.text}</span>
              </div>
            )}
          </div>

          {errorMsg && (
            <p className="text-xs font-medium text-[#D9694A] bg-[#FBF0ED] border border-[#D9694A]/35 rounded-[10px] px-3.5 py-2.5">
              {errorMsg}
            </p>
          )}
        </div>

        <div className="p-4 border-t border-[#0F3D2E]/12 bg-[#FAF6EE] space-y-2">
          {requiresCustomerName && !billCompleted && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSaveAndSendUdhar('message')}
                className="min-h-[48px] px-3 inline-flex items-center justify-center gap-1.5 rounded-[12px] border border-[#0F3D2E]/20 bg-[#E8EFEA] hover:bg-[#dce7e0] text-[#0F3D2E] font-mono-num font-semibold uppercase tracking-[0.04em] text-xs transition active:scale-[0.98]"
              >
                <MessageCircle className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                <span>Save & Send Message</span>
              </button>
              <button
                type="button"
                onClick={() => handleSaveAndSendUdhar('pdf')}
                className="min-h-[48px] px-3 inline-flex items-center justify-center gap-1.5 rounded-[12px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white font-mono-num font-semibold uppercase tracking-[0.04em] text-xs shadow-[0_8px_18px_rgba(15,61,46,0.2)] transition active:scale-[0.98]"
              >
                <FileText className="w-4 h-4 text-[#C9A24B] shrink-0" />
                <span>Save & Send PDF</span>
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={billCompleted}
            aria-live="polite"
            onClick={handleSaveBill}
            className={`group w-full min-h-[52px] inline-flex items-center justify-center gap-2.5 rounded-[12px] font-mono-num font-semibold uppercase tracking-[0.06em] text-sm transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              billCompleted
                ? 'animate-checkout-pop pointer-events-none bg-[#0F3D2E] text-white shadow-[0_10px_24px_rgba(15,61,46,0.28)]'
                : requiresCustomerName
                ? 'bg-[#D9694A] text-white shadow-[0_8px_18px_rgba(217,105,74,0.24)] hover:bg-[#c55c3f] hover:scale-[1.01] active:scale-[0.97]'
                : 'bg-[#0F3D2E] text-white shadow-[0_8px_18px_rgba(15,61,46,0.22)] hover:bg-[#164E3B] hover:scale-[1.01] active:scale-[0.97]'
            }`}
          >
            {billCompleted ? (
              <>
                <span className="animate-check-badge w-6 h-6 rounded-full bg-[#C9A24B] flex items-center justify-center shrink-0">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                    className="w-4 h-4 text-[#0F3D2E]"
                  >
                    <path
                      d="M5 12.5l4.2 4.2L19 7"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="animate-check-stroke"
                    />
                  </svg>
                </span>
                <span className="animate-checkout-label text-[#C9A24B]">
                  {requiresCustomerName ? 'Udhar Recorded!' : 'Bill Saved!'}
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-5 h-5 text-[#C9A24B] transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-110" />
                <span>
                  {paymentMode === 'udhar' ? t(lang, 'saveUdharBill') : t(lang, 'saveCompleteBill')}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
