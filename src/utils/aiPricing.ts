import {auth} from '../firebase';
import {Language, Product, ProductUnit, ShopCategory} from '../types';

export interface AiPriceSuggestion {
  source: 'gemini-ai' | 'offline-estimate';
  detectedProductName: string;
  buyCostPrice: number;
  suggestedSellingPrice: number;
  profitPerUnit: number;
  recommendedMarginPercent: number;
  priceRangeMin: number;
  priceRangeMax: number;
  reasoning: string;
}

export interface ScannedInvoiceItem {
  matchedProductId: string;
  name: string;
  quantity: number;
  unit: ProductUnit;
  buyCostPrice: number;
  suggestedSellingPrice: number;
  isLoose: boolean;
}

export interface ScannedInvoiceResult {
  supplierNote: string;
  items: ScannedInvoiceItem[];
}

export interface ParsedVoiceCartMatch {
  productId: string;
  quantity: number;
  weightLabel?: string;
}

const DEFAULT_CATEGORY_MARKUP: Record<ShopCategory, number> = {
  grocery: 0.16,
  medical: 0.2,
  hardware: 0.25,
  stationery: 0.28,
  other: 0.2,
};

function buildOfflinePriceSuggestion(params: {
  productName?: string;
  shopCategory: ShopCategory;
  costPrice: number;
  lang: Language;
}): AiPriceSuggestion {
  const markup = DEFAULT_CATEGORY_MARKUP[params.shopCategory] ?? 0.2;
  const cost = Math.max(0, Number(params.costPrice) || 0);
  const suggested = cost > 0 ? Math.ceil(cost * (1 + markup)) : 0;
  const profit = Number((suggested - cost).toFixed(2));
  const marginPct = suggested > 0 ? Number(((profit / suggested) * 100).toFixed(1)) : 0;

  const reasoning =
    params.lang === 'mr'
      ? `ऑफलाइन अंदाज: ${params.shopCategory} दुकानासाठी सरासरी ${Math.round(
          markup * 100
        )}% नफ्यासह विक्री किंमत सुचवली आहे. इंटरनेट आल्यावर AI फोटो तपासणी वापरता येईल.`
      : params.lang === 'hi'
      ? `ऑफलाइन अनुमान: ${params.shopCategory} दुकान के लिए औसत ${Math.round(
          markup * 100
        )}% मार्जिन के आधार पर बिक्री मूल्य सुझाया गया है।`
      : `Offline estimate: Calculated using a standard ${Math.round(
          markup * 100
        )}% markup for ${params.shopCategory} shops. Connect online for Gemini AI photo analysis.`;

  return {
    source: 'offline-estimate',
    detectedProductName: params.productName || 'Retail Item',
    buyCostPrice: Number(cost.toFixed(2)),
    suggestedSellingPrice: Number(suggested.toFixed(2)),
    profitPerUnit: profit,
    recommendedMarginPercent: marginPct,
    priceRangeMin: suggested,
    priceRangeMax: Math.ceil(cost * (1 + markup + 0.08)),
    reasoning,
  };
}

export async function requestAiSellingPrice(params: {
  productName?: string;
  shopCategory: ShopCategory;
  unit: ProductUnit;
  costPrice: number;
  imageDataUrl?: string;
  lang: Language;
}): Promise<AiPriceSuggestion> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return buildOfflinePriceSuggestion(params);
  }

  const user = auth.currentUser;
  const token = user ? await user.getIdToken() : '';
  if (!token) {
    throw new Error('Please sign in again to get AI selling price suggestions.');
  }

  const response = await fetch('/api/ai/suggest-price', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      productName: params.productName || '',
      shopCategory: params.shopCategory,
      unit: params.unit,
      costPrice: params.costPrice,
      imageDataUrl: params.imageDataUrl || undefined,
      lang: params.lang,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<AiPriceSuggestion> & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || 'Could not fetch AI selling price suggestion.');
  }

  return {
    source: 'gemini-ai',
    detectedProductName: data.detectedProductName || params.productName || 'Retail Item',
    buyCostPrice: Number(data.buyCostPrice ?? params.costPrice),
    suggestedSellingPrice: Number(data.suggestedSellingPrice ?? 0),
    profitPerUnit: Number(data.profitPerUnit ?? 0),
    recommendedMarginPercent: Number(data.recommendedMarginPercent ?? 0),
    priceRangeMin: Number(data.priceRangeMin ?? data.suggestedSellingPrice ?? 0),
    priceRangeMax: Number(data.priceRangeMax ?? data.suggestedSellingPrice ?? 0),
    reasoning: data.reasoning || 'Recommended retail price for healthy shop margin.',
  };
}

export async function requestAiInvoiceScan(params: {
  imageDataUrl: string;
  shopCategory: ShopCategory;
  existingProducts: Product[];
  lang: Language;
}): Promise<ScannedInvoiceResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('AI wholesale bill scanning requires an internet connection.');
  }
  const user = auth.currentUser;
  const token = user ? await user.getIdToken() : '';
  if (!token) {
    throw new Error('Please sign in again to scan wholesale bills with AI.');
  }

  const response = await fetch('/api/ai/scan-invoice', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      imageDataUrl: params.imageDataUrl,
      shopCategory: params.shopCategory,
      lang: params.lang,
      existingProducts: params.existingProducts.map((p) => ({
        id: p.id,
        name: p.name,
        nameMr: p.nameMr || '',
        unit: p.unit,
      })),
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<ScannedInvoiceResult> & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || 'Could not scan wholesale bill photo.');
  }

  return {
    supplierNote: data.supplierNote || 'Wholesale Bill Scan',
    items: Array.isArray(data.items) ? data.items : [],
  };
}

export async function requestAiVoiceCartParse(params: {
  transcript: string;
  existingProducts: Product[];
  lang: Language;
}): Promise<ParsedVoiceCartMatch[]> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return [];
  }
  const user = auth.currentUser;
  const token = user ? await user.getIdToken() : '';
  if (!token) return [];

  const response = await fetch('/api/ai/parse-voice-cart', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      transcript: params.transcript,
      lang: params.lang,
      existingProducts: params.existingProducts.map((p) => ({
        id: p.id,
        name: p.name,
        nameMr: p.nameMr || '',
        unit: p.unit,
        isLoose: p.isLoose,
      })),
    }),
  });

  if (!response.ok) return [];
  const data = (await response.json().catch(() => ({}))) as {
    items?: ParsedVoiceCartMatch[];
  };
  return Array.isArray(data.items) ? data.items : [];
}
