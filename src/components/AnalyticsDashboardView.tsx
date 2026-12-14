import React, {useMemo, useState} from 'react';
import {
  BarChart3,
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  MessageCircle,
  PackageCheck,
  Plus,
  Receipt,
  Search,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {t} from '../i18n/translations';
import {
  BillRecord,
  ExpenseCategory,
  Language,
  Product,
  ShopExpense,
  ShopSettings,
  UdharCustomer,
} from '../types';
import {downloadBlobFile, formatINR, getLocalDateKey} from '../utils/billing';
import {
  computePeriodReportBundle,
  computeSalesDashboardMetrics,
  CustomDateRange,
  DashboardDateRange,
  exportSalesExpensesCsv,
  generateComprehensiveSalesExpensesPdf,
  generateSalesReportPdf,
  ReportRange,
} from '../utils/salesAnalytics';
import {WhatsAppShareModal} from './WhatsAppShareModal';

interface AnalyticsDashboardViewProps {
  lang: Language;
  uid: string;
  settings: ShopSettings;
  bills: BillRecord[];
  products: Product[];
  customers: UdharCustomer[];
  expenses: ShopExpense[];
  onAddExpense: (expense: ShopExpense) => void;
  onDeleteExpense: (expenseId: string) => void;
  onGoToBilling: () => void;
  onGoToStock: () => void;
}

const RANGE_OPTIONS: {id: DashboardDateRange; label: string}[] = [
  {id: 'today', label: 'Today'},
  {id: '7d', label: 'Last 7 Days'},
  {id: '30d', label: 'Last 30 Days'},
  {id: 'month', label: 'This Month'},
  {id: 'custom', label: 'Custom'},
];

const EXPENSE_CATEGORIES: {id: ExpenseCategory; label: string}[] = [
  {id: 'rent', label: 'Shop Rent'},
  {id: 'electricity', label: 'Electricity'},
  {id: 'salary', label: 'Staff Salary'},
  {id: 'transport', label: 'Transport / Tempo'},
  {id: 'supplies', label: 'Bags & Supplies'},
  {id: 'other', label: 'Other Expense'},
];

interface RevenueChartDatum {
  dateKey: string;
  shortDay: string;
  label: string;
  axisLabel: string;
  income: number;
  cost: number;
  profit: number;
  billCount: number;
}

const RevenueTrendTooltip: React.FC<{
  active?: boolean;
  payload?: ReadonlyArray<{payload?: RevenueChartDatum}>;
}> = ({active, payload}) => {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  if (!datum) return null;

  return (
    <div className="rounded-[12px] border border-[#0F3D2E]/15 bg-white px-3.5 py-2.5 shadow-[0_12px_28px_rgba(15,61,46,0.14)] text-xs font-mono-num space-y-1.5 min-w-[175px]">
      <div className="flex items-center justify-between gap-3 border-b border-[#0F3D2E]/10 pb-1">
        <span className="font-bold text-[#0F3D2E]">
          {datum.shortDay}, {datum.label}
        </span>
        <span className="text-[11px] text-[#6B726F] tabular-nums">
          {datum.billCount} {datum.billCount === 1 ? 'bill' : 'bills'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-[#6B726F]">
          <span className="w-2.5 h-2.5 rounded-[2px] bg-[#0F3D2E]" aria-hidden="true" />
          Revenue
        </span>
        <span className="font-bold tabular-nums text-[#0F3D2E]">
          {formatINR(datum.income)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-[#6B726F]">
          <span className="w-2.5 h-2.5 rounded-[2px] bg-[#C9A24B]" aria-hidden="true" />
          Profit
        </span>
        <span className="font-bold tabular-nums text-[#0F3D2E]">
          {formatINR(datum.profit)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 pt-0.5 border-t border-[#0F3D2E]/8">
        <span className="text-[#6B726F]">Buy Cost</span>
        <span className="font-semibold tabular-nums text-[#1E1E1E]">
          {formatINR(datum.cost)}
        </span>
      </div>
    </div>
  );
};

export const AnalyticsDashboardView: React.FC<AnalyticsDashboardViewProps> = ({
  lang,
  uid,
  settings,
  bills,
  products,
  customers,
  expenses,
  onAddExpense,
  onDeleteExpense,
  onGoToBilling,
  onGoToStock,
}) => {
  const [range, setRange] = useState<DashboardDateRange>('today');
  const [customRange, setCustomRange] = useState<CustomDateRange>(() => {
    const today = getLocalDateKey();
    const weekAgoDate = new Date();
    weekAgoDate.setDate(weekAgoDate.getDate() - 6);
    return {
      fromDate: getLocalDateKey(weekAgoDate),
      toDate: today,
    };
  });
  const [defaultMarginPct, setDefaultMarginPct] = useState<number>(15);
  const [itemSearch, setItemSearch] = useState('');
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<'area' | 'bar'>('area');
  const [shareOpen, setShareOpen] = useState(false);

  const [expType, setExpType] = useState<ExpenseCategory>('electricity');
  const [expAmount, setExpAmount] = useState('');
  const [expMode, setExpMode] = useState<'cash' | 'upi' | 'bank'>('cash');
  const [expNote, setExpNote] = useState('');
  const [exportNotice, setExportNotice] = useState('');

  const metrics = useMemo(
    () => computeSalesDashboardMetrics(bills, products, defaultMarginPct, expenses),
    [bills, products, defaultMarginPct, expenses]
  );

  const periodReport = useMemo(
    () =>
      computePeriodReportBundle({
        bills,
        products,
        expenses,
        defaultMarginPercent: defaultMarginPct,
        range,
        customRange,
      }),
    [bills, products, expenses, defaultMarginPct, range, customRange]
  );

  const activeSummary = periodReport.summary;
  const activeExpenses = periodReport.expenses;
  const activeRangeDisplay =
    range === 'custom'
      ? periodReport.rangeLabel
      : RANGE_OPTIONS.find((r) => r.id === range)?.label || 'Today';

  const soldRows = useMemo(() => {
    const rows = periodReport.soldItems;
    const q = itemSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q));
  }, [periodReport.soldItems, itemSearch]);

  const revenueChartData = useMemo<RevenueChartDatum[]>(
    () =>
      metrics.daily7.map((d) => ({
        ...d,
        axisLabel: `${d.shortDay} ${d.label}`,
      })),
    [metrics.daily7]
  );

  const inspectedDay = useMemo(() => {
    if (selectedDayKey) {
      return metrics.daily7.find((d) => d.dateKey === selectedDayKey) || metrics.daily7[6];
    }
    return metrics.daily7[metrics.daily7.length - 1];
  }, [metrics.daily7, selectedDayKey]);

  const handleChartClick = (state: {activeTooltipIndex?: number | string | null}) => {
    if (state?.activeTooltipIndex === undefined || state?.activeTooltipIndex === null) return;
    const idx = Number(state.activeTooltipIndex);
    if (!Number.isNaN(idx) && revenueChartData[idx]) {
      setSelectedDayKey(revenueChartData[idx].dateKey);
    }
  };

  const handleDownloadComprehensivePdf = () => {
    const {blob, filename} = generateComprehensiveSalesExpensesPdf({
      report: periodReport,
      settings,
      range,
    });
    downloadBlobFile(blob, filename);
    setExportNotice(
      `Downloaded ${filename} (${periodReport.bills.length} bills, ${periodReport.expenses.length} expenses)`
    );
    setTimeout(() => setExportNotice(''), 5000);
  };

  const handleDownloadPresetPdf = (targetRange: ReportRange) => {
    const {blob, filename} = generateSalesReportPdf(metrics, settings, targetRange);
    downloadBlobFile(blob, filename);
  };

  const handleExportCsv = () => {
    const filename = exportSalesExpensesCsv(
      metrics,
      bills,
      expenses,
      settings,
      range,
      customRange,
      defaultMarginPct,
      products
    );
    setExportNotice(`Exported ${filename} for Excel / CA`);
    setTimeout(() => setExportNotice(''), 4000);
  };

  const handleAddExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!amt || isNaN(amt) || amt <= 0) return;
    const item: ShopExpense = {
      id: `exp-${Date.now()}`,
      category: settings.category,
      expenseType: expType,
      amount: Number(amt.toFixed(2)),
      note: expNote.trim() || EXPENSE_CATEGORIES.find((c) => c.id === expType)?.label || 'Expense',
      paymentMode: expMode,
      createdAt: new Date().toISOString(),
    };
    onAddExpense(item);
    setExpAmount('');
    setExpNote('');
  };

  const paymentRows = [
    {label: 'Cash', amount: activeSummary.cash, barColor: 'bg-[#0F3D2E]'},
    {label: 'UPI / Online', amount: activeSummary.upi, barColor: 'bg-[#C9A24B]'},
    {label: 'Bank Transfer', amount: activeSummary.bank, barColor: 'bg-[#6B726F]'},
    {label: 'Udhar (Credit)', amount: activeSummary.udhar, barColor: 'bg-[#D9694A]'},
  ];

  const exactPct =
    metrics.totalSoldLineCount > 0
      ? Math.round((metrics.exactCostCoverageCount / metrics.totalSoldLineCount) * 100)
      : 0;

  return (
    <div className="space-y-6 pb-24 lg:pb-8">
      {/* Header & Range / PDF Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#0F3D2E]">
            {t(lang, 'dashboardTitle')}
          </h2>
          <p className="text-xs font-mono-num text-[#6B726F] mt-0.5">
            {settings.shopName} · {metrics.todayKey} · Live shop register
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-white rounded-[10px] border border-[#0F3D2E]/15">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1.5 rounded-[8px] text-xs font-mono-num font-semibold uppercase transition whitespace-nowrap ${
                  range === opt.id
                    ? 'bg-[#0F3D2E] text-white'
                    : 'text-[#6B726F] hover:text-[#0F3D2E]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownloadComprehensivePdf}
            className="min-h-[42px] px-4 rounded-[10px] border border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#eae0c9] transition whitespace-nowrap"
          >
            <FileText className="w-4 h-4" />
            <span>Sales &amp; Expenses PDF</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[42px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#FAF6EE] transition whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>CSV / Excel</span>
          </button>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="min-h-[42px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase shadow-[0_6px_16px_rgba(15,61,46,0.18)] inline-flex items-center gap-1.5 transition whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4 text-[#C9A24B]" />
            <span>WhatsApp PDF</span>
          </button>
        </div>
      </div>

      {range === 'custom' && (
        <div className="p-3.5 rounded-[14px] border border-[#0F3D2E]/15 bg-white flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-mono-num font-semibold uppercase text-[#0F3D2E]">
              <Calendar className="w-4 h-4 text-[#C9A24B]" />
              <span>Custom Date Range</span>
            </span>
            <div className="flex items-center gap-2">
              <label className="text-[11px] font-mono-num font-semibold uppercase text-[#6B726F]">
                From
              </label>
              <input
                type="date"
                value={customRange.fromDate}
                max={customRange.toDate || undefined}
                onChange={(e) =>
                  setCustomRange((prev) => ({...prev, fromDate: e.target.value}))
                }
                className="min-h-[38px] px-2.5 rounded-[8px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 font-mono-num text-xs font-semibold text-[#0F3D2E] focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[11px] font-mono-num font-semibold uppercase text-[#6B726F]">
                To
              </label>
              <input
                type="date"
                value={customRange.toDate}
                min={customRange.fromDate || undefined}
                onChange={(e) =>
                  setCustomRange((prev) => ({...prev, toDate: e.target.value}))
                }
                className="min-h-[38px] px-2.5 rounded-[8px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 font-mono-num text-xs font-semibold text-[#0F3D2E] focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>
          </div>
          <div className="text-xs font-mono-num text-[#6B726F] tabular-nums">
            Showing <strong className="text-[#0F3D2E]">{periodReport.bills.length}</strong> bills
            &amp; <strong className="text-[#D9694A]">{periodReport.expenses.length}</strong>{' '}
            expenses ({periodReport.rangeLabel})
          </div>
        </div>
      )}

      {exportNotice && (
        <div className="px-4 py-2.5 rounded-[12px] border border-[#C9A24B]/45 bg-[#F4EEDF] text-xs font-mono-num font-semibold text-[#0F3D2E]">
          {exportNotice}
        </div>
      )}

      {/* Top 4 KPI Cards: Today Income, Today Profit, Last 7 Days Profit, 1-Month Income */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-[16px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F]">
            <span>{t(lang, 'todayIncomeLabel')}</span>
            <IndianRupee className="w-4 h-4 text-[#0F3D2E]" />
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono-num tabular-nums text-[#0F3D2E]">
            {formatINR(metrics.today.income)}
          </div>
          <div className="text-xs font-mono-num text-[#6B726F]">
            {metrics.today.billCount} bills · {metrics.today.unitsSold} units sold
          </div>
        </div>

        <div className="bg-[#E8EFEA] rounded-[16px] border border-[#0F3D2E]/20 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#0F3D2E]">
            <span>{t(lang, 'todayProfitLabel')}</span>
            <TrendingUp className="w-4 h-4 text-[#0F3D2E]" />
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono-num tabular-nums text-[#0F3D2E]">
            {formatINR(metrics.today.profit)}
          </div>
          <div className="text-xs font-mono-num font-semibold text-[#0F3D2E]">
            {metrics.today.marginPercent}% net margin today
          </div>
        </div>

        <div className="bg-[#FBF0ED] rounded-[16px] border border-[#D9694A]/30 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#D9694A]">
            <span>{t(lang, 'profit7DaysLabel')}</span>
            <BarChart3 className="w-4 h-4 text-[#D9694A]" />
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono-num tabular-nums text-[#D9694A]">
            {formatINR(metrics.last7Days.profit)}
          </div>
          <div className="text-xs font-mono-num text-[#1E1E1E]">
            7D Income: {formatINR(metrics.last7Days.income)} ({metrics.last7Days.marginPercent}%)
          </div>
        </div>

        <div className="bg-[#0F3D2E] text-white rounded-[16px] border border-[#0F3D2E] shadow-[0_14px_34px_rgba(15,61,46,0.18)] p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#C9A24B]">
            <span>{t(lang, 'monthlyIncomeLabel')}</span>
            <Receipt className="w-4 h-4 text-[#C9A24B]" />
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono-num tabular-nums text-white">
            {formatINR(metrics.last30Days.income)}
          </div>
          <div className="text-xs font-mono-num text-[#F4EEDF]">
            {t(lang, 'thisMonthLabel')}: {formatINR(metrics.thisMonth.income)} · Profit{' '}
            {formatINR(metrics.last30Days.profit)}
          </div>
        </div>
      </div>

      {/* Row 2: 7-Day Profit Chart + Payment Split & Buy-Cost Calibration */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* 7-Day Daily Profit & Income Chart (Recharts) */}
        <section className="lg:col-span-8 bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0F3D2E]/10 pb-3">
            <div>
              <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                {t(lang, 'chart7DaysTitle')}
              </h3>
              <p className="text-xs font-mono-num text-[#6B726F]">
                Hover or tap any day to inspect revenue, cost &amp; profit
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-3.5 text-[11px] font-mono-num font-semibold text-[#1E1E1E]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-[2px] bg-[#0F3D2E] inline-block" aria-hidden="true" />
                  Revenue
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-[2px] bg-[#C9A24B] inline-block" aria-hidden="true" />
                  Profit
                </span>
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-[10px] border border-[#0F3D2E]/12 bg-[#FAF6EE]">
                <button
                  type="button"
                  onClick={() => setChartMode('area')}
                  className={`min-h-[32px] px-2.5 rounded-[7px] text-[11px] font-mono-num font-semibold uppercase whitespace-nowrap transition ${
                    chartMode === 'area'
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-[#6B726F] hover:text-[#0F3D2E]'
                  }`}
                >
                  Trend
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('bar')}
                  className={`min-h-[32px] px-2.5 rounded-[7px] text-[11px] font-mono-num font-semibold uppercase whitespace-nowrap transition ${
                    chartMode === 'bar'
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-[#6B726F] hover:text-[#0F3D2E]'
                  }`}
                >
                  Bars
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Recharts Canvas */}
          <div className="w-full h-[250px] sm:h-[270px] min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'area' ? (
                <AreaChart
                  data={revenueChartData}
                  margin={{top: 12, right: 12, left: 0, bottom: 4}}
                  onClick={handleChartClick}
                >
                  <defs>
                    <linearGradient id="smartshopRevenueGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0F3D2E" stopOpacity={0.26} />
                      <stop offset="95%" stopColor="#0F3D2E" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="smartshopProfitGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#C9A24B" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#C9A24B" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(15, 61, 46, 0.08)" />
                  <XAxis
                    dataKey="axisLabel"
                    tick={{fill: '#6B726F', fontSize: 11, fontFamily: 'JetBrains Mono, monospace'}}
                    tickLine={false}
                    axisLine={{stroke: 'rgba(15, 61, 46, 0.14)'}}
                    interval={0}
                  />
                  <YAxis
                    tickFormatter={(v: number) =>
                      v >= 1000 ? `₹${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `₹${v}`
                    }
                    tick={{fill: '#6B726F', fontSize: 11, fontFamily: 'JetBrains Mono, monospace'}}
                    tickLine={false}
                    axisLine={false}
                    width={54}
                  />
                  <Tooltip
                    content={<RevenueTrendTooltip />}
                    cursor={{stroke: '#C9A24B', strokeWidth: 1.5, strokeDasharray: '4 4'}}
                  />
                  <Area
                    type="monotone"
                    dataKey="income"
                    name="Revenue"
                    stroke="#0F3D2E"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#smartshopRevenueGrad)"
                    activeDot={{r: 6, fill: '#0F3D2E', stroke: '#FFFFFF', strokeWidth: 2}}
                  />
                  <Area
                    type="monotone"
                    dataKey="profit"
                    name="Profit"
                    stroke="#C9A24B"
                    strokeWidth={2.25}
                    fillOpacity={1}
                    fill="url(#smartshopProfitGrad)"
                    activeDot={{r: 5, fill: '#C9A24B', stroke: '#0F3D2E', strokeWidth: 1.5}}
                  />
                </AreaChart>
              ) : (
                <BarChart
                  data={revenueChartData}
                  margin={{top: 12, right: 12, left: 0, bottom: 4}}
                  onClick={handleChartClick}
                  barGap={4}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(15, 61, 46, 0.08)" />
                  <XAxis
                    dataKey="axisLabel"
                    tick={{fill: '#6B726F', fontSize: 11, fontFamily: 'JetBrains Mono, monospace'}}
                    tickLine={false}
                    axisLine={{stroke: 'rgba(15, 61, 46, 0.14)'}}
                    interval={0}
                  />
                  <YAxis
                    tickFormatter={(v: number) =>
                      v >= 1000 ? `₹${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `₹${v}`
                    }
                    tick={{fill: '#6B726F', fontSize: 11, fontFamily: 'JetBrains Mono, monospace'}}
                    tickLine={false}
                    axisLine={false}
                    width={54}
                  />
                  <Tooltip
                    content={<RevenueTrendTooltip />}
                    cursor={{fill: 'rgba(201, 162, 75, 0.12)'}}
                  />
                  <Bar
                    dataKey="income"
                    name="Revenue"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={26}
                  >
                    {revenueChartData.map((entry) => (
                      <Cell
                        key={`inc-${entry.dateKey}`}
                        fill={inspectedDay?.dateKey === entry.dateKey ? '#0F3D2E' : '#164E3B'}
                        fillOpacity={inspectedDay?.dateKey === entry.dateKey ? 1 : 0.78}
                      />
                    ))}
                  </Bar>
                  <Bar
                    dataKey="profit"
                    name="Profit"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={26}
                  >
                    {revenueChartData.map((entry) => (
                      <Cell
                        key={`prof-${entry.dateKey}`}
                        fill="#C9A24B"
                        fillOpacity={inspectedDay?.dateKey === entry.dateKey ? 1 : 0.78}
                      />
                    ))}
                  </Bar>
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          {/* Quick Day Selector Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {revenueChartData.map((day) => {
              const active = inspectedDay?.dateKey === day.dateKey;
              return (
                <button
                  key={day.dateKey}
                  type="button"
                  onClick={() => setSelectedDayKey(day.dateKey)}
                  className={`min-h-[36px] px-2.5 rounded-[8px] border text-[11px] font-mono-num font-semibold whitespace-nowrap shrink-0 transition ${
                    active
                      ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B]'
                      : 'bg-[#FAF6EE] border-[#0F3D2E]/12 text-[#6B726F] hover:text-[#0F3D2E] hover:border-[#C9A24B]'
                  }`}
                >
                  {day.shortDay} {day.label}
                </button>
              );
            })}
          </div>

          {/* Selected Day Inspect Strip */}
          {inspectedDay && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-[#0F3D2E]/10 font-mono-num text-xs">
              <div>
                <div className="text-[#6B726F]">Selected Date</div>
                <div className="font-semibold text-[#0F3D2E]">
                  {inspectedDay.shortDay}, {inspectedDay.label} ({inspectedDay.billCount} bills)
                </div>
              </div>
              <div>
                <div className="text-[#6B726F]">Day Income</div>
                <div className="font-bold tabular-nums text-[#0F3D2E]">
                  {formatINR(inspectedDay.income)}
                </div>
              </div>
              <div>
                <div className="text-[#6B726F]">Purchase Cost</div>
                <div className="font-bold tabular-nums text-[#1E1E1E]">
                  {formatINR(inspectedDay.cost)}
                </div>
              </div>
              <div>
                <div className="text-[#6B726F]">Net Profit</div>
                <div className="font-bold tabular-nums text-[#D9694A]">
                  {formatINR(inspectedDay.profit)}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Payment Split & Profit Margin Settings */}
        <section className="lg:col-span-4 bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="border-b border-[#0F3D2E]/10 pb-3">
              <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                {t(lang, 'paymentSplitTitle')}
              </h3>
              <p className="text-xs font-mono-num text-[#6B726F]">
                {activeRangeDisplay} · {activeSummary.billCount} bills
              </p>
            </div>

            <div className="space-y-3">
              {paymentRows.map((row) => {
                const pct =
                  activeSummary.income > 0
                    ? Math.round((row.amount / activeSummary.income) * 100)
                    : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-mono-num">
                      <span className="font-semibold text-[#1E1E1E]">{row.label}</span>
                      <span className="tabular-nums text-[#0F3D2E] font-semibold">
                        {formatINR(row.amount)} ({pct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-[#FAF6EE] border border-[#0F3D2E]/10 rounded-full overflow-hidden">
                      <div style={{width: `${pct}%`}} className={`h-full rounded-full ${row.barColor}`} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-[#0F3D2E]/10 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono-num">
              <span className="font-semibold text-[#1E1E1E]">Fallback Margin %</span>
              <span className="font-bold text-[#D9694A] tabular-nums">{defaultMarginPct}%</span>
            </div>
            <div className="flex gap-1.5">
              {[10, 15, 20, 25].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setDefaultMarginPct(pct)}
                  className={`flex-1 py-1.5 rounded-[8px] border text-xs font-mono-num font-semibold transition ${
                    defaultMarginPct === pct
                      ? 'border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E]'
                      : 'border-[#0F3D2E]/12 bg-[#FAF6EE] text-[#6B726F] hover:text-[#0F3D2E]'
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>
            <p className="text-[11px] font-mono-num text-[#6B726F] leading-snug">
              {exactPct}% of sold lines use exact Buy Cost.{' '}
              <button
                type="button"
                onClick={onGoToStock}
                className="text-[#0F3D2E] font-semibold underline hover:text-[#D9694A]"
              >
                Edit buy costs in Stock →
              </button>
            </p>
          </div>
        </section>
      </div>

      {/* Row 3: Goods Sold Breakdown Table + Direct PDF Export */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PackageCheck className="w-5 h-5 text-[#0F3D2E]" />
            <div>
              <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                {t(lang, 'goodsSoldTitle')} ({soldRows.length})
              </h3>
              <p className="text-[11px] font-mono-num text-[#6B726F]">
                {activeRangeDisplay} · Total Units: {activeSummary.unitsSold} · Income:{' '}
                {formatINR(activeSummary.income)} · Profit: {formatINR(activeSummary.profit)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-4 h-4 text-[#6B726F] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                placeholder="Filter sold items..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-medium text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
              />
            </div>
            <button
              type="button"
              onClick={() => handleDownloadPresetPdf('today')}
              className="min-h-[38px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#F4EEDF] whitespace-nowrap transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Today PDF</span>
            </button>
          </div>
        </div>

        {soldRows.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[#0F3D2E]">
              No goods sold in this period yet for {settings.shopName}.
            </p>
            <p className="text-xs text-[#6B726F] max-w-md mx-auto">
              Complete a bill in Billing to see live sold quantities, daily profit, and monthly income reports here.
            </p>
            <button
              type="button"
              onClick={onGoToBilling}
              className="min-h-[44px] px-5 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
            >
              Create New Bill
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#0F3D2E]/12 bg-[#FAF6EE]/60 text-[11px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F]">
                  <th className="py-3 px-4">Product Sold</th>
                  <th className="py-3 px-4 text-right">Qty Sold</th>
                  <th className="py-3 px-4 text-right">Bills</th>
                  <th className="py-3 px-4 text-right">Revenue</th>
                  <th className="py-3 px-4 text-right">Est / Buy Cost</th>
                  <th className="py-3 px-4 text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0F3D2E]/10 text-sm">
                {soldRows.map((row) => (
                  <tr key={row.key} className="hover:bg-[#FAF6EE]/60 transition">
                    <td className="py-3 px-4 font-semibold text-[#1E1E1E]">
                      <div className="flex items-center gap-2">
                        <span>{row.name}</span>
                        {!row.hasExactCost && (
                          <span className="text-[10px] font-mono-num text-[#6B726F]">(est.)</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num tabular-nums font-semibold text-[#0F3D2E]">
                      {row.totalQty} {row.unit}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num tabular-nums text-[#6B726F]">
                      {row.billCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num tabular-nums font-semibold text-[#0F3D2E]">
                      {formatINR(row.revenue)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num tabular-nums text-[#6B726F]">
                      {formatINR(row.cost)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num tabular-nums font-bold text-[#D9694A]">
                      {formatINR(row.profit)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#C9A24B]/45 bg-[#F4EEDF] font-mono-num font-bold text-sm text-[#0F3D2E]">
                  <td className="py-3 px-4 uppercase">Total ({soldRows.length} items)</td>
                  <td className="py-3 px-4 text-right tabular-nums">{activeSummary.unitsSold}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{activeSummary.billCount}</td>
                  <td className="py-3 px-4 text-right tabular-nums">
                    {formatINR(activeSummary.income)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums">
                    {formatINR(activeSummary.cost)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-[#0F3D2E]">
                    {formatINR(activeSummary.profit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Row 4: Shop Expenses Ledger & Actual Net Profit */}
      <section className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Wallet className="w-5 h-5 text-[#0F3D2E]" />
            <div>
              <h3 className="font-display font-bold text-xl text-[#0F3D2E]">
                Shop Expenses &amp; Actual Net Profit ({activeRangeDisplay})
              </h3>
              <p className="text-[11px] font-mono-num text-[#6B726F]">
                Gross Profit: {formatINR(activeSummary.profit)} − Expenses:{' '}
                {formatINR(activeSummary.expenses)} ={' '}
                <span className="font-semibold text-[#0F3D2E]">
                  Actual Net Profit: {formatINR(activeSummary.netProfit)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono-num text-xs">
            <span className="px-3 py-1 rounded-full border border-[#D9694A]/35 bg-[#FBF0ED] font-semibold text-[#D9694A]">
              Expenses: {formatINR(activeSummary.expenses)}
            </span>
            <span className="px-3 py-1 rounded-full border border-[#C9A24B]/45 bg-[#F4EEDF] font-semibold text-[#0F3D2E]">
              Net: {formatINR(activeSummary.netProfit)}
            </span>
            <button
              type="button"
              onClick={handleDownloadComprehensivePdf}
              className="min-h-[36px] px-3 rounded-[8px] border border-[#0F3D2E]/20 bg-white text-[#0F3D2E] text-[11px] font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#F4EEDF] whitespace-nowrap transition"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Download PDF</span>
            </button>
          </div>
        </div>

        <form
          onSubmit={handleAddExpenseSubmit}
          className="p-4 border-b border-[#0F3D2E]/10 bg-[#FAF6EE]/50 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
        >
          <div className="sm:col-span-3">
            <label className="block text-[10px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F] mb-1">
              Category
            </label>
            <select
              value={expType}
              onChange={(e) => setExpType(e.target.value as ExpenseCategory)}
              className="w-full min-h-[42px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-semibold text-[#1E1E1E]"
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[10px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F] mb-1">
              Amount (₹)
            </label>
            <input
              type="number"
              required
              min="1"
              step="any"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              placeholder="500"
              className="w-full min-h-[42px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num font-semibold text-sm text-[#1E1E1E]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[10px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F] mb-1">
              Paid Via
            </label>
            <select
              value={expMode}
              onChange={(e) => setExpMode(e.target.value as 'cash' | 'upi' | 'bank')}
              className="w-full min-h-[42px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-semibold text-[#1E1E1E]"
            >
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank">Bank</option>
            </select>
          </div>

          <div className="sm:col-span-3">
            <label className="block text-[10px] font-mono-num font-semibold uppercase tracking-[0.06em] text-[#6B726F] mb-1">
              Note
            </label>
            <input
              type="text"
              value={expNote}
              onChange={(e) => setExpNote(e.target.value)}
              placeholder="e.g. MSEB bill / Tempo"
              className="w-full min-h-[42px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-xs font-medium text-[#1E1E1E]"
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              className="w-full min-h-[42px] px-3 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase inline-flex items-center justify-center gap-1.5 transition"
            >
              <Plus className="w-4 h-4 text-[#C9A24B]" />
              <span>Add Expense</span>
            </button>
          </div>
        </form>

        {activeExpenses.length === 0 ? (
          <div className="p-6 text-center text-xs font-mono-num text-[#6B726F]">
            No shop expenses logged in this period yet. Add rent, electricity, or staff costs above to calculate Actual Net Profit.
          </div>
        ) : (
          <div className="divide-y divide-[#0F3D2E]/10">
            {activeExpenses.map((exp) => (
              <div
                key={exp.id}
                className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF6EE]/60 transition"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#1E1E1E] truncate">{exp.note}</div>
                  <div className="text-[11px] font-mono-num text-[#6B726F] uppercase">
                    {exp.expenseType} · {exp.paymentMode} ·{' '}
                    {new Date(exp.createdAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono-num font-bold text-sm text-[#D9694A] tabular-nums">
                    -{formatINR(exp.amount)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteExpense(exp.id)}
                    aria-label="Delete expense"
                    className="p-1.5 rounded-[8px] border border-transparent text-[#6B726F] hover:border-[#D9694A]/35 hover:bg-[#FBF0ED] hover:text-[#D9694A] transition"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {shareOpen && (
        <WhatsAppShareModal
          lang={lang}
          uid={uid}
          settings={settings}
          salesReport={{metrics, range: range === 'custom' ? '30d' : range}}
          customers={customers}
          onClose={() => setShareOpen(false)}
        />
      )}
    </div>
  );
};
