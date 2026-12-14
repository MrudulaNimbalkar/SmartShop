import {BillRecord, ShopSettings, StockInLog, UdharTransaction} from '../types';
import {downloadBlobFile, getLocalDateKey} from './billing';

export interface LedgerUdharTransaction extends UdharTransaction {
  customerId: string;
  customerName: string;
  customerPhone: string;
}

export interface ExportFilteredLedgerParams {
  settings: ShopSettings;
  adminName: string;
  filterSummary: string;
  bills: BillRecord[];
  udharTransactions: LedgerUdharTransaction[];
  stockLogs: StockInLog[];
}

function escapeCsvCell(value: string | number | undefined | null): string {
  let str = value === undefined || value === null ? '' : String(value);
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatCsvDate(iso: string): string {
  const key = getLocalDateKey(iso);
  return key || '';
}

function formatCsvTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function getBillSplitAmounts(bill: BillRecord): {
  cash: number;
  upi: number;
  bank: number;
  udhar: number;
} {
  if (bill.paymentMode === 'split' && bill.paymentSplit) {
    return {
      cash: Number(bill.paymentSplit.cash) || 0,
      upi: Number(bill.paymentSplit.upi) || 0,
      bank: Number(bill.paymentSplit.bank) || 0,
      udhar: Number(bill.paymentSplit.udhar) || 0,
    };
  }
  return {
    cash: bill.paymentMode === 'cash' ? bill.totalAmount : 0,
    upi: bill.paymentMode === 'upi' ? bill.totalAmount : 0,
    bank: bill.paymentMode === 'bank' ? bill.totalAmount : 0,
    udhar: bill.paymentMode === 'udhar' ? bill.totalAmount : 0,
  };
}

export function exportFilteredLedgerCsv(params: ExportFilteredLedgerParams): string {
  const {settings, adminName, filterSummary, bills, udharTransactions, stockLogs} = params;
  const now = new Date();
  const todayKey = getLocalDateKey(now);

  const lines: string[] = [];
  const pushRow = (cols: (string | number | undefined | null)[]) => {
    lines.push(cols.map(escapeCsvCell).join(','));
  };

  const completedBills = bills.filter((b) => b.status === 'completed');
  const cancelledBills = bills.filter((b) => b.status === 'cancelled');

  let sumCash = 0;
  let sumUpi = 0;
  let sumBank = 0;
  let sumUdhar = 0;
  let sumSubtotal = 0;
  let sumDiscount = 0;
  let sumGst = 0;
  let sumTotal = 0;

  for (const b of completedBills) {
    const split = getBillSplitAmounts(b);
    sumCash += split.cash;
    sumUpi += split.upi;
    sumBank += split.bank;
    sumUdhar += split.udhar;
    sumSubtotal += Number(b.subtotal) || 0;
    sumDiscount += Number(b.discountAmount) || 0;
    sumGst += Number(b.gstAmount) || 0;
    sumTotal += Number(b.totalAmount) || 0;
  }

  const udharPaymentsTotal = udharTransactions
    .filter((tx) => tx.type === 'payment_received' && !tx.id.startsWith('utx-rev-'))
    .reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0);

  const udharCreditTotal = udharTransactions
    .filter((tx) => tx.type === 'credit_given')
    .reduce((acc, tx) => acc + (Number(tx.amount) || 0), 0);

  // Header metadata
  pushRow([
    'SmartShop Admin Ledger Report',
    settings.shopName || 'SmartShop',
    settings.category.toUpperCase(),
    `Exported by: ${adminName}`,
    `Generated: ${now.toLocaleString('en-IN')}`,
  ]);
  pushRow(['Applied Filters', filterSummary]);
  pushRow([]);

  // Summary block
  pushRow(['LEDGER SUMMARY (FILTERED)', 'VALUE']);
  pushRow(['Filtered Bills (Total)', bills.length]);
  pushRow(['Completed Bills', completedBills.length]);
  pushRow(['Cancelled Bills', cancelledBills.length]);
  pushRow(['Completed Sales Total (INR)', sumTotal.toFixed(2)]);
  pushRow(['Cash via Bills (INR)', sumCash.toFixed(2)]);
  pushRow(['UPI via Bills (INR)', sumUpi.toFixed(2)]);
  pushRow(['Bank via Bills (INR)', sumBank.toFixed(2)]);
  pushRow(['Udhar Credit via Bills (INR)', sumUdhar.toFixed(2)]);
  pushRow(['Filtered Udhar Transactions', udharTransactions.length]);
  pushRow(['Udhar Payments Received (INR)', udharPaymentsTotal.toFixed(2)]);
  pushRow(['Udhar Credits Logged (INR)', udharCreditTotal.toFixed(2)]);
  pushRow(['Filtered Stock-In Logs', stockLogs.length]);
  pushRow([]);

  // Bills register
  pushRow(['FILTERED BILLS REGISTER']);
  pushRow([
    'Bill Number',
    'Date',
    'Time',
    'Customer Name',
    'Customer Phone',
    'Payment Mode',
    'Cash (INR)',
    'UPI (INR)',
    'Bank (INR)',
    'Udhar (INR)',
    'Subtotal (INR)',
    'Discount (INR)',
    'GST %',
    'GST Amount (INR)',
    'Total Amount (INR)',
    'Status',
    'Item Count',
    'Items Breakdown',
  ]);

  if (bills.length === 0) {
    pushRow(['No bills matched the selected filters.']);
  } else {
    for (const bill of bills) {
      const split = getBillSplitAmounts(bill);
      const itemsSummary = bill.items
        .map((item) => `${item.name} (${item.weightLabel || `${item.quantity} ${item.unit}`})`)
        .join('; ');
      pushRow([
        bill.billNumber,
        formatCsvDate(bill.createdAt),
        formatCsvTime(bill.createdAt),
        bill.customerName || 'Walk-in',
        bill.customerPhone || '',
        bill.paymentMode.toUpperCase(),
        split.cash.toFixed(2),
        split.upi.toFixed(2),
        split.bank.toFixed(2),
        split.udhar.toFixed(2),
        (Number(bill.subtotal) || 0).toFixed(2),
        (Number(bill.discountAmount) || 0).toFixed(2),
        Number(bill.gstPercent) || 0,
        (Number(bill.gstAmount) || 0).toFixed(2),
        (Number(bill.totalAmount) || 0).toFixed(2),
        bill.status.toUpperCase(),
        bill.items.length,
        itemsSummary,
      ]);
    }

    pushRow([
      'TOTAL (COMPLETED BILLS)',
      '',
      '',
      '',
      '',
      '',
      sumCash.toFixed(2),
      sumUpi.toFixed(2),
      sumBank.toFixed(2),
      sumUdhar.toFixed(2),
      sumSubtotal.toFixed(2),
      sumDiscount.toFixed(2),
      '',
      sumGst.toFixed(2),
      sumTotal.toFixed(2),
      `${completedBills.length} COMPLETED`,
      '',
      '',
    ]);
  }

  pushRow([]);

  // Customer Udhar & payment transactions
  pushRow(['FILTERED CUSTOMER UDHAR & PAYMENT TRANSACTIONS']);
  pushRow([
    'Transaction ID',
    'Date',
    'Time',
    'Customer Name',
    'Customer Phone',
    'Transaction Type',
    'Payment Mode',
    'Linked Bill No',
    'Amount (INR)',
    'Note',
  ]);

  if (udharTransactions.length === 0) {
    pushRow(['No customer Udhar transactions matched the selected filters.']);
  } else {
    for (const tx of udharTransactions) {
      const typeLabel = tx.id.startsWith('utx-rev-')
        ? 'Bill Cancelled Reversal'
        : tx.type === 'payment_received'
        ? 'Payment Received'
        : 'Credit Given';
      pushRow([
        tx.id,
        formatCsvDate(tx.createdAt),
        formatCsvTime(tx.createdAt),
        tx.customerName,
        tx.customerPhone || '',
        typeLabel,
        (tx.paymentMode || (tx.type === 'credit_given' ? 'udhar' : 'cash')).toUpperCase(),
        tx.billNumber || '',
        (Number(tx.amount) || 0).toFixed(2),
        tx.note,
      ]);
    }
  }

  pushRow([]);

  // Stock-in logs
  pushRow(['FILTERED STOCK-IN LOGS']);
  pushRow([
    'Log ID',
    'Date',
    'Time',
    'Supplier / Note',
    'Items Count',
    'Total Qty Added',
    'Items Breakdown',
  ]);

  if (stockLogs.length === 0) {
    pushRow(['No stock-in logs matched the selected filters.']);
  } else {
    for (const log of stockLogs) {
      const totalQty = log.items.reduce((sum, item) => sum + (Number(item.addedQty) || 0), 0);
      const breakdown = log.items
        .map((item) => {
          const pricing =
            item.costPrice !== undefined || item.sellingPrice !== undefined
              ? ` [Buy Rs.${(item.costPrice ?? 0).toFixed(0)} -> Sell Rs.${(
                  item.sellingPrice ?? 0
                ).toFixed(0)}]`
              : '';
          return `${item.productName} (+${item.addedQty} ${item.unit})${pricing}`;
        })
        .join('; ');
      pushRow([
        log.id,
        formatCsvDate(log.createdAt),
        formatCsvTime(log.createdAt),
        log.supplierNote,
        log.items.length,
        Number(totalQty.toFixed(3)),
        breakdown,
      ]);
    }
  }

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], {type: 'text/csv;charset=utf-8;'});
  const safeShop = (settings.shopName || 'SmartShop')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28) || 'SmartShop';
  const filename = `${safeShop}_Ledger_Report_${todayKey}.csv`;
  downloadBlobFile(blob, filename);
  return filename;
}
