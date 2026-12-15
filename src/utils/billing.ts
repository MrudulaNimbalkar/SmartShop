import {jsPDF} from 'jspdf';
import {BillRecord, Language, Product, ShopSettings, UdharCustomer} from '../types';

export function formatINR(amount: number): string {
  return `₹${amount.toFixed(2)}`;
}

export function getLocalDateKey(input?: string | Date): string {
  const d = input instanceof Date ? input : input ? new Date(input) : new Date();
  if (isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getExpiryStatus(expiryDate?: string): {
  state: 'none' | 'ok' | 'soon' | 'expired';
  daysLeft: number | null;
} {
  if (!expiryDate) return {state: 'none', daysLeft: null};
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(expiryDate + 'T00:00:00');
  if (isNaN(exp.getTime())) return {state: 'none', daysLeft: null};
  const diffMs = exp.getTime() - today.getTime();
  const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  if (daysLeft < 0) return {state: 'expired', daysLeft};
  if (daysLeft <= 15) return {state: 'soon', daysLeft};
  return {state: 'ok', daysLeft};
}

export function getStockStatus(product: Product): 'out' | 'low' | 'ok' {
  if (product.stockQty <= 0) return 'out';
  if (product.stockQty <= product.minStockAlert) return 'low';
  return 'ok';
}

export function findProductByBarcode(products: Product[], rawCode: string): Product | undefined {
  const code = rawCode.trim();
  if (!code) return undefined;
  const lower = code.toLowerCase();
  const direct = products.find((p) => (p.barcode || '').trim().toLowerCase() === lower);
  if (direct) return direct;

  if (/^\d{12,13}$/.test(code)) {
    const alt = code.length === 12 ? `0${code}` : code.startsWith('0') ? code.slice(1) : '';
    if (alt) {
      return products.find((p) => (p.barcode || '').trim() === alt);
    }
  }
  return undefined;
}

export function buildUpiUri(params: {
  upiId: string;
  shopName: string;
  amount: number;
  billNumber: string;
}): string {
  const {upiId, shopName, amount, billNumber} = params;
  const cleanUpi = upiId.trim();
  const cleanName = encodeURIComponent(shopName.trim() || 'Shop');
  const amt = Math.max(0.01, Number(amount.toFixed(2))).toFixed(2);
  const note = encodeURIComponent(`Bill ${billNumber}`);
  return `upi://pay?pa=${encodeURIComponent(cleanUpi)}&pn=${cleanName}&am=${amt}&cu=INR&tn=${note}`;
}

export async function lookupBarcodeOnline(barcode: string): Promise<{
  found: boolean;
  name?: string;
  brand?: string;
  imageUrl?: string;
}> {
  const code = barcode.trim();
  if (!code) return {found: false};
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {found: false};
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(code)}.json`,
      {signal: controller.signal}
    );
    clearTimeout(timeout);
    if (!res.ok) return {found: false};
    const data = await res.json();
    if (data?.status === 1 && data?.product) {
      const prodName =
        data.product.product_name ||
        data.product.product_name_en ||
        data.product.generic_name;
      const brand = data.product.brands;
      const qty = data.product.quantity;
      const imageUrl =
        data.product.image_front_small_url ||
        data.product.image_front_url ||
        data.product.image_url ||
        undefined;
      if (prodName) {
        const fullName = [brand, prodName, qty]
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        return {found: true, name: fullName, brand, imageUrl};
      }
    }
  } catch {
    // Offline or network timeout fallback handled by caller
  }
  return {found: false};
}

function isPureAscii(text: string): boolean {
  return /^[\x20-\x7E\r\n]*$/.test(text);
}

/**
 * Renders text cleanly inside jsPDF: uses native vector Helvetica for pure ASCII,
 * and high-DPI canvas image embedding for Devanagari/regional Indian scripts so
 * Marathi, Hindi, Gujarati, Tamil, etc. never garble even in offline mode.
 */
export function drawPdfText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  options: {
    maxWidthMm: number;
    fontSizePt: number;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    lineHeightMm?: number;
  }
): number {
  const safeText = (text || '').trim();
  if (!safeText) return 0;

  const {maxWidthMm, fontSizePt, bold = false, align = 'left', lineHeightMm = fontSizePt * 0.45} = options;

  if (isPureAscii(safeText)) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSizePt);
    const lines = doc.splitTextToSize(safeText, maxWidthMm) as string[];
    doc.text(lines, x, y, {align});
    return lines.length * lineHeightMm;
  }

  // Fallback to offscreen high-DPI canvas for Indian scripts / ₹ symbol (works 100% offline)
  const scale = 8; // px per mm (~203 DPI thermal clarity)
  const pxPerPt = 0.352778 * scale;
  const fontPx = Math.max(18, Math.round(fontSizePt * pxPerPt));
  const linePx = Math.round(lineHeightMm * scale * 1.15);
  const maxWidthPx = Math.max(40, Math.round(maxWidthMm * scale));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSizePt);
    const lines = doc.splitTextToSize(safeText, maxWidthMm) as string[];
    doc.text(lines, x, y, {align});
    return lines.length * lineHeightMm;
  }

  const fontSpec = `${bold ? '700' : '500'} ${fontPx}px "Plus Jakarta Sans", "Noto Sans Devanagari", system-ui, sans-serif`;
  ctx.font = fontSpec;

  // Word-wrap into lines that fit maxWidthPx
  const words = safeText.split(/\s+/);
  const wrapped: string[] = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidthPx || !current) {
      current = test;
    } else {
      wrapped.push(current);
      current = w;
    }
  }
  if (current) wrapped.push(current);

  const canvasHeightPx = Math.max(linePx, wrapped.length * linePx + 4);
  canvas.width = maxWidthPx;
  canvas.height = canvasHeightPx;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111413';
  ctx.font = fontSpec;
  ctx.textBaseline = 'top';
  ctx.textAlign = align;

  const drawX = align === 'center' ? canvas.width / 2 : align === 'right' ? canvas.width : 0;
  wrapped.forEach((line, idx) => {
    ctx.fillText(line, drawX, idx * linePx + 2);
  });

  const heightMm = canvasHeightPx / scale;
  const imgX = align === 'center' ? x - maxWidthMm / 2 : align === 'right' ? x - maxWidthMm : x;
  doc.addImage(canvas.toDataURL('image/png'), 'PNG', imgX, y - fontSizePt * 0.3, maxWidthMm, heightMm);
  return Math.max(lineHeightMm * wrapped.length, heightMm);
}

export function generateBillPdf(
  bill: BillRecord,
  settings: ShopSettings,
  _lang: Language
): {blob: Blob; filename: string} {
  const estimatedHeight = Math.max(175, 130 + bill.items.length * 10);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, estimatedHeight],
  });

  let y = 10;
  const left = 6;
  const right = 74;
  const fullWidth = right - left;

  y += drawPdfText(doc, settings.shopName || 'SmartShop', 40, y, {
    maxWidthMm: fullWidth,
    fontSizePt: 13,
    bold: true,
    align: 'center',
    lineHeightMm: 5.5,
  });

  if (settings.address) {
    y += drawPdfText(doc, settings.address, 40, y, {
      maxWidthMm: fullWidth,
      fontSizePt: 8,
      align: 'center',
      lineHeightMm: 3.8,
    });
  }

  doc.setDrawColor(17, 20, 19);
  doc.line(left, y + 1, right, y + 1);
  y += 6;

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Bill No: ${bill.billNumber}`, left, y);
  doc.setFont('helvetica', 'normal');
  const dateStr = new Date(bill.createdAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  doc.text(dateStr, right, y, {align: 'right'});
  y += 5;

  if (bill.customerName || bill.customerPhone) {
    const custLabel = [
      bill.customerName ? `Customer: ${bill.customerName}` : '',
      bill.customerPhone ? `(+91 ${bill.customerPhone})` : '',
    ]
      .filter(Boolean)
      .join(' ');
    y += drawPdfText(doc, custLabel, left, y, {
      maxWidthMm: fullWidth,
      fontSizePt: 8,
      bold: true,
      lineHeightMm: 4,
    });
  }

  doc.line(left, y, right, y);
  y += 5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('ITEM', left, y);
  doc.text('QTY', 48, y, {align: 'right'});
  doc.text('AMT', right, y, {align: 'right'});
  y += 4;
  doc.line(left, y - 1, right, y - 1);

  bill.items.forEach((item) => {
    const qtyText = item.weightLabel || `${item.quantity} ${item.unit}`;
    const usedH = drawPdfText(doc, item.name, left, y, {
      maxWidthMm: 33,
      fontSizePt: 8,
      lineHeightMm: 4,
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(qtyText, 48, y, {align: 'right'});
    doc.text(`Rs.${item.lineTotal.toFixed(2)}`, right, y, {align: 'right'});
    y += Math.max(5.2, usedH + 0.8);
  });

  y += 1.5;
  doc.line(left, y, right, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Subtotal:', left, y);
  doc.text(`Rs.${bill.subtotal.toFixed(2)}`, right, y, {align: 'right'});
  y += 4.5;

  if (bill.discountAmount > 0) {
    doc.text(
      `Discount (${bill.discountType === 'percent' ? `${bill.discountValue}%` : 'Flat'}):`,
      left,
      y
    );
    doc.text(`-Rs.${bill.discountAmount.toFixed(2)}`, right, y, {align: 'right'});
    y += 4.5;
  }

  if (bill.gstAmount > 0) {
    doc.text(`GST (${bill.gstPercent}%):`, left, y);
    doc.text(`Rs.${bill.gstAmount.toFixed(2)}`, right, y, {align: 'right'});
    y += 4.5;
  }

  doc.line(left, y, right, y);
  y += 5.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('TOTAL:', left, y);
  doc.text(`Rs.${bill.totalAmount.toFixed(2)}`, right, y, {align: 'right'});
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Payment Mode: ${bill.paymentMode.toUpperCase()}`, left, y);
  y += 4.5;

  if (bill.paymentSplit) {
    const parts = [
      bill.paymentSplit.cash > 0 ? `Cash Rs.${bill.paymentSplit.cash.toFixed(0)}` : '',
      bill.paymentSplit.upi > 0 ? `UPI Rs.${bill.paymentSplit.upi.toFixed(0)}` : '',
      bill.paymentSplit.bank > 0 ? `Bank Rs.${bill.paymentSplit.bank.toFixed(0)}` : '',
      bill.paymentSplit.udhar > 0 ? `Udhar Rs.${bill.paymentSplit.udhar.toFixed(0)}` : '',
    ].filter(Boolean);
    if (parts.length > 0) {
      y += drawPdfText(doc, `Split: ${parts.join(' | ')}`, left, y, {
        maxWidthMm: fullWidth,
        fontSizePt: 7.5,
        lineHeightMm: 3.8,
      });
    }
  }

  if (settings.upiId) {
    doc.text(`UPI: ${settings.upiId}`, left, y);
    y += 4.5;
  }

  y += 3;
  doc.setFont('helvetica', 'italic');
  doc.text('Thank you! Visit again.', 40, y, {align: 'center'});

  const blob = doc.output('blob');
  const safeBillNo = bill.billNumber.replace(/[^a-zA-Z0-9_-]/g, '');
  return {blob, filename: `Bill_${safeBillNo}.pdf`};
}

interface UdharParsedCredit {
  dateLabel: string;
  billNumber?: string;
  amount: number;
  items: Array<{label: string; amount?: number}>;
}

function extractUdharCreditEntries(
  customer: UdharCustomer,
  bills?: BillRecord[],
  limit: number = 12
): UdharParsedCredit[] {
  const billByNo = new Map<string, BillRecord>();
  if (bills) {
    for (const b of bills) {
      if (b.status === 'completed' && b.billNumber) {
        billByNo.set(b.billNumber, b);
      }
    }
  }

  return customer.history
    .filter((tx) => tx.type === 'credit_given')
    .slice(0, limit)
    .map((tx) => {
      const dateLabel = new Date(tx.createdAt).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
      });
      const matchedBill = tx.billNumber ? billByNo.get(tx.billNumber) : undefined;
      if (matchedBill && matchedBill.items.length > 0) {
        return {
          dateLabel,
          billNumber: tx.billNumber,
          amount: tx.amount,
          items: matchedBill.items.map((item) => ({
            label: `${item.name} (${item.weightLabel || `${item.quantity} ${item.unit}`})`,
            amount: item.lineTotal,
          })),
        };
      }

      const cleanedNote = (tx.note || 'Credit items').replace(/^Bill\s+[^\s:]+:\s*/i, '').trim();
      const parts = cleanedNote
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      return {
        dateLabel,
        billNumber: tx.billNumber,
        amount: tx.amount,
        items: (parts.length > 0 ? parts : ['Credit purchase']).map((label) => ({label})),
      };
    });
}

export function generateUdharStatementPdf(
  customer: UdharCustomer,
  settings: ShopSettings,
  bills?: BillRecord[]
): {blob: Blob; filename: string} {
  const creditEntries = extractUdharCreditEntries(customer, bills, 15);
  const paymentEntries = customer.history
    .filter((tx) => tx.type === 'payment_received')
    .slice(0, 8);

  const totalItemRows = creditEntries.reduce(
    (sum, entry) => sum + 1 + entry.items.length,
    0
  );
  const estimatedHeight = Math.max(
    170,
    115 + totalItemRows * 6 + paymentEntries.length * 6
  );

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, estimatedHeight],
  });

  let y = 10;
  const left = 6;
  const right = 74;
  const fullWidth = right - left;

  y += drawPdfText(doc, settings.shopName || 'SmartShop', 40, y, {
    maxWidthMm: fullWidth,
    fontSizePt: 13,
    bold: true,
    align: 'center',
    lineHeightMm: 5.5,
  });

  if (settings.address) {
    y += drawPdfText(doc, settings.address, 40, y, {
      maxWidthMm: fullWidth,
      fontSizePt: 7.5,
      align: 'center',
      lineHeightMm: 3.6,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('UDHAR STATEMENT & ITEM LIST', 40, y + 1, {align: 'center'});
  y += 5.5;

  doc.setDrawColor(17, 20, 19);
  doc.line(left, y, right, y);
  y += 5;

  y += drawPdfText(doc, `Customer: ${customer.name}`, left, y, {
    maxWidthMm: fullWidth,
    fontSizePt: 8.5,
    bold: true,
    lineHeightMm: 4.2,
  });

  if (customer.phone) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Mobile: +91 ${customer.phone}`, left, y);
    y += 4.5;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(
    `Date: ${new Date().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}`,
    left,
    y
  );
  y += 4;

  doc.line(left, y, right, y);
  y += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('ITEMIZED UDHAR PURCHASES', left, y);
  y += 4.5;

  if (creditEntries.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.text('No credit items recorded.', left, y);
    y += 5;
  } else {
    creditEntries.forEach((entry) => {
      const headerLabel = entry.billNumber
        ? `${entry.dateLabel} (${entry.billNumber})`
        : entry.dateLabel;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.text(headerLabel, left, y);
      doc.text(`+Rs.${entry.amount.toFixed(2)}`, right, y, {align: 'right'});
      y += 4;

      entry.items.forEach((item) => {
        const usedH = drawPdfText(doc, `• ${item.label}`, left + 2, y, {
          maxWidthMm: item.amount !== undefined ? 45 : fullWidth - 4,
          fontSizePt: 7.4,
          lineHeightMm: 3.6,
        });
        if (item.amount !== undefined) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.4);
          doc.text(`Rs.${item.amount.toFixed(2)}`, right, y, {align: 'right'});
        }
        y += Math.max(3.8, usedH + 0.4);
      });
      y += 1.2;
    });
  }

  if (paymentEntries.length > 0) {
    doc.line(left, y, right, y);
    y += 4.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('PAYMENTS RECEIVED', left, y);
    y += 4;

    paymentEntries.forEach((tx) => {
      const dt = new Date(tx.createdAt).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
      });
      const usedH = drawPdfText(doc, `${dt}: ${tx.note}`, left, y, {
        maxWidthMm: 46,
        fontSizePt: 7.4,
        lineHeightMm: 3.6,
      });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.text(`-Rs.${tx.amount.toFixed(2)}`, right, y, {align: 'right'});
      y += Math.max(4.4, usedH + 0.6);
    });
  }

  y += 1.5;
  doc.line(left, y, right, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Total Credit:', left, y);
  doc.text(`Rs.${customer.totalCredit.toFixed(2)}`, right, y, {align: 'right'});
  y += 4.5;
  doc.text('Paid:', left, y);
  doc.text(`Rs.${customer.totalPaid.toFixed(2)}`, right, y, {align: 'right'});
  y += 5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('BALANCE DUE:', left, y);
  doc.text(`Rs.${customer.balanceDue.toFixed(2)}`, right, y, {align: 'right'});
  y += 6;

  if (settings.upiId) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Pay via UPI: ${settings.upiId}`, left, y);
    y += 5;
  }

  const blob = doc.output('blob');
  const safeName = customer.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'Customer';
  return {blob, filename: `Udhar_${safeName}.pdf`};
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function formatWhatsAppPhone(phone: string): string {
  const clean = phone.replace(/\D/g, '');
  if (!clean) return '';
  if (clean.length === 11 && clean.startsWith('0')) return `91${clean.slice(1)}`;
  if (clean.length === 14 && clean.startsWith('0091')) return clean.slice(2);
  if (clean.length === 10) return `91${clean}`;
  if (clean.length === 12 && clean.startsWith('91')) return clean;
  return clean;
}

export function buildBillWhatsAppMessage(bill: BillRecord, settings: ShopSettings): string {
  const itemsText = bill.items
    .map(
      (item) =>
        `• ${item.name} (${item.weightLabel || `${item.quantity} ${item.unit}`}) = Rs.${item.lineTotal.toFixed(2)}`
    )
    .join('\n');

  const splitSummary = bill.paymentSplit
    ? [
        bill.paymentSplit.cash > 0 ? `Cash Rs.${bill.paymentSplit.cash.toFixed(0)}` : '',
        bill.paymentSplit.upi > 0 ? `UPI Rs.${bill.paymentSplit.upi.toFixed(0)}` : '',
        bill.paymentSplit.bank > 0 ? `Bank Rs.${bill.paymentSplit.bank.toFixed(0)}` : '',
        bill.paymentSplit.udhar > 0 ? `Udhar Rs.${bill.paymentSplit.udhar.toFixed(0)}` : '',
      ]
        .filter(Boolean)
        .join(' + ')
    : '';

  return [
    `*${settings.shopName}*`,
    settings.address ? settings.address : '',
    `Bill No: *${bill.billNumber}*`,
    `Date: ${new Date(bill.createdAt).toLocaleString('en-IN')}`,
    bill.customerName ? `Customer: ${bill.customerName}` : '',
    '--------------------',
    itemsText,
    '--------------------',
    `Subtotal: Rs.${bill.subtotal.toFixed(2)}`,
    bill.discountAmount > 0 ? `Discount: -Rs.${bill.discountAmount.toFixed(2)}` : '',
    bill.gstAmount > 0 ? `GST (${bill.gstPercent}%): Rs.${bill.gstAmount.toFixed(2)}` : '',
    `*Total (${bill.paymentMode.toUpperCase()}): Rs.${bill.totalAmount.toFixed(2)}*`,
    splitSummary ? `Split Paid: ${splitSummary}` : '',
    settings.upiId ? `UPI: ${settings.upiId}` : '',
    '',
    'PDF receipt attached / downloaded. Thank you for shopping with us!',
  ]
    .filter(Boolean)
    .join('\n');
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printThermalReceipt(bill: BillRecord, settings: ShopSettings): boolean {
  if (typeof document === 'undefined') return false;
  const dateStr = new Date(bill.createdAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const rowsHtml = bill.items
    .map((item) => {
      const qtyLabel = item.weightLabel || `${item.quantity} ${item.unit}`;
      return `<tr>
        <td>${escapeHtml(item.name)}</td>
        <td style="text-align:right;white-space:nowrap;">${escapeHtml(qtyLabel)}</td>
        <td style="text-align:right;white-space:nowrap;">₹${item.lineTotal.toFixed(2)}</td>
      </tr>`;
    })
    .join('');

  const splitLine = bill.paymentSplit
    ? [
        bill.paymentSplit.cash > 0 ? `Cash ₹${bill.paymentSplit.cash.toFixed(0)}` : '',
        bill.paymentSplit.upi > 0 ? `UPI ₹${bill.paymentSplit.upi.toFixed(0)}` : '',
        bill.paymentSplit.bank > 0 ? `Bank ₹${bill.paymentSplit.bank.toFixed(0)}` : '',
        bill.paymentSplit.udhar > 0 ? `Udhar ₹${bill.paymentSplit.udhar.toFixed(0)}` : '',
      ]
        .filter(Boolean)
        .join(' | ')
    : '';

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Receipt ${escapeHtml(bill.billNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  body { font-family: "Courier New", monospace; width: 74mm; margin: 0 auto; color: #111; font-size: 11px; line-height: 1.35; }
  h1 { font-size: 15px; text-align: center; margin: 0 0 2px; text-transform: uppercase; }
  .center { text-align: center; }
  .muted { font-size: 10px; }
  .hr { border-top: 1px dashed #111; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
  th { border-bottom: 1px dashed #111; text-align: left; padding-bottom: 3px; }
  td { padding: 3px 0; vertical-align: top; }
  .row { display: flex; justify-content: space-between; margin: 2px 0; }
  .total { font-size: 14px; font-weight: bold; }
</style>
</head>
<body>
  <h1>${escapeHtml(settings.shopName || 'SmartShop')}</h1>
  ${settings.address ? `<div class="center muted">${escapeHtml(settings.address)}</div>` : ''}
  <div class="hr"></div>
  <div class="row"><span>Bill: <strong>${escapeHtml(bill.billNumber)}</strong></span><span>${escapeHtml(dateStr)}</span></div>
  ${
    bill.customerName || bill.customerPhone
      ? `<div class="muted">Customer: ${escapeHtml(bill.customerName || '')} ${
          bill.customerPhone ? `(+91 ${escapeHtml(bill.customerPhone)})` : ''
        }</div>`
      : ''
  }
  <div class="hr"></div>
  <table>
    <thead>
      <tr><th>Item</th><th style="text-align:right;">Qty</th><th style="text-align:right;">Amt</th></tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="hr"></div>
  <div class="row"><span>Subtotal</span><span>₹${bill.subtotal.toFixed(2)}</span></div>
  ${
    bill.discountAmount > 0
      ? `<div class="row"><span>Discount</span><span>-₹${bill.discountAmount.toFixed(2)}</span></div>`
      : ''
  }
  ${
    bill.gstAmount > 0
      ? `<div class="row"><span>GST (${bill.gstPercent}%)</span><span>₹${bill.gstAmount.toFixed(2)}</span></div>`
      : ''
  }
  <div class="hr"></div>
  <div class="row total"><span>TOTAL</span><span>₹${bill.totalAmount.toFixed(2)}</span></div>
  <div class="muted" style="margin-top:4px;">Mode: ${escapeHtml(bill.paymentMode.toUpperCase())}</div>
  ${splitLine ? `<div class="muted">Split: ${escapeHtml(splitLine)}</div>` : ''}
  ${settings.upiId ? `<div class="muted">UPI: ${escapeHtml(settings.upiId)}</div>` : ''}
  <div class="hr"></div>
  <div class="center muted">Thank you! Visit again.</div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.srcdoc = html;

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (win) {
        win.addEventListener('afterprint', cleanup, {once: true});
        win.focus();
        win.print();
      }
    } catch {
      cleanup();
    }
    setTimeout(cleanup, 15000);
  };

  document.body.appendChild(iframe);
  return true;
}

export function buildUdharWhatsAppMessage(
  customer: UdharCustomer,
  settings: ShopSettings,
  bills?: BillRecord[],
  forPdfAttachment = false
): string {
  const creditEntries = extractUdharCreditEntries(customer, bills, 8);
  const itemsBreakdown = creditEntries
    .map((entry) => {
      const header = `📅 *${entry.dateLabel}${entry.billNumber ? ` (${entry.billNumber})` : ''} — Rs.${entry.amount.toFixed(2)}*`;
      const itemLines = entry.items.map((it) =>
        it.amount !== undefined
          ? `  • ${it.label} = Rs.${it.amount.toFixed(2)}`
          : `  • ${it.label}`
      );
      return [header, ...itemLines].join('\n');
    })
    .join('\n');

  return [
    `Namaste *${customer.name}*,`,
    `Udhar Statement & Item List from *${settings.shopName}*.`,
    '',
    'Items taken on Udhar:',
    itemsBreakdown || `• Credit purchase (Rs.${customer.balanceDue.toFixed(2)})`,
    '--------------------',
    `Total Udhar: Rs.${customer.totalCredit.toFixed(2)}`,
    customer.totalPaid > 0 ? `Already Paid: Rs.${customer.totalPaid.toFixed(2)}` : '',
    `*Total Pending Balance: ${formatINR(customer.balanceDue)}*`,
    settings.upiId ? `Pay easily via UPI: ${settings.upiId}` : '',
    forPdfAttachment
      ? 'Udhar PDF statement (with full item list) is attached. Please clear this pending amount at your convenience. Thank you!'
      : 'Please clear this pending amount at your convenience. Thank you!',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .filter((line) => line !== undefined)
    .join('\n');
}

export interface WhatsAppShareResult {
  method: 'native-share' | 'whatsapp-web' | 'queued-offline' | 'cancelled';
  filename: string;
  messageText: string;
  formattedPhone: string;
}

function trimMessageForWhatsAppUrl(messageText: string): string {
  if (encodeURIComponent(messageText).length <= 3200) {
    return messageText;
  }
  const divider = '\n--------------------\n';
  const divIdx = messageText.lastIndexOf(divider);
  if (divIdx > 0) {
    const headPart = messageText.slice(0, divIdx);
    const tailPart = messageText.slice(divIdx);
    const tailLines = tailPart.split('\n');
    const note = '... (Older entries omitted)';
    const headLines = headPart.split('\n');
    const keptHead: string[] = [];
    for (const line of headLines) {
      const candidate = `${[...keptHead, line, note].join('\n')}${tailLines.join('\n')}`;
      if (encodeURIComponent(candidate).length > 3150) {
        break;
      }
      keptHead.push(line);
    }
    const merged = `${keptHead.join('\n')}\n${note}${tailLines.join('\n')}`;
    if (encodeURIComponent(merged).length <= 3250) {
      return merged;
    }
  }
  return messageText.slice(0, 1400);
}

export function openWhatsAppChat(formattedPhone: string, messageText: string): void {
  const safeMessage = trimMessageForWhatsAppUrl(messageText);
  const waUrl = formattedPhone
    ? `https://wa.me/${formattedPhone}?text=${encodeURIComponent(safeMessage)}`
    : `https://wa.me/?text=${encodeURIComponent(safeMessage)}`;
  const waLink = document.createElement('a');
  waLink.href = waUrl;
  waLink.target = '_blank';
  waLink.rel = 'noopener noreferrer';
  document.body.appendChild(waLink);
  waLink.click();
  document.body.removeChild(waLink);
}

export async function dispatchPdfToWhatsApp(params: {
  blob: Blob;
  filename: string;
  title: string;
  messageText: string;
  customerPhone: string;
  preferNativeShare?: boolean;
}): Promise<WhatsAppShareResult> {
  const {blob, filename, title, messageText, customerPhone, preferNativeShare = false} = params;
  const formattedPhone = formatWhatsAppPhone(customerPhone);

  // When a specific customer phone number is available (default path), ALWAYS open
  // their direct WhatsApp chat synchronously via wa.me/<phone> so the shopkeeper
  // never has to manually search/type the customer's name in WhatsApp's share picker.
  if (formattedPhone && !preferNativeShare) {
    downloadBlobFile(blob, filename);

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(messageText).catch(() => {});
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {method: 'queued-offline', filename, messageText, formattedPhone};
    }

    openWhatsAppChat(formattedPhone, messageText);
    return {method: 'whatsapp-web', filename, messageText, formattedPhone};
  }

  // Fallback for untargeted sharing (no phone number) or explicit Share Sheet request:
  const pdfFile = new File([blob], filename, {type: 'application/pdf'});
  if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({files: [pdfFile]})) {
    try {
      await navigator.share({
        title,
        text: messageText,
        files: [pdfFile],
      });
      return {method: 'native-share', filename, messageText, formattedPhone};
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return {method: 'cancelled', filename, messageText, formattedPhone};
      }
    }
  }

  downloadBlobFile(blob, filename);

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(messageText).catch(() => {});
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {method: 'queued-offline', filename, messageText, formattedPhone};
  }

  openWhatsAppChat(formattedPhone, messageText);
  return {method: 'whatsapp-web', filename, messageText, formattedPhone};
}

export async function shareBillOnWhatsApp(
  bill: BillRecord,
  settings: ShopSettings,
  customerPhone: string,
  lang: Language
): Promise<WhatsAppShareResult> {
  const {blob, filename} = generateBillPdf(bill, settings, lang);
  const messageText = buildBillWhatsAppMessage(bill, settings);
  return dispatchPdfToWhatsApp({
    blob,
    filename,
    title: `${settings.shopName} - ${bill.billNumber}`,
    messageText,
    customerPhone,
  });
}

export function sendUdharMessageOnly(
  customer: UdharCustomer,
  settings: ShopSettings,
  overridePhone?: string,
  bills?: BillRecord[]
): WhatsAppShareResult {
  const formattedPhone = formatWhatsAppPhone(overridePhone ?? customer.phone);
  const messageText = buildUdharWhatsAppMessage(customer, settings, bills, false);
  const safeName = customer.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'Customer';
  const filename = `Udhar_${safeName}.pdf`;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(messageText).catch(() => {});
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {method: 'queued-offline', filename, messageText, formattedPhone};
  }

  openWhatsAppChat(formattedPhone, messageText);
  return {method: 'whatsapp-web', filename, messageText, formattedPhone};
}

export async function shareUdharOnWhatsApp(
  customer: UdharCustomer,
  settings: ShopSettings,
  overridePhone?: string,
  bills?: BillRecord[]
): Promise<WhatsAppShareResult> {
  const {blob, filename} = generateUdharStatementPdf(customer, settings, bills);
  const messageText = buildUdharWhatsAppMessage(customer, settings, bills, true);
  return dispatchPdfToWhatsApp({
    blob,
    filename,
    title: `${settings.shopName} - Udhar Statement (${customer.name})`,
    messageText,
    customerPhone: overridePhone ?? customer.phone,
    preferNativeShare: true,
  });
}
