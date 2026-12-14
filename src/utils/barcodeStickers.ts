import {jsPDF} from 'jspdf';
import {Product} from '../types';
import {downloadBlobFile, drawPdfText} from './billing';

export type StickerSheetLayout = 'a4-24' | 'a4-40' | 'thermal-50x25';

export interface StickerPrintItem {
  product: Product;
  barcode: string;
  quantity: number;
  displayName: string;
}

export interface EncodedBarcode {
  format: 'EAN13' | 'CODE128';
  code: string;
  totalModules: number;
  runs: Array<{x: number; w: number; guard?: boolean}>;
}

const EAN13_PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
] as const;

const EAN13_L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
] as const;

const EAN13_G = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111',
] as const;

const EAN13_R = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100',
] as const;

// Standard Code-128 bar-space widths (0..106) converted to module bits
const CODE128_WIDTHS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
] as const;

export function computeEan13CheckDigit(first12: string): string {
  let oddSum = 0;
  let evenSum = 0;
  for (let i = 0; i < 12; i += 1) {
    const d = Number(first12[i]) || 0;
    if (i % 2 === 0) oddSum += d;
    else evenSum += d;
  }
  const total = oddSum + evenSum * 3;
  return String((10 - (total % 10)) % 10);
}

export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  return computeEan13CheckDigit(code.slice(0, 12)) === code[12];
}

function hashStringToDigits(input: string, length: number): string {
  let h1 = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 16777619);
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
  }
  const combined = `${(h1 >>> 0).toString().padStart(10, '0')}${(h2 >>> 0).toString().padStart(10, '0')}`;
  return combined.slice(-length);
}

/**
 * Generates a unique, scanner-compliant 13-digit GS1 in-store EAN-13 barcode
 * using prefix `200` + 9 digits + Modulo-10 check digit.
 */
export function generateUniqueEan13(
  productSeed: string,
  existingBarcodes: Set<string>,
  attemptOffset = 0
): string {
  for (let step = 0; step < 500; step += 1) {
    const seed = `${productSeed}:${attemptOffset + step}`;
    const body9 = hashStringToDigits(seed, 9);
    const first12 = `200${body9}`;
    const candidate = `${first12}${computeEan13CheckDigit(first12)}`;
    if (!existingBarcodes.has(candidate)) {
      return candidate;
    }
  }
  const fallbackBody = String((Date.now() + attemptOffset) % 1000000000).padStart(9, '0');
  const first12 = `200${fallbackBody}`;
  return `${first12}${computeEan13CheckDigit(first12)}`;
}

function widthsToBits(pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const count = Number(pattern[i]);
    const bit = i % 2 === 0 ? '1' : '0';
    out += bit.repeat(count);
  }
  return out;
}

function compressBitsToRuns(
  bits: string,
  guardPredicate?: (index: number) => boolean
): Array<{x: number; w: number; guard?: boolean}> {
  const runs: Array<{x: number; w: number; guard?: boolean}> = [];
  let i = 0;
  while (i < bits.length) {
    if (bits[i] !== '1') {
      i += 1;
      continue;
    }
    const isGuard = Boolean(guardPredicate && guardPredicate(i));
    let j = i + 1;
    while (j < bits.length && bits[j] === '1' && Boolean(guardPredicate && guardPredicate(j)) === isGuard) {
      j += 1;
    }
    runs.push({x: i, w: j - i, guard: isGuard});
    i = j;
  }
  return runs;
}

export function encodeBarcode(rawCode: string): EncodedBarcode {
  const trimmed = rawCode.trim() || '2000000000004';

  if (/^\d{13}$/.test(trimmed) && isValidEan13(trimmed)) {
    const firstDigit = Number(trimmed[0]);
    const parityMask = EAN13_PARITY[firstDigit];
    let bits = '101'; // Left guard (0..2)
    for (let i = 1; i <= 6; i += 1) {
      const d = Number(trimmed[i]);
      bits += parityMask[i - 1] === 'L' ? EAN13_L[d] : EAN13_G[d];
    }
    bits += '01010'; // Center guard (45..49)
    for (let i = 7; i <= 12; i += 1) {
      const d = Number(trimmed[i]);
      bits += EAN13_R[d];
    }
    bits += '101'; // Right guard (92..94)

    return {
      format: 'EAN13',
      code: trimmed,
      totalModules: bits.length,
      runs: compressBitsToRuns(
        bits,
        (idx) => idx < 3 || (idx >= 45 && idx < 50) || idx >= 92
      ),
    };
  }

  // Fallback to Code 128B for non-EAN13 barcodes or custom alphanumeric SKUs
  const sanitized = trimmed.replace(/[^\x20-\x7E]/g, '') || '000000';
  const values: number[] = [104]; // Start Code B
  for (let i = 0; i < sanitized.length; i += 1) {
    values.push(sanitized.charCodeAt(i) - 32);
  }
  let checksum = values[0];
  for (let i = 1; i < values.length; i += 1) {
    checksum += values[i] * i;
  }
  values.push(checksum % 103);
  values.push(106); // Stop

  const bits = values.map((v) => widthsToBits(CODE128_WIDTHS[v] || CODE128_WIDTHS[0])).join('');
  return {
    format: 'CODE128',
    code: sanitized,
    totalModules: bits.length,
    runs: compressBitsToRuns(bits),
  };
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function expandStickerItems(items: StickerPrintItem[]): Array<{
  name: string;
  barcode: string;
  priceText: string;
  encoded: EncodedBarcode;
}> {
  const expanded: Array<{
    name: string;
    barcode: string;
    priceText: string;
    encoded: EncodedBarcode;
  }> = [];

  for (const item of items) {
    const qty = Math.max(0, Math.min(200, Math.round(item.quantity)));
    if (qty <= 0) continue;
    const encoded = encodeBarcode(item.barcode);
    const priceText = `₹${item.product.price.toFixed(item.product.price % 1 === 0 ? 0 : 2)} / ${item.product.unit}`;
    for (let i = 0; i < qty; i += 1) {
      expanded.push({
        name: item.displayName || item.product.name,
        barcode: encoded.code,
        priceText,
        encoded,
      });
    }
  }
  return expanded;
}

function buildInlineSvgMarkup(encoded: EncodedBarcode, widthMm: number, heightMm: number): string {
  const quiet = 6;
  const vbWidth = encoded.totalModules + quiet * 2;
  const vbHeight = 36;
  const rects = encoded.runs
    .map((run) => {
      const barH = run.guard ? 34 : 30;
      return `<rect x="${run.x + quiet}" y="1" width="${run.w}" height="${barH}" fill="#111413" />`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbWidth} ${vbHeight}" width="${widthMm}mm" height="${heightMm}mm" shape-rendering="crispEdges" preserveAspectRatio="none" style="display:block;margin:0 auto;max-width:100%;">${rects}</svg>`;
}

export function printBarcodeStickerSheet(params: {
  items: StickerPrintItem[];
  shopName: string;
  layout: StickerSheetLayout;
  showPrice: boolean;
  showShopName: boolean;
}): boolean {
  if (typeof document === 'undefined') return false;
  const stickers = expandStickerItems(params.items);
  if (stickers.length === 0) return false;

  const safeShop = escapeHtml(params.shopName.trim() || 'SmartShop');
  const isThermal = params.layout === 'thermal-50x25';
  const is40Up = params.layout === 'a4-40';

  let html = '';

  if (isThermal) {
    const pagesHtml = stickers
      .map(
        (s) => `<div class="thermal-label">
          ${params.showShopName ? `<div class="shop">${safeShop}</div>` : ''}
          <div class="name">${escapeHtml(s.name)}</div>
          <div class="bars">${buildInlineSvgMarkup(s.encoded, 42, 10.5)}</div>
          <div class="bottom">
            <span class="code">${escapeHtml(s.barcode)}</span>
            ${params.showPrice ? `<span class="price">${escapeHtml(s.priceText)}</span>` : ''}
          </div>
        </div>`
      )
      .join('');

    html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Barcode Labels (${stickers.length})</title>
<style>
  @page { size: 50mm 25mm; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; font-family: system-ui, -apple-system, "Noto Sans Devanagari", sans-serif; color: #111413; }
  .thermal-label {
    width: 50mm;
    height: 25mm;
    padding: 1.5mm 2.5mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
  }
  .thermal-label:last-child { page-break-after: auto; break-after: auto; }
  .shop { font-size: 6.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; text-align: center; color: #0F3D2E; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .name { font-size: 7.5pt; font-weight: 700; text-align: center; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bars { display: flex; justify-content: center; align-items: center; }
  .bottom { display: flex; justify-content: space-between; align-items: baseline; font-family: ui-monospace, monospace; }
  .code { font-size: 6.8pt; font-weight: 600; letter-spacing: 0.03em; }
  .price { font-size: 7.5pt; font-weight: 800; }
</style>
</head>
<body>${pagesHtml}</body>
</html>`;
  } else {
    const perPage = is40Up ? 40 : 24;
    const cols = is40Up ? 4 : 3;
    const rows = is40Up ? 10 : 8;
    const barW = is40Up ? 38 : 52;
    const barH = is40Up ? 9.5 : 13.5;

    const pages: string[] = [];
    for (let i = 0; i < stickers.length; i += perPage) {
      const slice = stickers.slice(i, i + perPage);
      const cellsHtml = slice
        .map(
          (s) => `<div class="sticker">
            ${params.showShopName ? `<div class="shop">${safeShop}</div>` : ''}
            <div class="name">${escapeHtml(s.name)}</div>
            <div class="bars">${buildInlineSvgMarkup(s.encoded, barW, barH)}</div>
            <div class="meta">
              <span class="code">${escapeHtml(s.barcode)}</span>
              ${params.showPrice ? `<span class="price">${escapeHtml(s.priceText)}</span>` : ''}
            </div>
          </div>`
        )
        .join('');
      pages.push(`<div class="sheet">${cellsHtml}</div>`);
    }

    html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Barcode Sticker Sheet (${stickers.length})</title>
<style>
  @page { size: A4 portrait; margin: 8mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; font-family: system-ui, -apple-system, "Noto Sans Devanagari", sans-serif; color: #111413; }
  .sheet {
    width: 194mm;
    height: 281mm;
    display: grid;
    grid-template-columns: repeat(${cols}, 1fr);
    grid-template-rows: repeat(${rows}, 1fr);
    gap: ${is40Up ? '2mm' : '2.5mm'};
    page-break-after: always;
    break-after: page;
  }
  .sheet:last-child { page-break-after: auto; break-after: auto; }
  .sticker {
    border: 0.3mm dashed #C4C9C5;
    border-radius: 1.5mm;
    padding: ${is40Up ? '1.5mm 2mm' : '2mm 2.8mm'};
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
  }
  .shop {
    font-size: ${is40Up ? '6pt' : '7pt'};
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #0F3D2E;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name {
    font-size: ${is40Up ? '7.5pt' : '8.8pt'};
    font-weight: 700;
    text-align: center;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bars { display: flex; justify-content: center; align-items: center; }
  .meta {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 2mm;
    font-family: ui-monospace, monospace;
  }
  .code { font-size: ${is40Up ? '6.5pt' : '7.5pt'}; font-weight: 600; }
  .price { font-size: ${is40Up ? '7.5pt' : '8.5pt'}; font-weight: 800; white-space: nowrap; }
</style>
</head>
<body>${pages.join('')}</body>
</html>`;
  }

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

function drawPdfBarcodeVector(
  doc: jsPDF,
  encoded: EncodedBarcode,
  xMm: number,
  yMm: number,
  widthMm: number,
  heightMm: number
): void {
  const quiet = 6;
  const totalWidthUnits = encoded.totalModules + quiet * 2;
  const moduleMm = widthMm / totalWidthUnits;
  doc.setFillColor(17, 20, 19);
  for (const run of encoded.runs) {
    const bx = xMm + (run.x + quiet) * moduleMm;
    const bw = Math.max(0.15, run.w * moduleMm);
    const bh = run.guard ? heightMm : heightMm * 0.88;
    doc.rect(bx, yMm, bw, bh, 'F');
  }
}

export function generateBarcodeStickerSheetPdf(params: {
  items: StickerPrintItem[];
  shopName: string;
  layout: StickerSheetLayout;
  showPrice: boolean;
  showShopName: boolean;
}): {blob: Blob; filename: string} | null {
  const stickers = expandStickerItems(params.items);
  if (stickers.length === 0) return null;

  const safeShop = params.shopName.trim() || 'SmartShop';

  if (params.layout === 'thermal-50x25') {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: [50, 25],
    });

    stickers.forEach((s, idx) => {
      if (idx > 0) doc.addPage([50, 25], 'landscape');
      let cursorY = 3.2;
      if (params.showShopName) {
        drawPdfText(doc, safeShop.toUpperCase(), 25, cursorY, {
          maxWidthMm: 45,
          fontSizePt: 6.5,
          bold: true,
          align: 'center',
          lineHeightMm: 2.8,
        });
        cursorY += 2.8;
      }
      drawPdfText(doc, s.name.slice(0, 28), 25, cursorY, {
        maxWidthMm: 45,
        fontSizePt: 7.5,
        bold: true,
        align: 'center',
        lineHeightMm: 3.1,
      });
      const barY = params.showShopName ? 7.2 : 5.5;
      const barH = params.showShopName ? 10.2 : 11.8;
      drawPdfBarcodeVector(doc, s.encoded, 4, barY, 42, barH);

      doc.setFont('courier', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(17, 20, 19);
      doc.text(s.barcode, params.showPrice ? 4 : 25, 22.3, {
        align: params.showPrice ? 'left' : 'center',
      });
      if (params.showPrice) {
        drawPdfText(doc, s.priceText, 46, 22.3, {
          maxWidthMm: 22,
          fontSizePt: 7.5,
          bold: true,
          align: 'right',
          lineHeightMm: 3,
        });
      }
    });

    return {
      blob: doc.output('blob'),
      filename: `Barcode_Labels_50x25_${stickers.length}.pdf`,
    };
  }

  const is40Up = params.layout === 'a4-40';
  const cols = is40Up ? 4 : 3;
  const rows = is40Up ? 10 : 8;
  const perPage = cols * rows;
  const marginX = 8;
  const marginY = 8;
  const gapX = is40Up ? 2 : 2.5;
  const gapY = is40Up ? 2 : 2.5;
  const cellW = (210 - marginX * 2 - gapX * (cols - 1)) / cols;
  const cellH = (297 - marginY * 2 - gapY * (rows - 1)) / rows;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  stickers.forEach((s, idx) => {
    if (idx > 0 && idx % perPage === 0) {
      doc.addPage('a4', 'portrait');
    }
    const pageIdx = idx % perPage;
    const col = pageIdx % cols;
    const row = Math.floor(pageIdx / cols);
    const x = marginX + col * (cellW + gapX);
    const y = marginY + row * (cellH + gapY);

    doc.setDrawColor(196, 201, 197);
    doc.setLineWidth(0.2);
    doc.roundedRect(x, y, cellW, cellH, 1.5, 1.5, 'S');

    const padX = is40Up ? 2 : 2.8;
    const innerW = cellW - padX * 2;
    let textY = y + (is40Up ? 3.5 : 4.2);

    if (params.showShopName) {
      drawPdfText(doc, safeShop.toUpperCase(), x + cellW / 2, textY, {
        maxWidthMm: innerW,
        fontSizePt: is40Up ? 5.8 : 6.8,
        bold: true,
        align: 'center',
        lineHeightMm: 2.6,
      });
      textY += is40Up ? 2.7 : 3.2;
    }

    drawPdfText(doc, s.name.slice(0, is40Up ? 24 : 32), x + cellW / 2, textY, {
      maxWidthMm: innerW,
      fontSizePt: is40Up ? 7.2 : 8.4,
      bold: true,
      align: 'center',
      lineHeightMm: 3.1,
    });

    const barTop = textY + (is40Up ? 1.8 : 2.3);
    const bottomReserved = is40Up ? 4.8 : 5.8;
    const barH = Math.max(7, y + cellH - bottomReserved - barTop);
    drawPdfBarcodeVector(doc, s.encoded, x + padX, barTop, innerW, barH);

    const footerY = y + cellH - (is40Up ? 2 : 2.4);
    doc.setFont('courier', 'bold');
    doc.setFontSize(is40Up ? 6.5 : 7.5);
    doc.setTextColor(17, 20, 19);
    doc.text(s.barcode, params.showPrice ? x + padX : x + cellW / 2, footerY, {
      align: params.showPrice ? 'left' : 'center',
    });

    if (params.showPrice) {
      drawPdfText(doc, s.priceText, x + cellW - padX, footerY, {
        maxWidthMm: innerW * 0.52,
        fontSizePt: is40Up ? 7 : 8,
        bold: true,
        align: 'right',
        lineHeightMm: 3,
      });
    }
  });

  const labelType = is40Up ? '40up' : '24up';
  return {
    blob: doc.output('blob'),
    filename: `Barcode_Stickers_${labelType}_${stickers.length}.pdf`,
  };
}

export function downloadBarcodeStickerSheetPdf(params: {
  items: StickerPrintItem[];
  shopName: string;
  layout: StickerSheetLayout;
  showPrice: boolean;
  showShopName: boolean;
}): boolean {
  const result = generateBarcodeStickerSheetPdf(params);
  if (!result) return false;
  downloadBlobFile(result.blob, result.filename);
  return true;
}
