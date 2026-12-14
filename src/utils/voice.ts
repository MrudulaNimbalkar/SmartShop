import {Language, Product} from '../types';
import {getSpeechLocale} from '../i18n/translations';

interface SpeechRecognitionAlternative {
  transcript: string;
}

interface SpeechRecognitionResult {
  0: SpeechRecognitionAlternative;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResult>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: {error: string}) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function isVoiceSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export function startVoiceRecognition(params: {
  lang: Language;
  onResult: (transcript: string) => void;
  onError?: (msg: string) => void;
  onEnd?: () => void;
}): () => void {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  const RecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

  if (!RecognitionCtor) {
    params.onError?.('Voice input is not supported in this browser.');
    params.onEnd?.();
    return () => {};
  }

  const recognition = new RecognitionCtor();
  recognition.lang = getSpeechLocale(params.lang);
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim() || '';
    if (transcript) {
      params.onResult(transcript);
    }
  };

  recognition.onerror = (event) => {
    params.onError?.(event.error || 'Voice error');
  };

  recognition.onend = () => {
    params.onEnd?.();
  };

  try {
    recognition.start();
  } catch {
    params.onEnd?.();
  }

  return () => {
    try {
      recognition.stop();
    } catch {
      // Ignore stop errors
    }
  };
}

// Converts Devanagari / regional digits to ASCII digits
function normalizeDigits(text: string): string {
  const digitMaps: Record<string, string> = {
    '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
    '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
    '૦': '0', '૧': '1', '૨': '2', '૩': '3', '૪': '4',
    '૫': '5', '૬': '6', '૭': '7', '૮': '8', '૯': '9',
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
  };
  return text.replace(/[०-९૦-૯০-৯]/g, (ch) => digitMaps[ch] || ch);
}

/**
 * Parses spoken Udhar statements like:
 * - "Ramesh Patil 500"
 * - "Suresh Kulkarni 250 rupees pending"
 * - "रमेश पाटील ५०० रुपये बाकी"
 */
export function parseVoiceUdhar(rawTranscript: string): {
  name: string;
  amount: number | null;
} {
  const normalized = normalizeDigits(rawTranscript).trim();
  const amtMatch = normalized.match(/(\d+(?:\.\d{1,2})?)/);
  const amount = amtMatch ? Number(amtMatch[1]) : null;

  const fillerWords =
    /\b(rupees|rs|inr|pending|udhar|credit|due|balance|remaining|baki|baaki|yene|paise|रुपये|बाकी|उधार|पैसे|येणे|देणे)\b/gi;

  const cleanedName = normalized
    .replace(/(\d+(?:\.\d{1,2})?)/g, ' ')
    .replace(fillerWords, ' ')
    .replace(/[₹.,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    name: cleanedName,
    amount: amount && amount > 0 ? amount : null,
  };
}

export interface ParsedVoiceCartItem {
  product: Product;
  quantity: number;
  weightLabel?: string;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  ek: 1,
  एक: 1,
  two: 2,
  don: 2,
  do: 2,
  दोन: 2,
  दो: 2,
  three: 3,
  tin: 3,
  teen: 3,
  तीन: 3,
  four: 4,
  char: 4,
  चार: 4,
  five: 5,
  pach: 5,
  paach: 5,
  पाच: 5,
  पाँच: 5,
  six: 6,
  saha: 6,
  chhah: 6,
  सहा: 6,
  छह: 6,
  seven: 7,
  sat: 7,
  saat: 7,
  सात: 7,
  eight: 8,
  ath: 8,
  aath: 8,
  आठ: 8,
  nine: 9,
  nau: 9,
  नऊ: 9,
  नौ: 9,
  ten: 10,
  daha: 10,
  das: 10,
  दहा: 10,
  दस: 10,
  half: 0.5,
  ardha: 0.5,
  aadha: 0.5,
  अर्धा: 0.5,
  आधा: 0.5,
  quarter: 0.25,
  pav: 0.25,
  पाव: 0.25,
  paun: 0.75,
  पाऊण: 0.75,
  पौन: 0.75,
  savva: 1.25,
  sava: 1.25,
  सव्वा: 1.25,
  सवा: 1.25,
  did: 1.5,
  dedh: 1.5,
  दीड: 1.5,
  डेढ़: 1.5,
  adich: 2.5,
  dhai: 2.5,
  अडीच: 2.5,
  ढाई: 2.5,
};

function cleanTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[()[\].,/\\!?_-]+/g, ' ')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Offline Marathi/Hindi/English multi-item voice order parser.
 * Example: "2 kg Sugar, 1 Maggi, अर्धा किलो तांदूळ"
 */
export function parseVoiceCartOrder(
  rawTranscript: string,
  products: Product[]
): ParsedVoiceCartItem[] {
  if (!rawTranscript.trim() || products.length === 0) return [];
  const normalized = normalizeDigits(rawTranscript).trim();
  const clauses = normalized
    .split(/[,;|+\n]+|\b(?:and|aur|ani|aani)\b|आणि|और|व/gi)
    .map((c) => c.trim())
    .filter(Boolean);

  const unitNoise = new Set([
    'kg',
    'kilo',
    'kilogram',
    'किलो',
    'g',
    'gm',
    'gms',
    'gram',
    'grams',
    'ग्रॅम',
    'ग्राम',
    'l',
    'ltr',
    'litre',
    'liter',
    'लीटर',
    'लिटर',
    'ml',
    'मिली',
    'pack',
    'packs',
    'pkt',
    'पॅक',
    'पुडा',
    'pcs',
    'pc',
    'piece',
    'pieces',
    'नग',
    'strip',
    'strips',
    'स्ट्रिप',
    'meter',
    'mtr',
    'मीटर',
    'rupees',
    'rs',
    'please',
    'give',
    'add',
    'दिया',
    'द्या',
    'दे',
    'लागतो',
  ]);

  const results: ParsedVoiceCartItem[] = [];

  for (const clause of clauses) {
    let working = clause.toLowerCase();
    let rawNum: number | null = null;
    let detectedSmallUnit: 'g' | 'ml' | null = null;
    let detectedLargeUnit: 'kg' | 'litre' | null = null;

    // 1. Detect attached or spaced unit with number, e.g., 500g, 2 kg, 250 ml
    const numUnitMatch = working.match(
      /(\d+(?:\.\d+)?)\s*(kg|kilo|kilogram|किलो|gm|gms|gram|grams|g|ग्रॅम|ग्राम|litre|liter|ltr|l|लीटर|लिटर|ml|मिली|pack|packs|pkt|पॅक|पुडा|pcs|pc|नग|strip|स्ट्रिप)?/i
    );
    if (numUnitMatch) {
      rawNum = Number(numUnitMatch[1]);
      const unitStr = (numUnitMatch[2] || '').toLowerCase();
      if (/^(gm|gms|gram|grams|g|ग्रॅम|ग्राम)$/.test(unitStr)) detectedSmallUnit = 'g';
      else if (/^(ml|मिली)$/.test(unitStr)) detectedSmallUnit = 'ml';
      else if (/^(kg|kilo|kilogram|किलो)$/.test(unitStr)) detectedLargeUnit = 'kg';
      else if (/^(litre|liter|ltr|l|लीटर|लिटर)$/.test(unitStr)) detectedLargeUnit = 'litre';
      working = working.replace(numUnitMatch[0], ' ');
    }

    // 2. Check number words if no digit matched
    const tokens = cleanTokens(working);
    const searchTokens: string[] = [];
    for (const tok of tokens) {
      if (rawNum === null && NUMBER_WORDS[tok] !== undefined) {
        rawNum = NUMBER_WORDS[tok];
        continue;
      }
      if (/^(gm|gms|gram|grams|g|ग्रॅम|ग्राम)$/.test(tok)) {
        detectedSmallUnit = 'g';
        continue;
      }
      if (/^(ml|मिली)$/.test(tok)) {
        detectedSmallUnit = 'ml';
        continue;
      }
      if (/^(kg|kilo|kilogram|किलो)$/.test(tok)) {
        detectedLargeUnit = 'kg';
        continue;
      }
      if (/^(litre|liter|ltr|l|लीटर|लिटर)$/.test(tok)) {
        detectedLargeUnit = 'litre';
        continue;
      }
      if (!unitNoise.has(tok) && !/^\d+(?:\.\d+)?$/.test(tok)) {
        searchTokens.push(tok);
      }
    }

    if (searchTokens.length === 0) continue;
    const searchPhrase = searchTokens.join(' ');

    // 3. Score against products
    let bestProduct: Product | null = null;
    let bestScore = 0;

    for (const prod of products) {
      const names = [prod.name.toLowerCase(), (prod.nameMr || '').toLowerCase()].filter(Boolean);
      let prodBest = 0;
      for (const candidateName of names) {
        if (candidateName === searchPhrase) {
          prodBest = Math.max(prodBest, 100);
        } else if (candidateName.includes(searchPhrase) || searchPhrase.includes(candidateName)) {
          prodBest = Math.max(prodBest, 75);
        } else {
          const candTokens = cleanTokens(candidateName);
          let overlap = 0;
          for (const st of searchTokens) {
            if (st.length < 2) continue;
            if (candTokens.some((ct) => ct.includes(st) || st.includes(ct))) {
              overlap += 1;
            }
          }
          if (overlap > 0) {
            const ratio = overlap / Math.max(searchTokens.length, 1);
            prodBest = Math.max(prodBest, 40 * ratio + overlap * 10);
          }
        }
      }
      if (prodBest > bestScore) {
        bestScore = prodBest;
        bestProduct = prod;
      }
    }

    if (!bestProduct || bestScore < 35) continue;

    let qty = rawNum !== null && rawNum > 0 ? rawNum : 1;
    let weightLabel: string | undefined;

    if (bestProduct.isLoose) {
      if (detectedSmallUnit === 'g' && bestProduct.unit === 'kg') {
        weightLabel = `${qty}g`;
        qty = Number((qty / 1000).toFixed(3));
      } else if (detectedSmallUnit === 'ml' && bestProduct.unit === 'litre') {
        weightLabel = `${qty}ml`;
        qty = Number((qty / 1000).toFixed(3));
      } else {
        // Default loose unit
        if (qty < 1 && bestProduct.unit === 'kg' && detectedLargeUnit !== 'kg' && qty >= 0.1) {
          weightLabel = `${Math.round(qty * 1000)}g`;
        } else if (qty < 1 && bestProduct.unit === 'litre' && detectedLargeUnit !== 'litre') {
          weightLabel = `${Math.round(qty * 1000)}ml`;
        } else {
          weightLabel = `${qty} ${bestProduct.unit}`;
        }
      }
    } else {
      qty = Math.max(1, Math.round(qty));
    }

    results.push({
      product: bestProduct,
      quantity: qty,
      ...(weightLabel ? {weightLabel} : {}),
    });
  }

  return results;
}
