import React, {useEffect, useMemo, useState} from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  MessageCircle,
  Phone,
  Plus,
  Search,
  UserCheck,
  UserX,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import {t} from '../i18n/translations';
import {BillRecord, Language, ShopSettings, UdharCustomer} from '../types';
import {
  buildUpiUri,
  formatINR,
  sendUdharMessageOnly,
  shareUdharOnWhatsApp,
} from '../utils/billing';
import {readUpiQrPrefs} from '../utils/upiQrPrefs';
import {parseVoiceUdhar} from '../utils/voice';
import {enqueueWhatsAppPdf} from '../utils/whatsappQueue';
import {VoiceMicButton} from './VoiceMicButton';
import {WhatsAppShareModal} from './WhatsAppShareModal';

interface UdharViewProps {
  lang: Language;
  uid?: string;
  settings: ShopSettings;
  customers: UdharCustomer[];
  bills?: BillRecord[];
  onAddUdhar: (params: {name: string; phone: string; amount: number; note: string}) => void;
  onReceivePayment: (params: {
    customerId: string;
    amount: number;
    paymentMode: 'cash' | 'upi' | 'bank';
    note: string;
  }) => void;
  onUpdateCustomerPhone?: (customerId: string, phone: string) => void;
}

function getOverdueDays(customer: UdharCustomer): number {
  if (customer.balanceDue <= 0) return 0;
  let remainingToCover = customer.balanceDue;
  let earliestActiveIso = '';
  for (const tx of customer.history) {
    if (tx.type === 'credit_given' && tx.amount > 0) {
      earliestActiveIso = tx.createdAt;
      remainingToCover -= tx.amount;
      if (remainingToCover <= 0) break;
    }
  }
  const refIso = earliestActiveIso || customer.updatedAt;
  const ts = Date.parse(refIso);
  if (isNaN(ts)) return 0;
  return Math.max(0, Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24)));
}

export const UdharView: React.FC<UdharViewProps> = ({
  lang,
  uid = '',
  settings,
  customers,
  bills = [],
  onAddUdhar,
  onReceivePayment,
  onUpdateCustomerPhone,
}) => {
  const [search, setSearch] = useState('');
  const [overdueFilter, setOverdueFilter] = useState<'all' | '7d' | '15d'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [voiceBanner, setVoiceBanner] = useState('');
  const [sharingCustomer, setSharingCustomer] = useState<UdharCustomer | null>(null);
  const [sendingCustomerId, setSendingCustomerId] = useState<string | null>(null);
  const [cardShareStatus, setCardShareStatus] = useState<
    Record<string, {kind: 'success' | 'offline'; text: string}>
  >({});

  // Add Udhar modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAmount, setCustAmount] = useState('');
  const [custNote, setCustNote] = useState('');

  // Receive Payment modal
  const [payingCustomer, setPayingCustomer] = useState<UdharCustomer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState<'cash' | 'upi' | 'bank'>('cash');
  const [payQrUrl, setPayQrUrl] = useState('');

  useEffect(() => {
    let cancelled = false;
    const amt = Number(payAmount);
    const prefs = readUpiQrPrefs(uid, settings.category);
    if (payingCustomer && payMode === 'upi' && amt > 0) {
      if (prefs.mode === 'uploaded' && prefs.customQrDataUrl) {
        setPayQrUrl(prefs.customQrDataUrl);
      } else if (settings.upiId) {
        const uri = buildUpiUri({
          upiId: settings.upiId,
          shopName: prefs.merchantName.trim() || settings.shopName,
          amount: amt,
          billNumber: `UDHAR-${payingCustomer.name.slice(0, 6)}`,
        });
        QRCode.toDataURL(uri, {
          width: 180,
          margin: 2,
          color: {dark: '#0F3D2E', light: '#ffffff'},
        })
          .then((url) => {
            if (!cancelled) setPayQrUrl(url);
          })
          .catch(() => {
            if (!cancelled) setPayQrUrl('');
          });
      } else {
        setPayQrUrl('');
      }
    } else {
      setPayQrUrl('');
    }
    return () => {
      cancelled = true;
    };
  }, [payingCustomer, payMode, payAmount, settings.upiId, settings.shopName, settings.category, uid]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q));
  }, [customers, search]);

  const allPendingWithDays = useMemo(
    () =>
      filtered
        .filter((c) => c.balanceDue > 0)
        .map((c) => ({customer: c, overdueDays: getOverdueDays(c)})),
    [filtered]
  );

  const overdueCounts = useMemo(() => {
    const over7 = allPendingWithDays.filter((x) => x.overdueDays >= 7).length;
    const over15 = allPendingWithDays.filter((x) => x.overdueDays >= 15).length;
    return {over7, over15};
  }, [allPendingWithDays]);

  const pendingCustomers = useMemo(() => {
    if (overdueFilter === '15d') {
      return allPendingWithDays.filter((x) => x.overdueDays >= 15).map((x) => x.customer);
    }
    if (overdueFilter === '7d') {
      return allPendingWithDays.filter((x) => x.overdueDays >= 7).map((x) => x.customer);
    }
    return allPendingWithDays.map((x) => x.customer);
  }, [allPendingWithDays, overdueFilter]);

  const settledCustomers = useMemo(() => filtered.filter((c) => c.balanceDue <= 0), [filtered]);

  const totals = useMemo(() => {
    const pending = customers.reduce((s, c) => s + Math.max(0, c.balanceDue), 0);
    const collected = customers.reduce((s, c) => s + c.totalPaid, 0);
    return {pending, collected};
  }, [customers]);

  const handleVoiceQuickUdhar = (transcript: string) => {
    const parsed = parseVoiceUdhar(transcript);
    const parsedName = parsed.name || transcript;
    setCustName(parsedName);
    const matched = customers.find(
      (c) => c.name.trim().toLowerCase() === parsedName.trim().toLowerCase() && Boolean(c.phone?.trim())
    );
    if (matched) {
      setCustPhone(matched.phone);
    }
    setCustAmount(parsed.amount ? String(parsed.amount) : '');
    setCustNote(transcript);
    setVoiceBanner(`"${transcript}"`);
    setShowAddModal(true);
  };

  const handleAddNameChange = (nextName: string) => {
    setCustName(nextName);
    if (!custPhone.trim() && nextName.trim()) {
      const matched = customers.find(
        (c) => c.name.trim().toLowerCase() === nextName.trim().toLowerCase() && Boolean(c.phone?.trim())
      );
      if (matched) {
        setCustPhone(matched.phone);
      }
    }
  };

  const handleDirectSendMessage = (customer: UdharCustomer) => {
    const rawDigits = (customer.phone || '').replace(/\D/g, '');
    if (rawDigits.length < 10) {
      setSharingCustomer(customer);
      return;
    }
    const targetPhone10 = rawDigits.slice(-10);
    const result = sendUdharMessageOnly(customer, settings, targetPhone10, bills);
    if (result.method === 'queued-offline') {
      if (uid) {
        enqueueWhatsAppPdf({
          uid,
          category: settings.category,
          kind: 'udhar',
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: targetPhone10,
          amount: customer.balanceDue,
          filename: result.filename,
          messageText: result.messageText,
        });
      }
      setCardShareStatus((prev) => ({
        ...prev,
        [customer.id]: {
          kind: 'offline',
          text: `Offline: Udhar message queued for +91 ${targetPhone10}.`,
        },
      }));
    } else {
      setCardShareStatus((prev) => ({
        ...prev,
        [customer.id]: {
          kind: 'success',
          text: `WhatsApp opened directly for +91 ${targetPhone10} with itemized Udhar message.`,
        },
      }));
    }
  };

  const handleDirectSendPdf = async (customer: UdharCustomer) => {
    const rawDigits = (customer.phone || '').replace(/\D/g, '');
    if (rawDigits.length < 10) {
      setSharingCustomer(customer);
      return;
    }
    const targetPhone10 = rawDigits.slice(-10);

    setSendingCustomerId(customer.id);
    try {
      const result = await shareUdharOnWhatsApp(customer, settings, targetPhone10, bills);
      if (result.method === 'queued-offline') {
        if (uid) {
          enqueueWhatsAppPdf({
            uid,
            category: settings.category,
            kind: 'udhar',
            customerId: customer.id,
            customerName: customer.name,
            customerPhone: targetPhone10,
            amount: customer.balanceDue,
            filename: result.filename,
            messageText: result.messageText,
          });
        }
        setCardShareStatus((prev) => ({
          ...prev,
          [customer.id]: {
            kind: 'offline',
            text: `Offline: ${result.filename} downloaded & queued for +91 ${targetPhone10}.`,
          },
        }));
      } else if (result.method === 'native-share') {
        setCardShareStatus((prev) => ({
          ...prev,
          [customer.id]: {
            kind: 'success',
            text: `Actual PDF (${result.filename}) ready in Share Sheet — select ${customer.name} in WhatsApp.`,
          },
        }));
      } else if (result.method === 'whatsapp-web') {
        setCardShareStatus((prev) => ({
          ...prev,
          [customer.id]: {
            kind: 'success',
            text: `${result.filename} downloaded & WhatsApp chat opened for +91 ${targetPhone10} — attach PDF in chat.`,
          },
        }));
      }
    } finally {
      setSendingCustomerId(null);
    }
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(custAmount);
    if (!custName.trim() || isNaN(amt) || amt <= 0) return;
    onAddUdhar({
      name: custName.trim(),
      phone: custPhone.replace(/\D/g, '').slice(-10),
      amount: amt,
      note: custNote.trim() || 'Credit items',
    });
    setShowAddModal(false);
    setCustName('');
    setCustPhone('');
    setCustAmount('');
    setCustNote('');
    setVoiceBanner('');
  };

  const handleReceiveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingCustomer) return;
    const amt = Number(payAmount);
    if (isNaN(amt) || amt <= 0) return;
    onReceivePayment({
      customerId: payingCustomer.id,
      amount: Math.min(payingCustomer.balanceDue, amt),
      paymentMode: payMode,
      note: `Payment received via ${payMode.toUpperCase()}`,
    });
    setPayingCustomer(null);
    setPayAmount('');
  };

  const renderCustomerCard = (c: UdharCustomer, isPending: boolean) => {
    const isExpanded = expandedId === c.id;
    const latestCredit = c.history.find((tx) => tx.type === 'credit_given');
    const overdueDays = isPending ? getOverdueDays(c) : 0;

    return (
      <div
        key={c.id}
        className={`p-4 rounded-[16px] border bg-white shadow-[0_10px_24px_rgba(15,61,46,0.05)] space-y-3 transition ${
          overdueDays >= 15 ? 'border-[#D9694A]/45' : 'border-[#0F3D2E]/12'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="font-display font-bold text-xl text-[#0F3D2E] truncate">
                {c.name}
              </div>
              {overdueDays >= 15 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#D9694A] text-white text-[10px] font-mono-num font-semibold uppercase">
                  <AlertTriangle className="w-3 h-3" />
                  Overdue {overdueDays}d
                </span>
              ) : overdueDays >= 7 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F4EEDF] border border-[#C9A24B]/45 text-[#0F3D2E] text-[10px] font-mono-num font-semibold uppercase">
                  <Clock className="w-3 h-3" />
                  {overdueDays}d pending
                </span>
              ) : null}
            </div>
            <div className="text-xs text-[#6B726F] font-mono-num">
              {c.phone || 'No mobile'} · {c.history.length} entries
            </div>
            {latestCredit && (
              <div className="inline-block mt-1.5 px-2.5 py-0.5 rounded-[6px] bg-[#FAF6EE] border border-[#0F3D2E]/10 text-xs font-medium text-[#1E1E1E] line-clamp-2">
                Items: {latestCredit.note}
              </div>
            )}
          </div>

          <div className="text-right shrink-0">
            {isPending ? (
              <>
                <div className="text-lg font-bold font-mono-num tabular-nums text-[#D9694A]">
                  {formatINR(c.balanceDue)}
                </div>
                <span className="inline-block px-2 py-0.5 rounded-full bg-[#FBF0ED] border border-[#D9694A]/35 text-[10px] font-mono-num font-semibold uppercase text-[#D9694A]">
                  Pending
                </span>
              </>
            ) : (
              <>
                <div className="text-base font-bold font-mono-num tabular-nums text-[#0F3D2E]">
                  {formatINR(0)}
                </div>
                <span className="inline-block px-2 py-0.5 rounded-full bg-[#E8EFEA] border border-[#0F3D2E]/25 text-[10px] font-mono-num font-semibold uppercase text-[#0F3D2E]">
                  Settled
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {isPending ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setPayingCustomer(c);
                  setPayAmount(String(c.balanceDue));
                  setPayMode('cash');
                }}
                className="min-h-[40px] px-3.5 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 transition"
              >
                <Wallet className="w-3.5 h-3.5 text-[#C9A24B]" />
                <span>{t(lang, 'udharReceiveBtn')}</span>
              </button>

              <button
                type="button"
                onClick={() => handleDirectSendMessage(c)}
                title={
                  c.phone
                    ? `Send itemized Udhar message directly to +91 ${c.phone}`
                    : 'Enter mobile number once & send WhatsApp message'
                }
                className="min-h-[40px] px-3 rounded-[10px] border border-[#0F3D2E]/20 bg-[#E8EFEA] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#dce7e0] transition"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#0F3D2E]" />
                <span>Send Message</span>
              </button>

              <button
                type="button"
                disabled={sendingCustomerId === c.id}
                onClick={() => void handleDirectSendPdf(c)}
                title={
                  c.phone
                    ? `Send actual Udhar PDF file to +91 ${c.phone}`
                    : 'Enter mobile number once & send Udhar PDF'
                }
                className="min-h-[40px] px-3 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#eae0c9] disabled:opacity-60 transition"
              >
                <FileText className="w-3.5 h-3.5 text-[#0F3D2E]" />
                <span>{sendingCustomerId === c.id ? 'Preparing...' : 'Send PDF'}</span>
              </button>

              <button
                type="button"
                onClick={() => setSharingCustomer(c)}
                title="Edit phone number or download PDF"
                aria-label="Edit phone number or download PDF"
                className="min-h-[40px] min-w-[40px] px-2.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#FAF6EE] inline-flex items-center justify-center transition"
              >
                <Phone className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCustName(c.name);
                setCustPhone(c.phone);
                setCustAmount('');
                setCustNote('');
                setShowAddModal(true);
              }}
              className="min-h-[40px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#F4EEDF] transition"
            >
              <Plus className="w-3.5 h-3.5 text-[#0F3D2E]" />
              <span>{t(lang, 'udharAddBtn')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setExpandedId(isExpanded ? null : c.id)}
            className="min-h-[40px] px-2.5 rounded-[8px] border border-transparent text-xs font-mono-num font-semibold uppercase text-[#6B726F] hover:border-[#0F3D2E]/15 hover:bg-[#FAF6EE] hover:text-[#0F3D2E] inline-flex items-center gap-1 ml-auto transition"
          >
            <span>{t(lang, 'udharHistoryBtn')}</span>
            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {cardShareStatus[c.id] && (
          <div
            className={`flex items-start gap-2 px-3 py-2 rounded-[10px] border text-xs font-medium ${
              cardShareStatus[c.id].kind === 'offline'
                ? 'bg-[#FBF0ED] border-[#D9694A]/35 text-[#1E1E1E]'
                : 'bg-[#E8EFEA] border-[#0F3D2E]/20 text-[#0F3D2E]'
            }`}
          >
            {cardShareStatus[c.id].kind === 'offline' ? (
              <WifiOff className="w-3.5 h-3.5 text-[#D9694A] shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0F3D2E] shrink-0 mt-0.5" />
            )}
            <span>{cardShareStatus[c.id].text}</span>
          </div>
        )}

        {isExpanded && (
          <div className="pt-3 border-t border-[#0F3D2E]/10 space-y-2">
            {c.history.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between text-xs gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-[#1E1E1E] truncate">{tx.note}</div>
                  <div className="text-[11px] font-mono-num text-[#6B726F]">
                    {new Date(tx.createdAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <span
                  className={`font-mono-num font-bold tabular-nums shrink-0 ${
                    tx.type === 'credit_given' ? 'text-[#D9694A]' : 'text-[#0F3D2E]'
                  }`}
                >
                  {tx.type === 'credit_given' ? '+' : '-'}
                  {formatINR(tx.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-bold text-[#0F3D2E]">
            {t(lang, 'udharTitle')}
          </h2>
          <p className="text-xs text-[#6B726F] font-medium">{t(lang, 'udharSubtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <VoiceMicButton
            lang={lang}
            compact={false}
            label="Voice Add Udhar"
            onTranscript={handleVoiceQuickUdhar}
          />
          <button
            type="button"
            onClick={() => {
              setCustName('');
              setCustPhone('');
              setCustAmount('');
              setCustNote('');
              setVoiceBanner('');
              setShowAddModal(true);
            }}
            className="min-h-[44px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] inline-flex items-center gap-1.5 transition"
          >
            <Plus className="w-4 h-4 text-[#C9A24B]" />
            <span>{t(lang, 'udharAddBtn')}</span>
          </button>
        </div>
      </div>

      {/* Summary Cards + Search */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#FBF0ED] rounded-[16px] border border-[#D9694A]/30 shadow-[0_10px_24px_rgba(15,61,46,0.05)] p-4">
          <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F]">
            {t(lang, 'udharPendingTotal')}
          </div>
          <div className="mt-1 text-2xl font-bold font-mono-num tabular-nums text-[#D9694A]">
            {formatINR(totals.pending)}
          </div>
        </div>

        <div className="bg-[#E8EFEA] rounded-[16px] border border-[#0F3D2E]/20 shadow-[0_10px_24px_rgba(15,61,46,0.05)] p-4">
          <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#0F3D2E]">
            {t(lang, 'udharCollectedTotal')}
          </div>
          <div className="mt-1 text-2xl font-bold font-mono-num tabular-nums text-[#0F3D2E]">
            {formatINR(totals.collected)}
          </div>
        </div>

        <div className="bg-white rounded-[16px] border border-[#0F3D2E]/12 shadow-[0_10px_24px_rgba(15,61,46,0.05)] p-3 flex items-center gap-2">
          <Search className="w-4 h-4 text-[#6B726F] shrink-0 ml-1" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(lang, 'customerNamePlaceholder')}
            className="w-full min-h-[40px] text-sm bg-transparent focus:outline-none text-[#1E1E1E] font-medium"
          />
          <VoiceMicButton lang={lang} onTranscript={(txt) => setSearch(txt)} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-medium text-[#1E1E1E] bg-white border border-[#0F3D2E]/12 rounded-[12px] px-4 py-2.5 shadow-sm flex-1 min-w-[260px]">
          {t(lang, 'udharVoicePrompt')}
        </p>

        <div className="inline-flex items-center gap-1 p-1 bg-white rounded-[10px] border border-[#0F3D2E]/15">
          {[
            {id: 'all' as const, label: `All (${allPendingWithDays.length})`},
            {id: '7d' as const, label: `Overdue 7d+ (${overdueCounts.over7})`},
            {id: '15d' as const, label: `Overdue 15d+ (${overdueCounts.over15})`},
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setOverdueFilter(tab.id)}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-mono-num font-semibold uppercase transition whitespace-nowrap ${
                overdueFilter === tab.id
                  ? tab.id === '15d'
                    ? 'bg-[#D9694A] text-white'
                    : 'bg-[#0F3D2E] text-white'
                  : 'text-[#6B726F] hover:text-[#0F3D2E]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {overdueCounts.over7 > 0 && overdueFilter === 'all' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-[12px] border border-[#D9694A]/35 bg-[#FBF0ED] text-xs font-mono-num font-semibold text-[#1E1E1E]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#D9694A] shrink-0" />
            <span>
              {overdueCounts.over7} customer(s) have Udhar pending for 7+ days ({overdueCounts.over15}{' '}
              for 15+ days). Tap Send Message or Send PDF to remind them on WhatsApp.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOverdueFilter('7d')}
            className="px-3 py-1 rounded-full border border-[#D9694A]/35 bg-white text-[11px] uppercase text-[#D9694A] hover:bg-[#F4EEDF] hover:text-[#0F3D2E] transition"
          >
            Show Overdue →
          </button>
        </div>
      )}

      {/* Two Separate Columns: Pending Udhar vs Settled Customers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <UserX className="w-4 h-4 text-[#D9694A]" />
              <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                {t(lang, 'udharPendingCol')}
              </h3>
            </div>
            <span className="px-2.5 py-0.5 rounded-full border border-[#D9694A]/35 bg-[#FBF0ED] text-xs font-mono-num font-semibold text-[#D9694A]">
              {pendingCustomers.length}
            </span>
          </div>

          {pendingCustomers.length === 0 ? (
            <div className="p-6 rounded-[16px] border border-[#0F3D2E]/12 bg-white text-sm font-medium text-[#6B726F] text-center">
              {t(lang, 'udharNoPending')}
            </div>
          ) : (
            <div className="space-y-3">
              {pendingCustomers.map((c) => renderCustomerCard(c, true))}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#0F3D2E]" />
              <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                {t(lang, 'udharSettledCol')}
              </h3>
            </div>
            <span className="px-2.5 py-0.5 rounded-full border border-[#0F3D2E]/20 bg-[#E8EFEA] text-xs font-mono-num font-semibold text-[#0F3D2E]">
              {settledCustomers.length}
            </span>
          </div>

          {settledCustomers.length === 0 ? (
            <div className="p-6 rounded-[16px] border border-[#0F3D2E]/12 bg-white text-sm font-medium text-[#6B726F] text-center">
              {t(lang, 'udharNoSettled')}
            </div>
          ) : (
            <div className="space-y-3">
              {settledCustomers.map((c) => renderCustomerCard(c, false))}
            </div>
          )}
        </section>
      </div>

      {/* Add Udhar Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
              <h3 className="font-display font-bold text-2xl text-[#0F3D2E]">
                {t(lang, 'udharAddBtn')}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="p-5 space-y-4">
              {voiceBanner && (
                <div className="text-xs font-medium text-[#0F3D2E] bg-[#F4EEDF] border border-[#C9A24B]/45 rounded-[10px] px-3.5 py-2">
                  Voice captured: {voiceBanner}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                  {t(lang, 'customerNameLabel')}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={custName}
                    onChange={(e) => handleAddNameChange(e.target.value)}
                    placeholder={t(lang, 'customerNamePlaceholder')}
                    className="flex-1 min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                  <VoiceMicButton
                    lang={lang}
                    onTranscript={(txt) => {
                      const p = parseVoiceUdhar(txt);
                      handleAddNameChange(p.name || txt);
                      if (p.amount) setCustAmount(String(p.amount));
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    {t(lang, 'udharAmountLabel')}
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="any"
                    value={custAmount}
                    onChange={(e) => setCustAmount(e.target.value)}
                    placeholder="500"
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                    {t(lang, 'mobileNumber')}
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={custPhone}
                    onChange={(e) => setCustPhone(e.target.value.replace(/\D/g, ''))}
                    placeholder="98XXXXXXXX"
                    className="w-full min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                  {t(lang, 'udharNoteLabel')}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={custNote}
                    onChange={(e) => setCustNote(e.target.value)}
                    placeholder="e.g. Toor Dal 2kg, Sugar 1kg"
                    className="flex-1 min-h-[46px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
                  />
                  <VoiceMicButton lang={lang} onTranscript={(txt) => setCustNote(txt)} />
                </div>
              </div>

              <button
                type="submit"
                className="w-full min-h-[50px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
              >
                {t(lang, 'udharAddBtn')}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Receive Payment Modal */}
      {payingCustomer && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
              <div>
                <h3 className="font-display font-bold text-2xl text-[#0F3D2E]">
                  {t(lang, 'udharReceiveBtn')}
                </h3>
                <p className="text-xs font-mono-num text-[#6B726F]">
                  {payingCustomer.name} · Due {formatINR(payingCustomer.balanceDue)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingCustomer(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleReceiveSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1">
                  {t(lang, 'udharAmountLabel')}
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  max={payingCustomer.balanceDue}
                  step="any"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 font-mono-num text-lg font-bold text-[#0F3D2E] focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['cash', 'upi', 'bank'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPayMode(mode)}
                    className={`min-h-[44px] rounded-[10px] border text-xs font-mono-num font-semibold uppercase transition ${
                      payMode === mode
                        ? 'border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] shadow-sm'
                        : 'border-[#0F3D2E]/15 bg-white text-[#6B726F] hover:bg-[#FAF6EE]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              {payMode === 'upi' && payQrUrl && (
                <div className="text-center p-3.5 rounded-[14px] bg-[#FAF6EE] border border-[#0F3D2E]/12">
                  <img
                    src={payQrUrl}
                    alt="Udhar payment QR"
                    className="w-36 h-36 mx-auto border border-[#C9A24B]/45 rounded-[10px] bg-white p-1.5 object-contain"
                  />
                  <p className="text-xs font-mono-num text-[#0F3D2E] mt-2 font-semibold">
                    {formatINR(Number(payAmount) || 0)} ·{' '}
                    {readUpiQrPrefs(uid, settings.category).merchantName.trim() || settings.upiId}
                  </p>
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[50px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] inline-flex items-center justify-center gap-2 transition"
              >
                <CheckCircle2 className="w-4 h-4 text-[#C9A24B]" />
                <span>{t(lang, 'udharReceiveBtn')}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {sharingCustomer && (
        <WhatsAppShareModal
          lang={lang}
          uid={uid}
          settings={settings}
          udharCustomer={sharingCustomer}
          customers={customers}
          bills={bills}
          onSaveCustomerPhone={onUpdateCustomerPhone}
          onClose={() => setSharingCustomer(null)}
        />
      )}
    </div>
  );
};
