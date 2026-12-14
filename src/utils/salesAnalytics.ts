import {jsPDF} from 'jspdf';
import {BillRecord, Product, ShopExpense, ShopSettings} from '../types';
import {
  dispatchPdfToWhatsApp,
  downloadBlobFile,
  drawPdfText,
  formatINR,
  getLocalDateKey,
  WhatsAppShareResult,
} from './billing';

export type ReportRange = 'today' | '7d' | '30d' | 'month';

export interface PeriodSummary {
  income: number;
  taxableSales: number;
  cost: number;
  profit: number;
  expenses: number;
  netProfit: number;
  marginPercent: number;
  billCount: number;
  unitsSold: number;
  cash: number;
  upi: number;
  bank: number;
  udhar: number;
}

export interface DailyMetric {
  dateKey: string;
  label: string;
  shortDay: string;
  income: number;
  cost: number;
  profit: number;
  billCount: number;
}

export interface SoldProductSummary {
  key: string;
  productId: string;
  name: string;
  unit: string;
  totalQty: number;
  billCount: number;
  revenue: number;
  cost: number;
  profit: number;
  hasExactCost: boolean;
}

export interface SalesDashboardMetrics {
  todayKey: string;
  today: PeriodSummary;
  last7Days: PeriodSummary;
  last30Days: PeriodSummary;
  thisMonth: PeriodSummary;
  daily7: DailyMetric[];
  exactCostCoverageCount: number;
  totalSoldLineCount: number;
  soldItemsByRange: Record<ReportRange, SoldProductSummary[]>;
  expensesByRange: Record<ReportRange, ShopExpense[]>;
}

function emptySummary(): PeriodSummary {
  return {
    income: 0,
    taxableSales: 0,
    cost: 0,
    profit: 0,
    expenses: 0,
    netProfit: 0,
    marginPercent: 0,
    billCount: 0,
    unitsSold: 0,
    cash: 0,
    upi: 0,
    bank: 0,
    udhar: 0,
  };
}

function finalizeSummary(s: PeriodSummary): PeriodSummary {
  const income = Number(s.income.toFixed(2));
  const taxableSales = Number(s.taxableSales.toFixed(2));
  const cost = Number(s.cost.toFixed(2));
  const profit = Number((taxableSales - cost).toFixed(2));
  const expenses = Number(s.expenses.toFixed(2));
  const netProfit = Number((profit - expenses).toFixed(2));
  const marginPercent = taxableSales > 0 ? Number(((profit / taxableSales) * 100).toFixed(1)) : 0;
  return {
    ...s,
    income,
    taxableSales,
    cost,
    profit,
    expenses,
    netProfit,
    marginPercent,
    unitsSold: Number(s.unitsSold.toFixed(2)),
    cash: Number(s.cash.toFixed(2)),
    upi: Number(s.upi.toFixed(2)),
    bank: Number(s.bank.toFixed(2)),
    udhar: Number(s.udhar.toFixed(2)),
  };
}

function getDateKeysBack(days: number, now: Date = new Date()): string[] {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    keys.push(getLocalDateKey(d));
  }
  return keys;
}

function formatDayShort(dateKey: string): {label: string; shortDay: string} {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return {
    label: dt.toLocaleDateString('en-IN', {day: '2-digit', month: 'short'}),
    shortDay: dt.toLocaleDateString('en-IN', {weekday: 'short'}),
  };
}

export function computeSalesDashboardMetrics(
  bills: BillRecord[],
  products: Product[],
  defaultMarginPercent: number = 15,
  expenses: ShopExpense[] = []
): SalesDashboardMetrics {
  const now = new Date();
  const todayKey = getLocalDateKey(now);
  const monthPrefix = todayKey.slice(0, 7); // YYYY-MM

  const last7Keys = getDateKeysBack(7, now);
  const last7Set = new Set(last7Keys);
  const last30Set = new Set(getDateKeysBack(30, now));

  const productCostMap = new Map<string, number>();
  products.forEach((p) => {
    if (typeof p.costPrice === 'number' && !isNaN(p.costPrice) && p.costPrice >= 0) {
      productCostMap.set(p.id, p.costPrice);
    }
  });

  const safeMargin = Math.max(0, Math.min(80, defaultMarginPercent));
  const fallbackCostRatio = 1 - safeMargin / 100;

  const todaySummary = emptySummary();
  const last7Summary = emptySummary();
  const last30Summary = emptySummary();
  const thisMonthSummary = emptySummary();

  const dailyMap = new Map<string, DailyMetric>();
  last7Keys.forEach((key) => {
    const {label, shortDay} = formatDayShort(key);
    dailyMap.set(key, {
      dateKey: key,
      label,
      shortDay,
      income: 0,
      cost: 0,
      profit: 0,
      billCount: 0,
    });
  });

  const soldMaps: Record<ReportRange, Map<string, SoldProductSummary>> = {
    today: new Map(),
    '7d': new Map(),
    '30d': new Map(),
    month: new Map(),
  };

  const expensesByRange: Record<ReportRange, ShopExpense[]> = {
    today: [],
    '7d': [],
    '30d': [],
    month: [],
  };

  let exactCostCoverageCount = 0;
  let totalSoldLineCount = 0;

  const activeBills = bills.filter((b) => b.status === 'completed');

  const addBillToSummary = (target: PeriodSummary, bill: BillRecord, billCost: number) => {
    const taxable = Math.max(0, bill.subtotal - bill.discountAmount);
    target.income += bill.totalAmount;
    target.taxableSales += taxable;
    target.cost += billCost;
    target.billCount += 1;
    target.unitsSold += bill.items.reduce((s, i) => s + i.quantity, 0);
    if (bill.paymentMode === 'split' && bill.paymentSplit) {
      target.cash += Number(bill.paymentSplit.cash) || 0;
      target.upi += Number(bill.paymentSplit.upi) || 0;
      target.bank += Number(bill.paymentSplit.bank) || 0;
      target.udhar += Number(bill.paymentSplit.udhar) || 0;
    } else if (bill.paymentMode === 'cash') target.cash += bill.totalAmount;
    else if (bill.paymentMode === 'upi') target.upi += bill.totalAmount;
    else if (bill.paymentMode === 'bank') target.bank += bill.totalAmount;
    else if (bill.paymentMode === 'udhar') target.udhar += bill.totalAmount;
  };

  const addLineToSoldMap = (
    map: Map<string, SoldProductSummary>,
    billIdSetPerKey: Map<string, Set<string>>,
    billId: string,
    params: {
      productId: string;
      name: string;
      unit: string;
      qty: number;
      revenue: number;
      cost: number;
      hasExactCost: boolean;
    }
  ) => {
    const key = `${params.productId}::${params.unit}`;
    let seenBills = billIdSetPerKey.get(key);
    if (!seenBills) {
      seenBills = new Set();
      billIdSetPerKey.set(key, seenBills);
    }
    const isNewBillForProd = !seenBills.has(billId);
    if (isNewBillForProd) seenBills.add(billId);

    const existing = map.get(key);
    if (existing) {
      existing.totalQty = Number((existing.totalQty + params.qty).toFixed(3));
      existing.billCount += isNewBillForProd ? 1 : 0;
      existing.revenue = Number((existing.revenue + params.revenue).toFixed(2));
      existing.cost = Number((existing.cost + params.cost).toFixed(2));
      existing.profit = Number((existing.revenue - existing.cost).toFixed(2));
      existing.hasExactCost = existing.hasExactCost && params.hasExactCost;
    } else {
      map.set(key, {
        key,
        productId: params.productId,
        name: params.name,
        unit: params.unit,
        totalQty: Number(params.qty.toFixed(3)),
        billCount: 1,
        revenue: Number(params.revenue.toFixed(2)),
        cost: Number(params.cost.toFixed(2)),
        profit: Number((params.revenue - params.cost).toFixed(2)),
        hasExactCost: params.hasExactCost,
      });
    }
  };

  const billTrackerByRange: Record<ReportRange, Map<string, Set<string>>> = {
    today: new Map(),
    '7d': new Map(),
    '30d': new Map(),
    month: new Map(),
  };

  for (const bill of activeBills) {
    const dateKey = getLocalDateKey(bill.createdAt);
    if (!dateKey) continue;

    const inToday = dateKey === todayKey;
    const in7 = last7Set.has(dateKey);
    const in30 = last30Set.has(dateKey);
    const inMonth = dateKey.startsWith(monthPrefix);

    let billCost = 0;

    for (const item of bill.items) {
      const knownUnitCost =
        typeof item.costPrice === 'number' && !isNaN(item.costPrice) && item.costPrice >= 0
          ? item.costPrice
          : productCostMap.get(item.productId);

      const hasExactCost = knownUnitCost !== undefined;
      const lineCost = hasExactCost
        ? knownUnitCost * item.quantity
        : item.lineTotal * fallbackCostRatio;

      const shareRatio = bill.subtotal > 0 ? item.lineTotal / bill.subtotal : 0;
      const netLineRev = Math.max(0, item.lineTotal - bill.discountAmount * shareRatio);

      billCost += lineCost;

      if (inToday || in7 || in30 || inMonth) {
        totalSoldLineCount += 1;
        if (hasExactCost) exactCostCoverageCount += 1;
      }

      const linePayload = {
        productId: item.productId,
        name: item.name,
        unit: item.unit,
        qty: item.quantity,
        revenue: netLineRev,
        cost: lineCost,
        hasExactCost,
      };

      if (inToday) addLineToSoldMap(soldMaps.today, billTrackerByRange.today, bill.id, linePayload);
      if (in7) addLineToSoldMap(soldMaps['7d'], billTrackerByRange['7d'], bill.id, linePayload);
      if (in30) addLineToSoldMap(soldMaps['30d'], billTrackerByRange['30d'], bill.id, linePayload);
      if (inMonth) addLineToSoldMap(soldMaps.month, billTrackerByRange.month, bill.id, linePayload);
    }

    if (inToday) addBillToSummary(todaySummary, bill, billCost);
    if (in7) {
      addBillToSummary(last7Summary, bill, billCost);
      const dayRow = dailyMap.get(dateKey);
      if (dayRow) {
        const taxable = Math.max(0, bill.subtotal - bill.discountAmount);
        dayRow.income = Number((dayRow.income + bill.totalAmount).toFixed(2));
        dayRow.cost = Number((dayRow.cost + billCost).toFixed(2));
        dayRow.profit = Number((dayRow.profit + (taxable - billCost)).toFixed(2));
        dayRow.billCount += 1;
      }
    }
    if (in30) addBillToSummary(last30Summary, bill, billCost);
    if (inMonth) addBillToSummary(thisMonthSummary, bill, billCost);
  }

  for (const exp of expenses) {
    const dateKey = getLocalDateKey(exp.createdAt);
    if (!dateKey) continue;
    const amt = Math.max(0, Number(exp.amount) || 0);
    if (dateKey === todayKey) {
      todaySummary.expenses += amt;
      expensesByRange.today.push(exp);
    }
    if (last7Set.has(dateKey)) {
      last7Summary.expenses += amt;
      expensesByRange['7d'].push(exp);
    }
    if (last30Set.has(dateKey)) {
      last30Summary.expenses += amt;
      expensesByRange['30d'].push(exp);
    }
    if (dateKey.startsWith(monthPrefix)) {
      thisMonthSummary.expenses += amt;
      expensesByRange.month.push(exp);
    }
  }

  const sortSold = (map: Map<string, SoldProductSummary>) =>
    Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);

  return {
    todayKey,
    today: finalizeSummary(todaySummary),
    last7Days: finalizeSummary(last7Summary),
    last30Days: finalizeSummary(last30Summary),
    thisMonth: finalizeSummary(thisMonthSummary),
    daily7: last7Keys.map((k) => dailyMap.get(k)!),
    exactCostCoverageCount,
    totalSoldLineCount,
    soldItemsByRange: {
      today: sortSold(soldMaps.today),
      '7d': sortSold(soldMaps['7d']),
      '30d': sortSold(soldMaps['30d']),
      month: sortSold(soldMaps.month),
    },
    expensesByRange,
  };
}

function getRangeTitle(range: ReportRange): string {
  switch (range) {
    case 'today':
      return "Today's Goods Sold & Income Report";
    case '7d':
      return 'Last 7 Days Profit & Sales Report';
    case 'month':
      return 'This Month Income & Sales Report';
    case '30d':
    default:
      return 'Last 30 Days Income & Sales Report';
  }
}

export function generateSalesReportPdf(
  metrics: SalesDashboardMetrics,
  settings: ShopSettings,
  range: ReportRange
): {blob: Blob; filename: string} {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const left = 14;
  const right = 196;
  const width = right - left;
  let y = 14;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > 280) {
      doc.addPage();
      y = 16;
    }
  };

  // Header
  y += drawPdfText(doc, settings.shopName || 'SmartShop', 105, y, {
    maxWidthMm: width,
    fontSizePt: 17,
    bold: true,
    align: 'center',
    lineHeightMm: 6.5,
  });

  if (settings.address) {
    y += drawPdfText(doc, settings.address, 105, y, {
      maxWidthMm: width,
      fontSizePt: 9,
      align: 'center',
      lineHeightMm: 4,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(getRangeTitle(range).toUpperCase(), 105, y + 2, {align: 'center'});
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Generated: ${new Date().toLocaleString('en-IN')}  |  Shop Type: ${settings.category.toUpperCase()}`,
    105,
    y,
    {align: 'center'}
  );
  y += 4;

  doc.setDrawColor(17, 20, 19);
  doc.setLineWidth(0.5);
  doc.line(left, y, right, y);
  y += 6;

  // Overview Summary Grid (Today, 7-Day Profit, Monthly Income)
  const activeSummary =
    range === 'today'
      ? metrics.today
      : range === '7d'
      ? metrics.last7Days
      : range === 'month'
      ? metrics.thisMonth
      : metrics.last30Days;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('FINANCIAL OVERVIEW', left, y);
  y += 4.5;

  const colW = (width - 6) / 3;
  const summaryBoxes = [
    {
      title: "TODAY'S INCOME",
      val: `Rs.${metrics.today.income.toFixed(2)}`,
      sub: `Profit: Rs.${metrics.today.profit.toFixed(2)} (${metrics.today.billCount} bills)`,
    },
    {
      title: 'LAST 7 DAYS PROFIT',
      val: `Rs.${metrics.last7Days.profit.toFixed(2)}`,
      sub: `Income: Rs.${metrics.last7Days.income.toFixed(2)} (${metrics.last7Days.marginPercent}%)`,
    },
    {
      title: '1-MONTH INCOME (30D)',
      val: `Rs.${metrics.last30Days.income.toFixed(2)}`,
      sub: `Profit: Rs.${metrics.last30Days.profit.toFixed(2)} (${metrics.last30Days.billCount} bills)`,
    },
  ];

  summaryBoxes.forEach((box, idx) => {
    const bx = left + idx * (colW + 3);
    doc.setDrawColor(17, 20, 19);
    doc.setFillColor(245, 241, 233);
    doc.rect(bx, y, colW, 18, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(box.title, bx + 3, y + 5);
    doc.setFontSize(11);
    doc.text(box.val, bx + 3, y + 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.text(box.sub, bx + 3, y + 15.5);
  });
  y += 23;

  // Payment Mode Breakdown & Shop Expenses for Selected Range
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(
    `Selected Period (${range.toUpperCase()}) Split — Cash: Rs.${activeSummary.cash.toFixed(
      2
    )}  |  UPI: Rs.${activeSummary.upi.toFixed(2)}  |  Bank: Rs.${activeSummary.bank.toFixed(
      2
    )}  |  Udhar: Rs.${activeSummary.udhar.toFixed(2)}`,
    left,
    y
  );
  y += 5;
  doc.text(
    `Shop Expenses (${range.toUpperCase()}): Rs.${activeSummary.expenses.toFixed(
      2
    )}  |  Actual Net Profit: Rs.${activeSummary.netProfit.toFixed(2)}`,
    left,
    y
  );
  y += 6;

  // Last 7 Days Daily Profit Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('LAST 7 DAYS PROFIT BREAKDOWN', left, y);
  y += 4;

  doc.setFillColor(17, 20, 19);
  doc.setTextColor(255, 255, 255);
  doc.rect(left, y, width, 6.5, 'F');
  doc.setFontSize(8);
  doc.text('DATE', left + 3, y + 4.5);
  doc.text('BILLS', left + 55, y + 4.5, {align: 'right'});
  doc.text('INCOME', left + 105, y + 4.5, {align: 'right'});
  doc.text('COST', left + 145, y + 4.5, {align: 'right'});
  doc.text('PROFIT', right - 3, y + 4.5, {align: 'right'});
  doc.setTextColor(17, 20, 19);
  y += 6.5;

  metrics.daily7.forEach((d, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(245, 241, 233);
      doc.rect(left, y, width, 5.8, 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`${d.shortDay}, ${d.label}`, left + 3, y + 4);
    doc.text(String(d.billCount), left + 55, y + 4, {align: 'right'});
    doc.text(`Rs.${d.income.toFixed(2)}`, left + 105, y + 4, {align: 'right'});
    doc.text(`Rs.${d.cost.toFixed(2)}`, left + 145, y + 4, {align: 'right'});
    doc.setFont('helvetica', 'bold');
    doc.text(`Rs.${d.profit.toFixed(2)}`, right - 3, y + 4, {align: 'right'});
    y += 5.8;
  });

  y += 6;
  ensureSpace(22);

  // Sold Goods Table
  const soldRows = metrics.soldItemsByRange[range];
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`GOODS SOLD (${soldRows.length} ITEMS)`, left, y);
  y += 4;

  const drawSoldHeader = () => {
    doc.setFillColor(255, 227, 126);
    doc.setDrawColor(17, 20, 19);
    doc.rect(left, y, width, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(17, 20, 19);
    doc.text('PRODUCT NAME', left + 3, y + 4.8);
    doc.text('QTY SOLD', left + 98, y + 4.8, {align: 'right'});
    doc.text('BILLS', left + 118, y + 4.8, {align: 'right'});
    doc.text('REVENUE', left + 150, y + 4.8, {align: 'right'});
    doc.text('PROFIT', right - 3, y + 4.8, {align: 'right'});
    y += 7;
  };

  drawSoldHeader();

  if (soldRows.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('No completed sales recorded in this period yet.', left + 3, y + 6);
    y += 10;
  } else {
    soldRows.forEach((row) => {
      if (y + 8 > 276) {
        doc.addPage();
        y = 16;
        drawSoldHeader();
      }

      const usedH = drawPdfText(doc, row.name, left + 3, y + 4, {
        maxWidthMm: 72,
        fontSizePt: 8,
        lineHeightMm: 4,
      });

      const rowH = Math.max(6.2, usedH + 2);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text(`${row.totalQty} ${row.unit}`, left + 98, y + 4.2, {align: 'right'});
      doc.text(String(row.billCount), left + 118, y + 4.2, {align: 'right'});
      doc.text(`Rs.${row.revenue.toFixed(2)}`, left + 150, y + 4.2, {align: 'right'});
      doc.setFont('helvetica', 'bold');
      doc.text(`Rs.${row.profit.toFixed(2)}`, right - 3, y + 4.2, {align: 'right'});

      doc.setDrawColor(220, 216, 206);
      doc.line(left, y + rowH, right, y + rowH);
      y += rowH;
    });

    ensureSpace(10);
    doc.setFillColor(17, 20, 19);
    doc.setTextColor(255, 255, 255);
    doc.rect(left, y + 1, width, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('TOTAL', left + 3, y + 6);
    doc.text(`${activeSummary.unitsSold}`, left + 98, y + 6, {align: 'right'});
    doc.text(String(activeSummary.billCount), left + 118, y + 6, {align: 'right'});
    doc.text(`Rs.${activeSummary.income.toFixed(2)}`, left + 150, y + 6, {align: 'right'});
    doc.text(`Rs.${activeSummary.profit.toFixed(2)}`, right - 3, y + 6, {align: 'right'});
    doc.setTextColor(17, 20, 19);
    y += 12;
  }

  const blob = doc.output('blob');
  const filename = `SmartShop_${range}_${metrics.todayKey}.pdf`;
  return {blob, filename};
}

export function buildSalesReportWhatsAppMessage(
  metrics: SalesDashboardMetrics,
  settings: ShopSettings,
  range: ReportRange
): string {
  const soldRows = metrics.soldItemsByRange[range];
  const topLines = soldRows
    .slice(0, 10)
    .map(
      (r) =>
        `• ${r.name}: ${r.totalQty} ${r.unit} = Rs.${r.revenue.toFixed(2)} (Profit: Rs.${r.profit.toFixed(
          2
        )})`
    )
    .join('\n');

  const activeSummary =
    range === 'today'
      ? metrics.today
      : range === '7d'
      ? metrics.last7Days
      : range === 'month'
      ? metrics.thisMonth
      : metrics.last30Days;

  return [
    `*${settings.shopName}* — ${getRangeTitle(range)}`,
    `Date: ${metrics.todayKey}`,
    '--------------------',
    `Today's Income: *${formatINR(metrics.today.income)}* (${metrics.today.billCount} bills)`,
    `Today's Gross Profit: *${formatINR(metrics.today.profit)}*`,
    `Last 7 Days Profit: *${formatINR(metrics.last7Days.profit)}* (Sales: ${formatINR(
      metrics.last7Days.income
    )})`,
    `1-Month Income (30D): *${formatINR(metrics.last30Days.income)}*`,
    activeSummary.expenses > 0
      ? `Shop Expenses (${range.toUpperCase()}): *${formatINR(activeSummary.expenses)}*`
      : '',
    `Actual Net Profit (${range.toUpperCase()}): *${formatINR(activeSummary.netProfit)}*`,
    '--------------------',
    soldRows.length > 0 ? 'Goods Sold:' : 'No sales recorded yet.',
    topLines,
    soldRows.length > 10 ? `...and ${soldRows.length - 10} more items in PDF.` : '',
    '',
    'Full itemized PDF sales report attached / downloaded.',
  ]
    .filter((line) => line !== undefined && line !== '')
    .join('\n');
}

export async function shareSalesReportOnWhatsApp(
  metrics: SalesDashboardMetrics,
  settings: ShopSettings,
  range: ReportRange,
  customerPhone: string
): Promise<WhatsAppShareResult> {
  const {blob, filename} = generateSalesReportPdf(metrics, settings, range);
  const messageText = buildSalesReportWhatsAppMessage(metrics, settings, range);
  return dispatchPdfToWhatsApp({
    blob,
    filename,
    title: `${settings.shopName} - ${getRangeTitle(range)}`,
    messageText,
    customerPhone,
  });
}

function escapeCsvCell(value: string | number | undefined): string {
  let str = value === undefined || value === null ? '' : String(value);
  // Neutralize CSV formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export type DashboardDateRange = ReportRange | 'custom';

export interface CustomDateRange {
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
}

export interface PeriodReportBundle {
  rangeLabel: string;
  startDateKey: string;
  endDateKey: string;
  summary: PeriodSummary;
  totalDiscount: number;
  totalGst: number;
  cancelledBillCount: number;
  soldItems: SoldProductSummary[];
  bills: BillRecord[];
  expenses: ShopExpense[];
  expenseByCategory: Array<{category: string; count: number; totalAmount: number}>;
  dailyBreakdown: Array<{
    dateKey: string;
    label: string;
    billCount: number;
    income: number;
    cost: number;
    profit: number;
    expenses: number;
    netProfit: number;
  }>;
}

const EXPENSE_TYPE_LABELS: Record<string, string> = {
  rent: 'Shop Rent',
  electricity: 'Electricity',
  salary: 'Staff Salary',
  transport: 'Transport / Tempo',
  supplies: 'Bags & Supplies',
  other: 'Other Expense',
};

export function resolveDateBounds(
  range: DashboardDateRange,
  custom?: CustomDateRange,
  now: Date = new Date()
): {startDateKey: string; endDateKey: string; rangeLabel: string} {
  const todayKey = getLocalDateKey(now);
  if (range === 'today') {
    return {startDateKey: todayKey, endDateKey: todayKey, rangeLabel: `Today (${todayKey})`};
  }
  if (range === '7d') {
    const keys = getDateKeysBack(7, now);
    return {
      startDateKey: keys[0],
      endDateKey: keys[keys.length - 1],
      rangeLabel: `Last 7 Days (${keys[0]} to ${keys[keys.length - 1]})`,
    };
  }
  if (range === 'month') {
    const monthStart = `${todayKey.slice(0, 7)}-01`;
    return {
      startDateKey: monthStart,
      endDateKey: todayKey,
      rangeLabel: `This Month (${monthStart} to ${todayKey})`,
    };
  }
  if (range === 'custom' && custom) {
    const rawFrom = (custom.fromDate || todayKey).trim();
    const rawTo = (custom.toDate || todayKey).trim();
    const startDateKey = rawFrom <= rawTo ? rawFrom : rawTo;
    const endDateKey = rawFrom <= rawTo ? rawTo : rawFrom;
    return {
      startDateKey,
      endDateKey,
      rangeLabel:
        startDateKey === endDateKey ? startDateKey : `${startDateKey} to ${endDateKey}`,
    };
  }
  const keys = getDateKeysBack(30, now);
  return {
    startDateKey: keys[0],
    endDateKey: keys[keys.length - 1],
    rangeLabel: `Last 30 Days (${keys[0]} to ${keys[keys.length - 1]})`,
  };
}

export function computePeriodReportBundle(params: {
  bills: BillRecord[];
  products: Product[];
  expenses: ShopExpense[];
  defaultMarginPercent?: number;
  range: DashboardDateRange;
  customRange?: CustomDateRange;
}): PeriodReportBundle {
  const {
    bills,
    products,
    expenses,
    defaultMarginPercent = 15,
    range,
    customRange,
  } = params;

  const {startDateKey, endDateKey, rangeLabel} = resolveDateBounds(range, customRange);
  const inBounds = (iso: string): boolean => {
    const dk = getLocalDateKey(iso);
    if (!dk) return false;
    return dk >= startDateKey && dk <= endDateKey;
  };

  const productCostMap = new Map<string, number>();
  products.forEach((p) => {
    if (typeof p.costPrice === 'number' && !isNaN(p.costPrice) && p.costPrice >= 0) {
      productCostMap.set(p.id, p.costPrice);
    }
  });

  const safeMargin = Math.max(0, Math.min(80, defaultMarginPercent));
  const fallbackCostRatio = 1 - safeMargin / 100;

  const summary = emptySummary();
  let totalDiscount = 0;
  let totalGst = 0;
  let cancelledBillCount = 0;

  const soldMap = new Map<string, SoldProductSummary>();
  const seenBillsPerKey = new Map<string, Set<string>>();
  const dailyMap = new Map<
    string,
    {
      dateKey: string;
      label: string;
      billCount: number;
      income: number;
      cost: number;
      profit: number;
      expenses: number;
      netProfit: number;
    }
  >();

  const ensureDayRow = (dk: string) => {
    let row = dailyMap.get(dk);
    if (!row) {
      const {shortDay, label} = formatDayShort(dk);
      row = {
        dateKey: dk,
        label: `${shortDay}, ${label}`,
        billCount: 0,
        income: 0,
        cost: 0,
        profit: 0,
        expenses: 0,
        netProfit: 0,
      };
      dailyMap.set(dk, row);
    }
    return row;
  };

  const billsInRange = bills
    .filter((b) => inBounds(b.createdAt))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const completedBills: BillRecord[] = [];

  for (const bill of billsInRange) {
    if (bill.status !== 'completed') {
      cancelledBillCount += 1;
      continue;
    }
    completedBills.push(bill);
    const dk = getLocalDateKey(bill.createdAt);
    const dayRow = ensureDayRow(dk);

    let billCost = 0;
    for (const item of bill.items) {
      const knownUnitCost =
        typeof item.costPrice === 'number' && !isNaN(item.costPrice) && item.costPrice >= 0
          ? item.costPrice
          : productCostMap.get(item.productId);
      const hasExactCost = knownUnitCost !== undefined;
      const lineCost = hasExactCost
        ? knownUnitCost * item.quantity
        : item.lineTotal * fallbackCostRatio;

      const shareRatio = bill.subtotal > 0 ? item.lineTotal / bill.subtotal : 0;
      const netLineRev = Math.max(0, item.lineTotal - bill.discountAmount * shareRatio);
      billCost += lineCost;

      const key = `${item.productId}::${item.unit}`;
      let seenSet = seenBillsPerKey.get(key);
      if (!seenSet) {
        seenSet = new Set();
        seenBillsPerKey.set(key, seenSet);
      }
      const isNewBill = !seenSet.has(bill.id);
      if (isNewBill) seenSet.add(bill.id);

      const existing = soldMap.get(key);
      if (existing) {
        existing.totalQty = Number((existing.totalQty + item.quantity).toFixed(3));
        existing.billCount += isNewBill ? 1 : 0;
        existing.revenue = Number((existing.revenue + netLineRev).toFixed(2));
        existing.cost = Number((existing.cost + lineCost).toFixed(2));
        existing.profit = Number((existing.revenue - existing.cost).toFixed(2));
        existing.hasExactCost = existing.hasExactCost && hasExactCost;
      } else {
        soldMap.set(key, {
          key,
          productId: item.productId,
          name: item.name,
          unit: item.unit,
          totalQty: Number(item.quantity.toFixed(3)),
          billCount: 1,
          revenue: Number(netLineRev.toFixed(2)),
          cost: Number(lineCost.toFixed(2)),
          profit: Number((netLineRev - lineCost).toFixed(2)),
          hasExactCost,
        });
      }
    }

    const taxable = Math.max(0, bill.subtotal - bill.discountAmount);
    totalDiscount += Number(bill.discountAmount) || 0;
    totalGst += Number(bill.gstAmount) || 0;

    summary.income += bill.totalAmount;
    summary.taxableSales += taxable;
    summary.cost += billCost;
    summary.billCount += 1;
    summary.unitsSold += bill.items.reduce((s, i) => s + i.quantity, 0);
    if (bill.paymentMode === 'split' && bill.paymentSplit) {
      summary.cash += Number(bill.paymentSplit.cash) || 0;
      summary.upi += Number(bill.paymentSplit.upi) || 0;
      summary.bank += Number(bill.paymentSplit.bank) || 0;
      summary.udhar += Number(bill.paymentSplit.udhar) || 0;
    } else if (bill.paymentMode === 'cash') summary.cash += bill.totalAmount;
    else if (bill.paymentMode === 'upi') summary.upi += bill.totalAmount;
    else if (bill.paymentMode === 'bank') summary.bank += bill.totalAmount;
    else if (bill.paymentMode === 'udhar') summary.udhar += bill.totalAmount;

    dayRow.billCount += 1;
    dayRow.income = Number((dayRow.income + bill.totalAmount).toFixed(2));
    dayRow.cost = Number((dayRow.cost + billCost).toFixed(2));
    dayRow.profit = Number((dayRow.profit + (taxable - billCost)).toFixed(2));
  }

  const expensesInRange = expenses
    .filter((e) => inBounds(e.createdAt))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const expCatMap = new Map<string, {category: string; count: number; totalAmount: number}>();
  for (const exp of expensesInRange) {
    const amt = Math.max(0, Number(exp.amount) || 0);
    summary.expenses += amt;
    const dk = getLocalDateKey(exp.createdAt);
    const dayRow = ensureDayRow(dk);
    dayRow.expenses = Number((dayRow.expenses + amt).toFixed(2));

    const label = EXPENSE_TYPE_LABELS[exp.expenseType] || exp.expenseType.toUpperCase();
    const prevCat = expCatMap.get(label);
    if (prevCat) {
      prevCat.count += 1;
      prevCat.totalAmount = Number((prevCat.totalAmount + amt).toFixed(2));
    } else {
      expCatMap.set(label, {category: label, count: 1, totalAmount: Number(amt.toFixed(2))});
    }
  }

  const dailyBreakdown = Array.from(dailyMap.values())
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .map((d) => ({
      ...d,
      netProfit: Number((d.profit - d.expenses).toFixed(2)),
    }));

  return {
    rangeLabel,
    startDateKey,
    endDateKey,
    summary: finalizeSummary(summary),
    totalDiscount: Number(totalDiscount.toFixed(2)),
    totalGst: Number(totalGst.toFixed(2)),
    cancelledBillCount,
    soldItems: Array.from(soldMap.values()).sort((a, b) => b.revenue - a.revenue),
    bills: completedBills,
    expenses: expensesInRange,
    expenseByCategory: Array.from(expCatMap.values()).sort(
      (a, b) => b.totalAmount - a.totalAmount
    ),
    dailyBreakdown,
  };
}

export function generateComprehensiveSalesExpensesPdf(params: {
  report: PeriodReportBundle;
  settings: ShopSettings;
  range: DashboardDateRange;
}): {blob: Blob; filename: string} {
  const {report, settings, range} = params;
  const {summary} = report;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const left = 14;
  const right = 196;
  const width = right - left;
  let y = 14;

  const ensureSpace = (neededMm: number, onNewPage?: () => void) => {
    if (y + neededMm > 276) {
      doc.addPage();
      y = 16;
      if (onNewPage) onNewPage();
    }
  };

  // Masthead
  y += drawPdfText(doc, settings.shopName || 'SmartShop', 105, y, {
    maxWidthMm: width,
    fontSizePt: 17,
    bold: true,
    align: 'center',
    lineHeightMm: 6.5,
  });

  if (settings.address) {
    y += drawPdfText(doc, settings.address, 105, y, {
      maxWidthMm: width,
      fontSizePt: 8.5,
      align: 'center',
      lineHeightMm: 3.8,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 61, 46);
  doc.text('COMPREHENSIVE SALES & EXPENSES REPORT', 105, y + 2.5, {align: 'center'});
  y += 6.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(17, 20, 19);
  doc.text(
    `Period: ${report.rangeLabel}  |  Category: ${settings.category.toUpperCase()}  |  Generated: ${new Date().toLocaleString(
      'en-IN'
    )}`,
    105,
    y,
    {align: 'center'}
  );
  y += 4;

  doc.setDrawColor(15, 61, 46);
  doc.setLineWidth(0.6);
  doc.line(left, y, right, y);
  y += 6;

  // 1. Financial Summary Grid (4 KPI boxes)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 61, 46);
  doc.text('1. EXECUTIVE FINANCIAL SUMMARY', left, y);
  doc.setTextColor(17, 20, 19);
  y += 4;

  const boxW = (width - 9) / 4;
  const avgBill = summary.billCount > 0 ? summary.income / summary.billCount : 0;
  const kpiBoxes = [
    {
      title: 'GROSS REVENUE',
      val: `Rs.${summary.income.toFixed(2)}`,
      sub: `${summary.billCount} bills · Avg Rs.${avgBill.toFixed(0)}`,
      fill: [245, 241, 233] as [number, number, number],
    },
    {
      title: 'GROSS PROFIT',
      val: `Rs.${summary.profit.toFixed(2)}`,
      sub: `Margin ${summary.marginPercent}% · Cost Rs.${summary.cost.toFixed(0)}`,
      fill: [232, 239, 234] as [number, number, number],
    },
    {
      title: 'TOTAL EXPENSES',
      val: `Rs.${summary.expenses.toFixed(2)}`,
      sub: `${report.expenses.length} entries logged`,
      fill: [251, 240, 237] as [number, number, number],
    },
    {
      title: 'ACTUAL NET PROFIT',
      val: `Rs.${summary.netProfit.toFixed(2)}`,
      sub: 'Gross Profit minus Expenses',
      fill: [244, 238, 223] as [number, number, number],
    },
  ];

  kpiBoxes.forEach((box, idx) => {
    const bx = left + idx * (boxW + 3);
    doc.setDrawColor(15, 61, 46);
    doc.setLineWidth(0.25);
    doc.setFillColor(box.fill[0], box.fill[1], box.fill[2]);
    doc.rect(bx, y, boxW, 18, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text(box.title, bx + 2.5, y + 4.8);
    doc.setFontSize(10);
    doc.text(box.val, bx + 2.5, y + 10.6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.text(box.sub, bx + 2.5, y + 15.2);
  });
  y += 22;

  // Tax, Discount & Payment Breakdown Box
  doc.setFillColor(250, 246, 238);
  doc.setDrawColor(200, 196, 186);
  doc.rect(left, y, width, 15, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(
    `Taxable Sales: Rs.${summary.taxableSales.toFixed(2)}   |   Discounts: Rs.${report.totalDiscount.toFixed(
      2
    )}   |   GST Collected: Rs.${report.totalGst.toFixed(2)}   |   Units Sold: ${
      summary.unitsSold
    }   |   Cancelled Bills: ${report.cancelledBillCount}`,
    left + 3,
    y + 5.5
  );
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Collections — Cash: Rs.${summary.cash.toFixed(2)}   |   UPI: Rs.${summary.upi.toFixed(
      2
    )}   |   Bank: Rs.${summary.bank.toFixed(2)}   |   Udhar (Credit): Rs.${summary.udhar.toFixed(2)}`,
    left + 3,
    y + 11.2
  );
  y += 20;

  // 2. Daily Sales & Expenses Breakdown
  ensureSpace(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 61, 46);
  doc.text(`2. DAILY SALES VS EXPENSES (${report.dailyBreakdown.length} ACTIVE DAYS)`, left, y);
  doc.setTextColor(17, 20, 19);
  y += 4;

  const drawDailyHeader = () => {
    doc.setFillColor(15, 61, 46);
    doc.setTextColor(255, 255, 255);
    doc.rect(left, y, width, 6.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.text('DATE', left + 3, y + 4.4);
    doc.text('BILLS', left + 52, y + 4.4, {align: 'right'});
    doc.text('SALES', left + 86, y + 4.4, {align: 'right'});
    doc.text('GROSS PROFIT', left + 124, y + 4.4, {align: 'right'});
    doc.text('EXPENSES', left + 158, y + 4.4, {align: 'right'});
    doc.text('NET PROFIT', right - 3, y + 4.4, {align: 'right'});
    doc.setTextColor(17, 20, 19);
    y += 6.5;
  };

  drawDailyHeader();

  if (report.dailyBreakdown.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('No sales or expenses recorded in this date range.', left + 3, y + 5.5);
    y += 9;
  } else {
    report.dailyBreakdown.forEach((d, idx) => {
      ensureSpace(7, drawDailyHeader);
      if (idx % 2 === 1) {
        doc.setFillColor(248, 245, 238);
        doc.rect(left, y, width, 5.8, 'F');
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.text(d.label, left + 3, y + 4);
      doc.text(String(d.billCount), left + 52, y + 4, {align: 'right'});
      doc.text(`Rs.${d.income.toFixed(2)}`, left + 86, y + 4, {align: 'right'});
      doc.text(`Rs.${d.profit.toFixed(2)}`, left + 124, y + 4, {align: 'right'});
      doc.text(`Rs.${d.expenses.toFixed(2)}`, left + 158, y + 4, {align: 'right'});
      doc.setFont('helvetica', 'bold');
      doc.text(`Rs.${d.netProfit.toFixed(2)}`, right - 3, y + 4, {align: 'right'});
      y += 5.8;
    });
  }

  y += 6;

  // 3. Shop Expenses Ledger & Category Breakdown
  ensureSpace(26);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 61, 46);
  doc.text(`3. SHOP EXPENSES LEDGER (${report.expenses.length} ENTRIES)`, left, y);
  doc.setTextColor(17, 20, 19);
  y += 4;

  if (report.expenseByCategory.length > 0) {
    const catSummary = report.expenseByCategory
      .map((c) => `${c.category} (${c.count}): Rs.${c.totalAmount.toFixed(2)}`)
      .join('   |   ');
    const usedCatH = drawPdfText(doc, `By Category: ${catSummary}`, left, y + 3, {
      maxWidthMm: width,
      fontSizePt: 8,
      bold: true,
      lineHeightMm: 3.8,
    });
    y += usedCatH + 2;
  }

  const drawExpenseHeader = () => {
    doc.setFillColor(251, 240, 237);
    doc.setDrawColor(217, 105, 74);
    doc.rect(left, y, width, 6.8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(17, 20, 19);
    doc.text('DATE / TIME', left + 3, y + 4.6);
    doc.text('CATEGORY', left + 42, y + 4.6);
    doc.text('MODE', left + 82, y + 4.6);
    doc.text('DESCRIPTION / NOTE', left + 102, y + 4.6);
    doc.text('AMOUNT', right - 3, y + 4.6, {align: 'right'});
    y += 6.8;
  };

  drawExpenseHeader();

  if (report.expenses.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('No expenses logged for the selected date range.', left + 3, y + 5.5);
    y += 9;
  } else {
    report.expenses.forEach((exp) => {
      ensureSpace(9, drawExpenseHeader);
      const dt = new Date(exp.createdAt).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const catLabel = EXPENSE_TYPE_LABELS[exp.expenseType] || exp.expenseType.toUpperCase();
      const usedNoteH = drawPdfText(doc, exp.note || catLabel, left + 102, y + 4, {
        maxWidthMm: 58,
        fontSizePt: 7.8,
        lineHeightMm: 3.8,
      });
      const rowH = Math.max(6.2, usedNoteH + 2);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.text(dt, left + 3, y + 4.2);
      doc.text(catLabel, left + 42, y + 4.2);
      doc.text(exp.paymentMode.toUpperCase(), left + 82, y + 4.2);
      doc.setFont('helvetica', 'bold');
      doc.text(`Rs.${exp.amount.toFixed(2)}`, right - 3, y + 4.2, {align: 'right'});
      doc.setDrawColor(230, 226, 218);
      doc.line(left, y + rowH, right, y + rowH);
      y += rowH;
    });

    ensureSpace(8);
    doc.setFillColor(217, 105, 74);
    doc.setTextColor(255, 255, 255);
    doc.rect(left, y + 0.5, width, 6.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text(`TOTAL EXPENSES (${report.expenses.length} ITEMS)`, left + 3, y + 5);
    doc.text(`Rs.${summary.expenses.toFixed(2)}`, right - 3, y + 5, {align: 'right'});
    doc.setTextColor(17, 20, 19);
    y += 11;
  }

  y += 3;

  // 4. Goods Sold Breakdown
  ensureSpace(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 61, 46);
  doc.text(`4. GOODS SOLD BREAKDOWN (${report.soldItems.length} PRODUCTS)`, left, y);
  doc.setTextColor(17, 20, 19);
  y += 4;

  const drawSoldHeader = () => {
    doc.setFillColor(244, 238, 223);
    doc.setDrawColor(201, 162, 75);
    doc.rect(left, y, width, 6.8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(17, 20, 19);
    doc.text('PRODUCT NAME', left + 3, y + 4.6);
    doc.text('QTY SOLD', left + 95, y + 4.6, {align: 'right'});
    doc.text('BILLS', left + 113, y + 4.6, {align: 'right'});
    doc.text('REVENUE', left + 144, y + 4.6, {align: 'right'});
    doc.text('COST', left + 166, y + 4.6, {align: 'right'});
    doc.text('PROFIT', right - 3, y + 4.6, {align: 'right'});
    y += 6.8;
  };

  drawSoldHeader();

  if (report.soldItems.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('No completed item sales recorded in this date range.', left + 3, y + 5.5);
    y += 9;
  } else {
    report.soldItems.forEach((row) => {
      ensureSpace(9, drawSoldHeader);
      const usedH = drawPdfText(doc, row.name, left + 3, y + 4, {
        maxWidthMm: 68,
        fontSizePt: 7.8,
        lineHeightMm: 3.8,
      });
      const rowH = Math.max(6.2, usedH + 2);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.text(`${row.totalQty} ${row.unit}`, left + 95, y + 4.2, {align: 'right'});
      doc.text(String(row.billCount), left + 113, y + 4.2, {align: 'right'});
      doc.text(`Rs.${row.revenue.toFixed(2)}`, left + 144, y + 4.2, {align: 'right'});
      doc.text(`Rs.${row.cost.toFixed(2)}`, left + 166, y + 4.2, {align: 'right'});
      doc.setFont('helvetica', 'bold');
      doc.text(`Rs.${row.profit.toFixed(2)}`, right - 3, y + 4.2, {align: 'right'});
      doc.setDrawColor(230, 226, 218);
      doc.line(left, y + rowH, right, y + rowH);
      y += rowH;
    });

    ensureSpace(9);
    doc.setFillColor(15, 61, 46);
    doc.setTextColor(255, 255, 255);
    doc.rect(left, y + 0.5, width, 6.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('TOTAL GOODS SOLD', left + 3, y + 5);
    doc.text(String(summary.unitsSold), left + 95, y + 5, {align: 'right'});
    doc.text(String(summary.billCount), left + 113, y + 5, {align: 'right'});
    doc.text(`Rs.${summary.income.toFixed(2)}`, left + 144, y + 5, {align: 'right'});
    doc.text(`Rs.${summary.cost.toFixed(2)}`, left + 166, y + 5, {align: 'right'});
    doc.text(`Rs.${summary.profit.toFixed(2)}`, right - 3, y + 5, {align: 'right'});
    doc.setTextColor(17, 20, 19);
    y += 11;
  }

  y += 3;

  // 5. Completed Bills Register
  ensureSpace(24);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 61, 46);
  doc.text(`5. COMPLETED BILLS REGISTER (${report.bills.length} BILLS)`, left, y);
  doc.setTextColor(17, 20, 19);
  y += 4;

  const drawBillsHeader = () => {
    doc.setFillColor(17, 20, 19);
    doc.setTextColor(255, 255, 255);
    doc.rect(left, y, width, 6.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.text('BILL NO', left + 3, y + 4.6);
    doc.text('DATE & TIME', left + 34, y + 4.6);
    doc.text('CUSTOMER', left + 74, y + 4.6);
    doc.text('MODE', left + 124, y + 4.6);
    doc.text('GST', left + 156, y + 4.6, {align: 'right'});
    doc.text('TOTAL', right - 3, y + 4.6, {align: 'right'});
    doc.setTextColor(17, 20, 19);
    y += 6.8;
  };

  drawBillsHeader();

  if (report.bills.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('No completed bills recorded in this date range.', left + 3, y + 5.5);
    y += 9;
  } else {
    report.bills.forEach((b) => {
      ensureSpace(9, drawBillsHeader);
      const dt = new Date(b.createdAt).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const custName = b.customerName || 'Walk-in';
      const usedCustH = drawPdfText(doc, custName, left + 74, y + 4, {
        maxWidthMm: 46,
        fontSizePt: 7.6,
        lineHeightMm: 3.8,
      });
      const rowH = Math.max(6.2, usedCustH + 2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.text(b.billNumber, left + 3, y + 4.2);
      doc.setFont('helvetica', 'normal');
      doc.text(dt, left + 34, y + 4.2);
      doc.text(b.paymentMode.toUpperCase(), left + 124, y + 4.2);
      doc.text(`Rs.${b.gstAmount.toFixed(2)}`, left + 156, y + 4.2, {align: 'right'});
      doc.setFont('helvetica', 'bold');
      doc.text(`Rs.${b.totalAmount.toFixed(2)}`, right - 3, y + 4.2, {align: 'right'});
      doc.setDrawColor(230, 226, 218);
      doc.line(left, y + rowH, right, y + rowH);
      y += rowH;
    });
  }

  // Page numbers across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 114, 111);
    doc.text(
      `${settings.shopName || 'SmartShop'} · Sales & Expenses Report (${report.rangeLabel})`,
      left,
      289
    );
    doc.text(`Page ${p} of ${totalPages}`, right, 289, {align: 'right'});
  }

  const rangeTag =
    range === 'custom'
      ? `${report.startDateKey}_to_${report.endDateKey}`
      : `${range}_${report.endDateKey}`;
  return {
    blob: doc.output('blob'),
    filename: `SmartShop_Sales_Expenses_${rangeTag}.pdf`,
  };
}

export function exportSalesExpensesCsv(
  metrics: SalesDashboardMetrics,
  bills: BillRecord[],
  expenses: ShopExpense[],
  settings: ShopSettings,
  range: DashboardDateRange,
  customRange?: CustomDateRange,
  defaultMarginPercent: number = 15,
  products: Product[] = []
): string {
  const bundle =
    range === 'custom'
      ? computePeriodReportBundle({
          bills,
          products,
          expenses,
          defaultMarginPercent,
          range,
          customRange,
        })
      : null;

  const now = new Date();
  const todayKey = getLocalDateKey(now);
  const {startDateKey, endDateKey} = resolveDateBounds(range, customRange, now);

  const inRange = (iso: string): boolean => {
    const dk = getLocalDateKey(iso);
    if (!dk) return false;
    return dk >= startDateKey && dk <= endDateKey;
  };

  const activeSummary = bundle
    ? bundle.summary
    : range === 'today'
    ? metrics.today
    : range === '7d'
    ? metrics.last7Days
    : range === 'month'
    ? metrics.thisMonth
    : metrics.last30Days;

  const soldRows = bundle
    ? bundle.soldItems
    : metrics.soldItemsByRange[range === 'custom' ? '30d' : range];

  const lines: string[] = [];
  const pushRow = (cols: (string | number | undefined)[]) => {
    lines.push(cols.map(escapeCsvCell).join(','));
  };

  pushRow([
    'SmartShop Financial & GST Export',
    settings.shopName,
    range === 'custom' ? `${startDateKey}_TO_${endDateKey}` : range.toUpperCase(),
    todayKey,
  ]);
  pushRow([]);
  pushRow(['SUMMARY METRIC', 'AMOUNT (INR)']);
  pushRow(['Total Revenue (Incl. GST)', activeSummary.income.toFixed(2)]);
  pushRow(['Taxable Sales', activeSummary.taxableSales.toFixed(2)]);
  pushRow(['Cost of Goods Sold', activeSummary.cost.toFixed(2)]);
  pushRow(['Gross Profit', activeSummary.profit.toFixed(2)]);
  pushRow(['Shop Expenses', activeSummary.expenses.toFixed(2)]);
  pushRow(['Actual Net Profit', activeSummary.netProfit.toFixed(2)]);
  pushRow(['Cash Collection', activeSummary.cash.toFixed(2)]);
  pushRow(['UPI Collection', activeSummary.upi.toFixed(2)]);
  pushRow(['Bank Collection', activeSummary.bank.toFixed(2)]);
  pushRow(['Udhar Issued', activeSummary.udhar.toFixed(2)]);
  pushRow([]);

  pushRow(['BILLS & GST REGISTER']);
  pushRow([
    'Bill No',
    'Date',
    'Customer',
    'Phone',
    'Mode',
    'Subtotal',
    'Discount',
    'GST %',
    'GST Amt',
    'Total',
    'Status',
  ]);
  bills
    .filter((b) => inRange(b.createdAt))
    .forEach((b) => {
      pushRow([
        b.billNumber,
        new Date(b.createdAt).toLocaleString('en-IN'),
        b.customerName || 'Walk-in',
        b.customerPhone || '',
        b.paymentMode.toUpperCase(),
        b.subtotal.toFixed(2),
        b.discountAmount.toFixed(2),
        b.gstPercent,
        b.gstAmount.toFixed(2),
        b.totalAmount.toFixed(2),
        b.status,
      ]);
    });

  pushRow([]);
  pushRow(['GOODS SOLD BREAKDOWN']);
  pushRow(['Product', 'Unit', 'Qty Sold', 'Bills', 'Revenue', 'Cost', 'Gross Profit']);
  soldRows.forEach((r) => {
    pushRow([
      r.name,
      r.unit,
      r.totalQty,
      r.billCount,
      r.revenue.toFixed(2),
      r.cost.toFixed(2),
      r.profit.toFixed(2),
    ]);
  });

  pushRow([]);
  pushRow(['SHOP EXPENSES LEDGER']);
  pushRow(['Date', 'Category', 'Payment Mode', 'Amount', 'Note']);
  expenses
    .filter((e) => inRange(e.createdAt))
    .forEach((e) => {
      pushRow([
        new Date(e.createdAt).toLocaleString('en-IN'),
        e.expenseType.toUpperCase(),
        e.paymentMode.toUpperCase(),
        e.amount.toFixed(2),
        e.note,
      ]);
    });

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], {type: 'text/csv;charset=utf-8;'});
  const filenameTag = range === 'custom' ? `${startDateKey}_to_${endDateKey}` : `${range}_${todayKey}`;
  const filename = `SmartShop_CA_Report_${filenameTag}.csv`;
  downloadBlobFile(blob, filename);
  return filename;
}
