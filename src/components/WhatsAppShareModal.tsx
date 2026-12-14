import React, {useMemo, useState} from 'react';
import {CheckCircle2, Download, FileText, MessageCircle, WifiOff, X} from 'lucide-react';
import {t} from '../i18n/translations';
import {BillRecord, Language, ShopSettings, UdharCustomer} from '../types';
import {
  downloadBlobFile,
  formatINR,
  generateBillPdf,
  generateUdharStatementPdf,
  sendUdharMessageOnly,
  shareBillOnWhatsApp,
  shareUdharOnWhatsApp,
} from '../utils/billing';
import {
  generateSalesReportPdf,
  ReportRange,
  SalesDashboardMetrics,
  shareSalesReportOnWhatsApp,
} from '../utils/salesAnalytics';
import {enqueueWhatsAppPdf} from '../utils/whatsappQueue';
import {VoiceMicButton} from './VoiceMicButton';

interface WhatsAppShareModalProps {
  lang: Language;
  uid: string;
  settings: ShopSettings;
  bill?: BillRecord | null;
  udharCustomer?: UdharCustomer | null;
  salesReport?: {metrics: SalesDashboardMetrics; range: ReportRange} | null;
  customers?: UdharCustomer[];
  bills?: BillRecord[];
  onSaveCustomerPhone?: (customerId: string, phone: string) => void;
  onClose: () => void;
}

export const WhatsAppShareModal: React.FC<WhatsAppShareModalProps> = ({
  lang,
  uid,
  settings,
  bill,
  udharCustomer,
  salesReport,
  customers = [],
  bills = [],
  onSaveCustomerPhone,
  onClose,
}) => {
  const initialPhone = bill?.customerPhone || udharCustomer?.phone || '';
  const initialName = bill?.customerName || udharCustomer?.name || '';

  const [phone, setPhone] = useState(initialPhone);
  const [custName, setCustName] = useState(initialName);
  const [statusNote, setStatusNote] = useState<{
    kind: 'success' | 'offline';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const savedWithPhones = useMemo(
    () => customers.filter((c) => Boolean(c.phone?.trim())).slice(0, 8),
    [customers]
  );

  const persistCustomerPhoneIfNeeded = (rawDigits: string): boolean => {
    const clean10 = rawDigits.replace(/\D/g, '').slice(-10);
    if (clean10.length < 10 || !onSaveCustomerPhone) return false;
    if (udharCustomer) {
      if (udharCustomer.phone !== clean10) {
        onSaveCustomerPhone(udharCustomer.id, clean10);
        return true;
      }
      return false;
    }
    const trimmedName = custName.trim().toLowerCase();
    if (trimmedName) {
      const matched = customers.find((c) => c.name.trim().toLowerCase() === trimmedName);
      if (matched && matched.phone !== clean10) {
        onSaveCustomerPhone(matched.id, clean10);
        return true;
      }
    }
    return false;
  };

  const handleCustNameChange = (nextName: string) => {
    setCustName(nextName);
    if (!phone.trim() && nextName.trim()) {
      const match = customers.find(
        (c) => c.name.trim().toLowerCase() === nextName.trim().toLowerCase() && Boolean(c.phone?.trim())
      );
      if (match) {
        setPhone(match.phone);
      }
    }
  };

  const reportAmount = salesReport
    ? salesReport.range === 'today'
      ? salesReport.metrics.today.income
      : salesReport.range === '7d'
      ? salesReport.metrics.last7Days.income
      : salesReport.range === 'month'
      ? salesReport.metrics.thisMonth.income
      : salesReport.metrics.last30Days.income
    : 0;

  const amount = bill
    ? bill.totalAmount
    : udharCustomer
    ? udharCustomer.balanceDue
    : reportAmount;
  const docTitle = bill
    ? bill.billNumber
    : udharCustomer
    ? `${udharCustomer.name} Udhar`
    : `Sales Report (${salesReport?.range.toUpperCase() || 'TODAY'})`;

  const handleDownloadOnly = () => {
    const cleanDigits = phone.replace(/\D/g, '');
    persistCustomerPhoneIfNeeded(cleanDigits);
    if (bill) {
      const targetBill = custName.trim()
        ? {...bill, customerName: custName.trim(), customerPhone: cleanDigits || bill.customerPhone}
        : bill;
      const {blob, filename} = generateBillPdf(targetBill, settings, lang);
      downloadBlobFile(blob, filename);
      setStatusNote({kind: 'success', text: `PDF saved: ${filename}`});
    } else if (udharCustomer) {
      const {blob, filename} = generateUdharStatementPdf(udharCustomer, settings, bills);
      downloadBlobFile(blob, filename);
      setStatusNote({kind: 'success', text: `PDF saved: ${filename}`});
    } else if (salesReport) {
      const {blob, filename} = generateSalesReportPdf(
        salesReport.metrics,
        settings,
        salesReport.range
      );
      downloadBlobFile(blob, filename);
      setStatusNote({kind: 'success', text: `PDF saved: ${filename}`});
    }
  };

  const handleSendUdharMessageOnly = () => {
    if (!udharCustomer) return;
    setStatusNote(null);
    const cleanDigits = phone.replace(/\D/g, '');
    if (cleanDigits.length < 10) {
      setStatusNote({
        kind: 'offline',
        text: 'Enter customer\'s 10-digit WhatsApp number once so their chat opens directly without searching in WhatsApp (it will be saved automatically).',
      });
      return;
    }
    const targetPhone = cleanDigits.slice(-10);
    const savedNewPhone = persistCustomerPhoneIfNeeded(cleanDigits);
    const result = sendUdharMessageOnly(udharCustomer, settings, targetPhone, bills);
    const savedSuffix = savedNewPhone ? ' Number saved for 1-tap direct chat next time.' : '';
    if (result.method === 'queued-offline') {
      enqueueWhatsAppPdf({
        uid,
        category: settings.category,
        kind: 'udhar',
        customerId: udharCustomer.id,
        customerName: custName.trim() || udharCustomer.name,
        customerPhone: targetPhone,
        amount: udharCustomer.balanceDue,
        filename: result.filename,
        messageText: result.messageText,
      });
      setStatusNote({
        kind: 'offline',
        text: `Offline mode: Udhar message queued for +91 ${targetPhone}.${savedSuffix}`,
      });
    } else {
      setStatusNote({
        kind: 'success',
        text: `WhatsApp chat opened directly for +91 ${targetPhone} with itemized Udhar message.${savedSuffix}`,
      });
    }
  };

  const handleSendWhatsApp = async () => {
    setBusy(true);
    setStatusNote(null);
    try {
      const cleanDigits = phone.replace(/\D/g, '');
      const savedNewPhone = persistCustomerPhoneIfNeeded(cleanDigits);
      if (bill) {
        const targetBill: BillRecord = {
          ...bill,
          customerName: custName.trim() || bill.customerName,
          customerPhone: cleanDigits || bill.customerPhone,
        };
        const result = await shareBillOnWhatsApp(targetBill, settings, cleanDigits, lang);
        if (result.method === 'queued-offline') {
          enqueueWhatsAppPdf({
            uid,
            category: settings.category,
            kind: 'bill',
            bill: targetBill,
            customerName: targetBill.customerName || 'Walk-in Customer',
            customerPhone: cleanDigits,
            amount: targetBill.totalAmount,
            filename: result.filename,
            messageText: result.messageText,
          });
          setStatusNote({
            kind: 'offline',
            text: `Offline mode: ${result.filename} downloaded & queued for WhatsApp. Tap Send when internet reconnects.`,
          });
        } else if (result.method === 'native-share') {
          setStatusNote({
            kind: 'success',
            text: `PDF (${result.filename}) ready in Share Sheet — pick WhatsApp to send directly.`,
          });
        } else if (result.method === 'whatsapp-web') {
          setStatusNote({
            kind: 'success',
            text: cleanDigits
              ? `PDF (${result.filename}) downloaded & WhatsApp opened for +91 ${cleanDigits}. Attach the PDF in chat.`
              : `PDF (${result.filename}) downloaded & WhatsApp opened. Pick any customer & attach the PDF.`,
          });
        }
      } else if (udharCustomer) {
        if (cleanDigits.length > 0 && cleanDigits.length < 10) {
          setStatusNote({
            kind: 'offline',
            text: 'Enter a valid 10-digit WhatsApp number (or leave blank to pick in Share Sheet).',
          });
          return;
        }
        const targetPhone = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : '';
        const result = await shareUdharOnWhatsApp(
          udharCustomer,
          settings,
          targetPhone,
          bills
        );
        const savedSuffix = savedNewPhone ? ' Number saved for 1-tap direct chat next time.' : '';
        if (result.method === 'queued-offline') {
          enqueueWhatsAppPdf({
            uid,
            category: settings.category,
            kind: 'udhar',
            customerId: udharCustomer.id,
            customerName: custName.trim() || udharCustomer.name,
            customerPhone: targetPhone,
            amount: udharCustomer.balanceDue,
            filename: result.filename,
            messageText: result.messageText,
          });
          setStatusNote({
            kind: 'offline',
            text: `Offline mode: ${result.filename} downloaded & queued for WhatsApp. Tap Send when internet reconnects.${savedSuffix}`,
          });
        } else if (result.method === 'native-share') {
          setStatusNote({
            kind: 'success',
            text: `Actual PDF (${result.filename}) ready in Share Sheet — pick WhatsApp & select ${custName.trim() || udharCustomer.name}.${savedSuffix}`,
          });
        } else if (result.method === 'whatsapp-web') {
          setStatusNote({
            kind: 'success',
            text: targetPhone
              ? `PDF (${result.filename}) downloaded & WhatsApp chat opened for +91 ${targetPhone} — attach the downloaded PDF in chat.${savedSuffix}`
              : `PDF (${result.filename}) downloaded & WhatsApp opened — pick customer & attach the PDF.`,
          });
        }
      } else if (salesReport) {
        const result = await shareSalesReportOnWhatsApp(
          salesReport.metrics,
          settings,
          salesReport.range,
          cleanDigits
        );
        if (result.method === 'queued-offline') {
          enqueueWhatsAppPdf({
            uid,
            category: settings.category,
            kind: 'report',
            reportRange: salesReport.range,
            customerName: custName.trim() || `Sales Report (${salesReport.range.toUpperCase()})`,
            customerPhone: cleanDigits,
            amount: reportAmount,
            filename: result.filename,
            messageText: result.messageText,
          });
          setStatusNote({
            kind: 'offline',
            text: `Offline mode: ${result.filename} downloaded & queued for WhatsApp. Tap Send when internet reconnects.`,
          });
        } else if (result.method === 'native-share') {
          setStatusNote({
            kind: 'success',
            text: `PDF (${result.filename}) ready in Share Sheet — pick WhatsApp to send directly.`,
          });
        } else if (result.method === 'whatsapp-web') {
          setStatusNote({
            kind: 'success',
            text: cleanDigits
              ? `PDF (${result.filename}) downloaded & WhatsApp opened for +91 ${cleanDigits}. Attach the PDF in chat.`
              : `PDF (${result.filename}) downloaded & WhatsApp opened. Pick any contact & attach the PDF.`,
          });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
          <div>
            <h3 className="font-display font-bold text-2xl text-[#0F3D2E]">
              {udharCustomer ? 'Share Udhar on WhatsApp' : 'Send PDF on WhatsApp'}
            </h3>
            <p className="text-xs font-mono-num text-[#6B726F]">
              {docTitle} · {formatINR(amount)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
              {t(lang, 'customerNameLabel')}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={custName}
                onChange={(e) => handleCustNameChange(e.target.value)}
                placeholder={t(lang, 'customerNamePlaceholder')}
                className="flex-1 min-h-[44px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
              />
              <VoiceMicButton lang={lang} onTranscript={(txt) => handleCustNameChange(txt)} />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
              {t(lang, 'customerWhatsapp')}
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-mono-num font-semibold text-[#6B726F]">
                +91
              </span>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={12}
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                placeholder={
                  udharCustomer
                    ? 'Enter 10-digit WhatsApp number (saved once)'
                    : '98XXXXXXXX (optional — or pick in WhatsApp)'
                }
                className="w-full min-h-[46px] pl-12 pr-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
              />
            </div>
          </div>

          {savedWithPhones.length > 0 && (
            <div>
              <div className="text-[10px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
                Quick Pick Customer
              </div>
              <div className="flex flex-wrap gap-1.5">
                {savedWithPhones.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCustName(c.name);
                      setPhone(c.phone);
                    }}
                    className={`px-3 py-1 rounded-full border text-xs font-mono-num font-semibold transition ${
                      phone === c.phone
                        ? 'border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E]'
                        : 'border-[#0F3D2E]/12 bg-[#FAF6EE] text-[#1E1E1E] hover:bg-[#F4EEDF]'
                    }`}
                  >
                    {c.name} ({c.phone})
                  </button>
                ))}
              </div>
            </div>
          )}

          {statusNote && (
            <div
              className={`flex items-start gap-2 p-3 rounded-[12px] border text-xs font-medium ${
                statusNote.kind === 'offline'
                  ? 'bg-[#FBF0ED] border-[#D9694A]/35 text-[#1E1E1E]'
                  : 'bg-[#E8EFEA] border-[#0F3D2E]/25 text-[#0F3D2E]'
              }`}
            >
              {statusNote.kind === 'offline' ? (
                <WifiOff className="w-4 h-4 text-[#D9694A] shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-[#0F3D2E] shrink-0 mt-0.5" />
              )}
              <span>{statusNote.text}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={handleDownloadOnly}
              className="min-h-[48px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center justify-center gap-1.5 hover:bg-[#FAF6EE] transition"
            >
              <Download className="w-4 h-4" />
              <span>PDF</span>
            </button>

            {udharCustomer ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSendUdharMessageOnly}
                  className="flex-1 min-w-[125px] min-h-[48px] px-3 rounded-[10px] border border-[#0F3D2E]/25 bg-[#E8EFEA] hover:bg-[#dce7e0] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase tracking-[0.04em] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition"
                >
                  <MessageCircle className="w-4 h-4 text-[#0F3D2E]" />
                  <span>Send Message</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSendWhatsApp()}
                  className="flex-1 min-w-[125px] min-h-[48px] px-3 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.04em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 transition"
                >
                  <FileText className="w-4 h-4 text-[#C9A24B]" />
                  <span>Send PDF</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendWhatsApp()}
                className="flex-1 min-h-[48px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition"
              >
                <MessageCircle className="w-4 h-4 text-[#C9A24B]" />
                <span>{t(lang, 'sendWhatsappPdf')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
