import React, {useMemo, useState} from 'react';
import {
  Ban,
  BookOpenCheck,
  Camera,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  MessageCircle,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {t} from '../i18n/translations';
import {
  AdminUser,
  BillRecord,
  Language,
  PaymentMode,
  ShopSettings,
  StockInLog,
  UdharCustomer,
} from '../types';
import {
  downloadBlobFile,
  formatINR,
  generateBillPdf,
  getLocalDateKey,
  printThermalReceipt,
} from '../utils/billing';
import {exportFilteredLedgerCsv, LedgerUdharTransaction} from '../utils/ledgerCsv';
import {WhatsAppShareModal} from './WhatsAppShareModal';

type DatePreset = 'all' | 'today' | '7d' | 'month' | 'custom';
type PaymentFilter = 'all' | PaymentMode;
type StatusFilter = 'all' | 'completed' | 'cancelled';

const DATE_PRESETS: {id: DatePreset; label: string}[] = [
  {id: 'all', label: 'All Dates'},
  {id: 'today', label: 'Today'},
  {id: '7d', label: 'Last 7 Days'},
  {id: 'month', label: 'This Month'},
  {id: 'custom', label: 'Custom'},
];

interface AdminLedgerViewProps {
  lang: Language;
  uid?: string;
  admin: AdminUser;
  settings: ShopSettings;
  bills: BillRecord[];
  stockLogs: StockInLog[];
  customers?: UdharCustomer[];
  onCancelBill: (billId: string) => void;
}

export const AdminLedgerView: React.FC<AdminLedgerViewProps> = ({
  lang,
  uid = '',
  admin,
  settings,
  bills,
  stockLogs,
  customers = [],
  onCancelBill,
}) => {
  const todayStr = getLocalDateKey();
  const [sharingBill, setSharingBill] = useState<BillRecord | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [exportNotice, setExportNotice] = useState('');

  const last7DateKeys = useMemo(() => {
    const keys = new Set<string>();
    const base = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      keys.add(getLocalDateKey(d));
    }
    return keys;
  }, [todayStr]);

  const matchesDateFilter = (iso: string): boolean => {
    if (datePreset === 'all') return true;
    const dk = getLocalDateKey(iso);
    if (!dk) return false;
    if (datePreset === 'today') return dk === todayStr;
    if (datePreset === '7d') return last7DateKeys.has(dk);
    if (datePreset === 'month') return dk.startsWith(todayStr.slice(0, 7));
    if (datePreset === 'custom') {
      if (customFrom && dk < customFrom) return false;
      if (customTo && dk > customTo) return false;
      return true;
    }
    return true;
  };

  const allUdharTransactions = useMemo<LedgerUdharTransaction[]>(() => {
    return customers
      .flatMap((cust) =>
        cust.history.map((tx) => ({
          ...tx,
          customerId: cust.id,
          customerName: cust.name,
          customerPhone: cust.phone,
        }))
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [customers]);

  const filteredBills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bills.filter((bill) => {
      if (!matchesDateFilter(bill.createdAt)) return false;
      if (paymentFilter !== 'all' && bill.paymentMode !== paymentFilter) return false;
      if (statusFilter !== 'all' && bill.status !== statusFilter) return false;
      if (q) {
        const matchesMeta =
          bill.billNumber.toLowerCase().includes(q) ||
          (bill.customerName && bill.customerName.toLowerCase().includes(q)) ||
          (bill.customerPhone && bill.customerPhone.toLowerCase().includes(q)) ||
          bill.paymentMode.toLowerCase().includes(q);
        const matchesItems = bill.items.some((i) => i.name.toLowerCase().includes(q));
        if (!matchesMeta && !matchesItems) return false;
      }
      return true;
    });
  }, [bills, searchQuery, datePreset, customFrom, customTo, paymentFilter, statusFilter, last7DateKeys, todayStr]);

  const filteredUdharTxs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allUdharTransactions.filter((tx) => {
      if (!matchesDateFilter(tx.createdAt)) return false;
      const isReversal = tx.id.startsWith('utx-rev-');
      if (statusFilter === 'cancelled' && !isReversal) return false;
      if (statusFilter === 'completed' && isReversal) return false;

      if (paymentFilter === 'split') return false;
      if (paymentFilter === 'udhar' && tx.type !== 'credit_given') return false;
      if (paymentFilter === 'cash' || paymentFilter === 'upi' || paymentFilter === 'bank') {
        if (tx.type !== 'payment_received' || isReversal) return false;
        const mode = tx.paymentMode || 'cash';
        if (mode !== paymentFilter) return false;
      }

      if (q) {
        const hay = [tx.customerName, tx.customerPhone, tx.note, tx.billNumber || '', tx.paymentMode || '']
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    allUdharTransactions,
    searchQuery,
    datePreset,
    customFrom,
    customTo,
    paymentFilter,
    statusFilter,
    last7DateKeys,
    todayStr,
  ]);

  const filteredStockLogs = useMemo(() => {
    if (paymentFilter !== 'all' || statusFilter !== 'all') return [];
    const q = searchQuery.trim().toLowerCase();
    return stockLogs.filter((log) => {
      if (!matchesDateFilter(log.createdAt)) return false;
      if (q) {
        const matchesNote = log.supplierNote.toLowerCase().includes(q);
        const matchesItems = log.items.some((i) => i.productName.toLowerCase().includes(q));
        if (!matchesNote && !matchesItems) return false;
      }
      return true;
    });
  }, [stockLogs, searchQuery, datePreset, customFrom, customTo, paymentFilter, statusFilter, last7DateKeys, todayStr]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    datePreset !== 'all' ||
    paymentFilter !== 'all' ||
    statusFilter !== 'all';

  const totalFilteredRecords =
    filteredBills.length + filteredUdharTxs.length + filteredStockLogs.length;

  const resetFilters = () => {
    setSearchQuery('');
    setDatePreset('all');
    setCustomFrom('');
    setCustomTo('');
    setPaymentFilter('all');
    setStatusFilter('all');
  };

  const todayStats = useMemo(() => {
    const todaysActiveBills = bills.filter(
      (b) => getLocalDateKey(b.createdAt) === todayStr && b.status === 'completed'
    );
    let cashTotal = 0;
    let onlineTotal = 0;
    let udharTotal = 0;
    for (const b of todaysActiveBills) {
      if (b.paymentMode === 'split' && b.paymentSplit) {
        cashTotal += Number(b.paymentSplit.cash) || 0;
        onlineTotal += (Number(b.paymentSplit.upi) || 0) + (Number(b.paymentSplit.bank) || 0);
        udharTotal += Number(b.paymentSplit.udhar) || 0;
      } else if (b.paymentMode === 'cash') {
        cashTotal += b.totalAmount;
      } else if (b.paymentMode === 'upi' || b.paymentMode === 'bank') {
        onlineTotal += b.totalAmount;
      } else if (b.paymentMode === 'udhar') {
        udharTotal += b.totalAmount;
      }
    }

    const stockSoldToday = todaysActiveBills.reduce(
      (s, b) => s + b.items.reduce((acc, item) => acc + item.quantity, 0),
      0
    );

    const stockInToday = stockLogs
      .filter((log) => getLocalDateKey(log.createdAt) === todayStr)
      .reduce((s, log) => s + log.items.reduce((acc, item) => acc + item.addedQty, 0), 0);

    return {
      billCount: todaysActiveBills.length,
      cashTotal,
      onlineTotal,
      udharTotal,
      stockSoldToday: Number(stockSoldToday.toFixed(2)),
      stockInToday: Number(stockInToday.toFixed(2)),
    };
  }, [bills, stockLogs, todayStr]);

  const handleDownloadBillPdf = (bill: BillRecord) => {
    const {blob, filename} = generateBillPdf(bill, settings, lang);
    downloadBlobFile(blob, filename);
  };

  const handleExportCsv = () => {
    const dateLabel =
      datePreset === 'custom'
        ? `${customFrom || 'Start'} to ${customTo || 'Today'}`
        : DATE_PRESETS.find((p) => p.id === datePreset)?.label || 'All Dates';
    const filterSummary = [
      `Date: ${dateLabel}`,
      `Mode: ${paymentFilter.toUpperCase()}`,
      `Bill Status: ${statusFilter.toUpperCase()}`,
      searchQuery.trim() ? `Search: "${searchQuery.trim()}"` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    const filename = exportFilteredLedgerCsv({
      settings,
      adminName: admin.name,
      filterSummary,
      bills: filteredBills,
      udharTransactions: filteredUdharTxs,
      stockLogs: filteredStockLogs,
    });

    const txCount = filteredUdharTxs.length + filteredStockLogs.length;
    setExportNotice(
      `Exported ${filename} (${filteredBills.length} bills, ${txCount} transactions)`
    );
    setTimeout(() => setExportNotice(''), 4500);
  };

  return (
    <div className="space-y-6 pb-20 lg:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl font-bold text-[#0F3D2E]">
            {t(lang, 'adminSummaryTitle')}
          </h2>
          <p className="text-xs font-mono-num text-[#6B726F]">
            Primary Admin: {admin.name}
            {admin.phone || admin.email ? ` (${admin.phone || admin.email})` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={totalFilteredRecords === 0}
          title={
            totalFilteredRecords === 0
              ? 'No filtered bills or transactions to export'
              : 'Export filtered bills and transactions as a CSV spreadsheet'
          }
          className="min-h-[44px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white font-mono-num text-xs font-semibold uppercase tracking-[0.05em] inline-flex items-center gap-2 whitespace-nowrap shrink-0 shadow-[0_6px_16px_rgba(15,61,46,0.16)] disabled:opacity-40 disabled:pointer-events-none active:scale-[0.98] transition"
        >
          <FileSpreadsheet className="w-4 h-4 text-[#C9A24B] shrink-0" />
          <span>Export CSV</span>
        </button>
      </div>

      {exportNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-4 py-3 rounded-[12px] bg-[#E8EFEA] border border-[#0F3D2E]/25 text-xs sm:text-sm font-medium text-[#0F3D2E]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
            <span className="truncate">{exportNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportNotice('')}
            aria-label="Dismiss export notice"
            className="p-1 text-[#0F3D2E]/70 hover:text-[#0F3D2E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary Figures */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-[16px] border border-[#0F3D2E]/12 shadow-[0_10px_24px_rgba(15,61,46,0.05)] p-4">
          <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F]">
            {t(lang, 'todayCash')}
          </div>
          <div className="mt-1 text-xl font-bold font-mono-num tabular-nums text-[#0F3D2E]">
            {formatINR(todayStats.cashTotal)}
          </div>
        </div>

        <div className="bg-[#F4EEDF] rounded-[16px] border border-[#C9A24B]/45 shadow-[0_10px_24px_rgba(15,61,46,0.05)] p-4">
          <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#0F3D2E]">
            {t(lang, 'todayOnline')}
          </div>
          <div className="mt-1 text-xl font-bold font-mono-num tabular-nums text-[#0F3D2E]">
            {formatINR(todayStats.onlineTotal)}
          </div>
        </div>

        <div className="bg-[#FBF0ED] rounded-[16px] border border-[#D9694A]/30 shadow-[0_10px_24px_rgba(15,61,46,0.05)] p-4">
          <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F]">
            {t(lang, 'todayUdhar')}
          </div>
          <div className="mt-1 text-xl font-bold font-mono-num tabular-nums text-[#D9694A]">
            {formatINR(todayStats.udharTotal)}
          </div>
        </div>

        <div className="bg-white rounded-[16px] border border-[#0F3D2E]/12 shadow-[0_10px_24px_rgba(15,61,46,0.05)] p-4">
          <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F]">
            {t(lang, 'todayBills')}
          </div>
          <div className="mt-1 text-xl font-bold font-mono-num tabular-nums text-[#0F3D2E]">
            {todayStats.billCount}
          </div>
        </div>

        <div className="bg-[#0F3D2E] text-white rounded-[16px] border border-[#0F3D2E] shadow-[0_12px_28px_rgba(15,61,46,0.16)] p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#C9A24B]">
            {t(lang, 'stockMovement')}
          </div>
          <div className="mt-1.5 text-xs font-mono-num space-y-0.5 tabular-nums">
            <div>
              {t(lang, 'stockInWord')}:{' '}
              <strong className="text-[#C9A24B]">+{todayStats.stockInToday}</strong>
            </div>
            <div>
              {t(lang, 'stockSoldWord')}: <strong>-{todayStats.stockSoldToday}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Ledger Filter Controls */}
      <section
        aria-label="Filter bills and transactions"
        className="bg-white rounded-[16px] border border-[#0F3D2E]/12 shadow-[0_8px_22px_rgba(15,61,46,0.04)] p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-[#6B726F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search bill no, customer, phone, item, or note..."
              className="w-full min-h-[44px] pl-10 pr-9 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/40 text-sm text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:border-[#0F3D2E] focus:bg-white transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B726F] hover:text-[#0F3D2E]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filter by payment mode"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as PaymentFilter)}
              className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
            >
              <option value="all">All Payment Modes</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI / Online</option>
              <option value="bank">Bank Transfer</option>
              <option value="udhar">Udhar (Credit)</option>
              <option value="split">Split Payment</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filter by bill status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="w-full min-h-[44px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
            >
              <option value="all">All Status</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled / Reversed</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {DATE_PRESETS.map((preset) => {
              const active = datePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDatePreset(preset.id)}
                  className={`min-h-[40px] px-3 rounded-[8px] border text-xs font-mono-num font-semibold whitespace-nowrap transition ${
                    active
                      ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                      : 'bg-[#FAF6EE] border-[#0F3D2E]/12 text-[#0F3D2E] hover:border-[#C9A24B]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 text-xs font-mono-num text-[#6B726F]">
            <span>
              {filteredBills.length} bills · {filteredUdharTxs.length} udhar ·{' '}
              {filteredStockLogs.length} stock logs
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[40px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-xs font-mono-num font-semibold text-[#D9694A] hover:bg-[#FBF0ED] inline-flex items-center gap-1.5 whitespace-nowrap transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {datePreset === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#0F3D2E]/10">
            <label className="flex items-center gap-2 text-xs font-mono-num font-semibold text-[#6B726F]">
              <span className="w-12 shrink-0">From</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="flex-1 min-h-[40px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-mono-num font-semibold text-[#6B726F]">
              <span className="w-12 shrink-0">To</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="flex-1 min-h-[40px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
              />
            </label>
          </div>
        )}
      </section>

      {/* Bills List */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#0F3D2E]" />
            <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
              {t(lang, 'recentBills')}
            </h3>
          </div>
          <span className="text-xs font-mono-num font-semibold text-[#0F3D2E] tabular-nums">
            {hasActiveFilters
              ? `${filteredBills.length} of ${bills.length} shown`
              : `${bills.length} total`}
          </span>
        </div>

        {filteredBills.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-[#6B726F]">
              {bills.length === 0
                ? 'No bills recorded yet for this shop.'
                : 'No bills match the current filters.'}
            </p>
            {bills.length > 0 && hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[40px] px-4 rounded-[8px] border border-[#0F3D2E]/15 bg-[#FAF6EE] text-xs font-mono-num font-semibold text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
              >
                Show All Bills
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#0F3D2E]/10">
            {filteredBills.map((bill) => {
              const isCancelled = bill.status === 'cancelled';
              return (
                <div
                  key={bill.id}
                  className={`px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isCancelled ? 'opacity-60 bg-[#FAF6EE]' : 'hover:bg-[#FAF6EE]/50 transition'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#1E1E1E]">
                      <span className="font-mono-num text-[#0F3D2E]">{bill.billNumber}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full border uppercase font-mono-num text-[10px] font-semibold ${
                          bill.paymentMode === 'udhar'
                            ? 'bg-[#FBF0ED] border-[#D9694A]/35 text-[#D9694A]'
                            : 'bg-[#F4EEDF] border-[#C9A24B]/45 text-[#0F3D2E]'
                        }`}
                      >
                        {bill.paymentMode}
                      </span>
                      {bill.paymentSplit && (
                        <span className="text-[11px] font-mono-num text-[#6B726F]">
                          (
                          {[
                            bill.paymentSplit.cash > 0 ? `Cash ₹${bill.paymentSplit.cash}` : '',
                            bill.paymentSplit.upi > 0 ? `UPI ₹${bill.paymentSplit.upi}` : '',
                            bill.paymentSplit.bank > 0 ? `Bank ₹${bill.paymentSplit.bank}` : '',
                            bill.paymentSplit.udhar > 0 ? `Udhar ₹${bill.paymentSplit.udhar}` : '',
                          ]
                            .filter(Boolean)
                            .join(' + ')}
                          )
                        </span>
                      )}
                      {bill.customerName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-xs text-[#6B726F]">{bill.customerName}</span>
                        </>
                      )}
                      {isCancelled && (
                        <span className="px-2 py-0.5 rounded-full bg-[#0F3D2E] text-white text-[10px] font-mono-num font-semibold uppercase">
                          {t(lang, 'cancelledLabel')}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#6B726F] truncate">
                      {new Date(bill.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {bill.items.map((i) => i.name).join(', ')}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span className="font-mono-num font-bold text-base tabular-nums text-[#0F3D2E]">
                      {formatINR(bill.totalAmount)}
                    </span>
                    {!isCancelled && (
                      <>
                        <button
                          type="button"
                          onClick={() => printThermalReceipt(bill, settings)}
                          title="Print 80mm thermal receipt"
                          className="min-h-[38px] px-2.5 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1 hover:bg-[#FAF6EE] transition"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Print</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadBillPdf(bill)}
                          title={t(lang, 'downloadPdf')}
                          className="min-h-[38px] px-2.5 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1 hover:bg-[#FAF6EE] transition"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSharingBill(bill)}
                          className="min-h-[38px] px-3 rounded-[8px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#eae0c9] transition"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>WhatsApp PDF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelBill(bill.id)}
                          className="min-h-[38px] px-3 rounded-[8px] border border-[#0F3D2E]/15 bg-white text-[#6B726F] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1 hover:bg-[#FBF0ED] hover:border-[#D9694A]/35 hover:text-[#D9694A] transition"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>{t(lang, 'cancelThisBill')}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Customer Udhar & Payment Transactions */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpenCheck className="w-4 h-4 text-[#0F3D2E]" />
            <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
              Udhar &amp; Payment Transactions
            </h3>
          </div>
          <span className="text-xs font-mono-num font-semibold text-[#0F3D2E] tabular-nums">
            {hasActiveFilters
              ? `${filteredUdharTxs.length} of ${allUdharTransactions.length} shown`
              : `${allUdharTransactions.length} total`}
          </span>
        </div>

        {filteredUdharTxs.length === 0 ? (
          <div className="p-8 text-center text-sm font-medium text-[#6B726F]">
            {allUdharTransactions.length === 0
              ? 'No customer Udhar or payment transactions recorded yet.'
              : 'No Udhar transactions match the current filters.'}
          </div>
        ) : (
          <div className="divide-y divide-[#0F3D2E]/10">
            {filteredUdharTxs.map((tx) => {
              const isPayment = tx.type === 'payment_received';
              const isReversal = tx.id.startsWith('utx-rev-');
              return (
                <div
                  key={`${tx.customerId}-${tx.id}`}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#FAF6EE]/50 transition"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#1E1E1E]">
                      <span>{tx.customerName}</span>
                      {tx.customerPhone && (
                        <>
                          <span aria-hidden="true" className="text-[#98A19D]">·</span>
                          <span className="text-xs font-mono-num text-[#6B726F]">
                            +91 {tx.customerPhone}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-[#98A19D]">·</span>
                      <span
                        className={`text-xs font-mono-num uppercase font-semibold ${
                          isReversal
                            ? 'text-[#6B726F]'
                            : isPayment
                            ? 'text-[#0F3D2E]'
                            : 'text-[#D9694A]'
                        }`}
                      >
                        {isReversal
                          ? 'Reversal'
                          : isPayment
                          ? `Received (${(tx.paymentMode || 'cash').toUpperCase()})`
                          : 'Credit Given'}
                      </span>
                      {tx.billNumber && (
                        <>
                          <span aria-hidden="true" className="text-[#98A19D]">·</span>
                          <span className="text-xs font-mono-num text-[#0F3D2E]">
                            {tx.billNumber}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-xs text-[#6B726F] truncate">
                      {new Date(tx.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {tx.note}
                    </div>
                  </div>
                  <div
                    className={`font-mono-num font-bold text-base tabular-nums shrink-0 ${
                      isReversal
                        ? 'text-[#6B726F]'
                        : isPayment
                        ? 'text-[#0F3D2E]'
                        : 'text-[#D9694A]'
                    }`}
                  >
                    {isPayment ? '+' : ''}
                    {formatINR(tx.amount)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Stock Camera Logs */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#0F3D2E]" />
            <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
              {t(lang, 'stockPhotoLogs')}
            </h3>
          </div>
          <span className="text-xs font-mono-num font-semibold text-[#0F3D2E] tabular-nums">
            {hasActiveFilters
              ? `${filteredStockLogs.length} of ${stockLogs.length} shown`
              : `${stockLogs.length} total`}
          </span>
        </div>

        {filteredStockLogs.length === 0 ? (
          <div className="p-8 text-center text-sm font-medium text-[#6B726F]">
            {stockLogs.length === 0
              ? 'Use Stock > Log Stock In (Camera) to record incoming deliveries for this shop.'
              : 'No stock-in logs match the current filters.'}
          </div>
        ) : (
          <div className="divide-y divide-[#0F3D2E]/10">
            {filteredStockLogs.map((log) => (
              <div key={log.id} className="px-5 py-4 flex items-start gap-4">
                {log.photoDataUrl ? (
                  <img
                    src={log.photoDataUrl}
                    alt={log.supplierNote}
                    className="w-16 h-16 rounded-[10px] object-cover border border-[#0F3D2E]/15 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-[10px] border border-[#0F3D2E]/12 bg-[#FAF6EE] flex items-center justify-center shrink-0 text-[#6B726F]">
                    <Camera className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-sm font-semibold text-[#1E1E1E]">{log.supplierNote}</div>
                  <div className="text-xs font-mono-num text-[#6B726F]">
                    {new Date(log.createdAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                  <div className="text-xs font-mono-num text-[#D9694A] font-semibold">
                    {log.items
                      .map((i) => {
                        const pricePart =
                          i.costPrice !== undefined || i.sellingPrice !== undefined
                            ? ` [Buy ₹${(i.costPrice ?? 0).toFixed(0)} → Sell ₹${(
                                i.sellingPrice ?? 0
                              ).toFixed(0)}]`
                            : '';
                        return `${i.productName} (+${i.addedQty} ${i.unit})${pricePart}`;
                      })
                      .join(' · ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {sharingBill && (
        <WhatsAppShareModal
          lang={lang}
          uid={uid}
          settings={settings}
          bill={sharingBill}
          customers={customers}
          onClose={() => setSharingBill(null)}
        />
      )}
    </div>
  );
};
