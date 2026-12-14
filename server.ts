import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type {NextFunction, Request, Response} from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import {GoogleGenAI, ThinkingLevel, Type} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const FIREBASE_PROJECT_ID = 'smartshop-96036';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const ALLOWED_CATEGORIES = new Set(['grocery', 'medical', 'hardware', 'stationery', 'other']);
const ALLOWED_UNITS = new Set(['kg', 'litre', 'pcs', 'pack', 'meter', 'strip']);

let cachedCerts: {certs: Record<string, string>; expiresAt: number} | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase verification certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = {certs, expiresAt: now + maxAgeSec * 1000};
  return certs;
}

function decodeBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

async function verifyFirebaseIdToken(token: string): Promise<{uid: string; email?: string}> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed auth token');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token header');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const signature = decodeBase64Url(sigB64);
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Invalid token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Invalid token audience');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Invalid token issuer');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Missing token subject');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Token issued in the future');
  }

  return {uid: payload.sub, email: payload.email};
}

interface AuthenticatedRequest extends Request {
  authUid?: string;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({error: 'Sign in required to use AI price suggestions.'});
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = await verifyFirebaseIdToken(token);
    req.authUid = decoded.uid;
    next();
  } catch {
    res.status(401).json({error: 'Session expired. Please sign in again.'});
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({limit: '4mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  app.post(
    '/api/ai/suggest-price',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured yet. Add GEMINI_API_KEY in Settings > Secrets to enable AI pricing.',
        });
        return;
      }

      const body = req.body as {
        productName?: unknown;
        shopCategory?: unknown;
        unit?: unknown;
        costPrice?: unknown;
        imageDataUrl?: unknown;
        lang?: unknown;
      };

      const costPrice = Number(body.costPrice);
      if (!Number.isFinite(costPrice) || costPrice < 0 || costPrice > 10000000) {
        res.status(400).json({error: 'Enter a valid purchase cost price (>= 0).'});
        return;
      }

      const shopCategory =
        typeof body.shopCategory === 'string' && ALLOWED_CATEGORIES.has(body.shopCategory)
          ? body.shopCategory
          : 'other';

      const unit =
        typeof body.unit === 'string' && ALLOWED_UNITS.has(body.unit) ? body.unit : 'pcs';

      const productName =
        typeof body.productName === 'string' ? body.productName.trim().slice(0, 120) : '';

      const lang = typeof body.lang === 'string' ? body.lang.trim().slice(0, 10) : 'en';

      let inlineImagePart: {inlineData: {mimeType: string; data: string}} | null = null;
      if (typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
        const match = body.imageDataUrl
          .trim()
          .match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
        if (!match) {
          res.status(400).json({error: 'Invalid image format. Please use a JPG, PNG, or WEBP photo.'});
          return;
        }
        const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
        const data = match[2];
        if (data.length > 4 * 1024 * 1024) {
          res.status(400).json({error: 'Photo is too large. Please capture a smaller photo.'});
          return;
        }
        inlineImagePart = {inlineData: {mimeType, data}};
      }

      if (!inlineImagePart && !productName && costPrice <= 0) {
        res.status(400).json({
          error: 'Provide a product photo, product name, or purchase cost price for AI analysis.',
        });
        return;
      }

      const langInstruction =
        lang === 'mr'
          ? 'Write the brief reasoning in simple everyday Marathi (Devanagari script) mixed with clear INR numbers.'
          : lang === 'hi'
          ? 'Write the brief reasoning in simple everyday Hindi (Devanagari script) mixed with clear INR numbers.'
          : 'Write the brief reasoning in clear, concise Indian retail English.';

      const promptText = [
        `You are an Indian retail pricing advisor helping a ${shopCategory} shopkeeper set a profitable selling price.`,
        productName ? `Product entered by shopkeeper: "${productName}".` : '',
        `Unit: ${unit}.`,
        costPrice > 0
          ? `Shopkeeper's purchase (buy) cost price: Rs.${costPrice.toFixed(2)} per ${unit}.`
          : 'Purchase cost was not entered yet; if visible on the photo (like MRP or wholesale rate), estimate typical buy cost & retail price.',
        inlineImagePart
          ? 'Inspect the attached product/stock photo carefully. Identify the item name/brand/pack size if visible, check MRP if printed (never suggest above printed MRP for packaged MRP goods), and recommend the best retail selling price so the shopkeeper earns a fair profit.'
          : 'Suggest the optimal Indian retail selling price above the purchase cost based on typical retail margins for this shop category.',
        'Round suggestedSellingPrice to practical Indian retail pricing (whole rupees or .50).',
        langInstruction,
      ]
        .filter(Boolean)
        .join('\n');

      const parts = inlineImagePart
        ? [inlineImagePart, {text: promptText}]
        : [{text: promptText}];

      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {parts},
          config: {
            thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedProductName: {
                  type: Type.STRING,
                  description: 'Product name identified from photo or input.',
                },
                estimatedCostPrice: {
                  type: Type.NUMBER,
                  description: 'Confirmed or estimated purchase cost in INR per unit.',
                },
                suggestedSellingPrice: {
                  type: Type.NUMBER,
                  description: 'Recommended retail selling price in INR per unit.',
                },
                profitPerUnit: {
                  type: Type.NUMBER,
                  description: 'Expected net profit in INR per unit (selling - cost).',
                },
                recommendedMarginPercent: {
                  type: Type.NUMBER,
                  description: 'Profit margin percentage on selling price.',
                },
                priceRangeMin: {
                  type: Type.NUMBER,
                  description: 'Competitive minimum selling price in INR.',
                },
                priceRangeMax: {
                  type: Type.NUMBER,
                  description: 'Maximum competitive / MRP selling price in INR.',
                },
                reasoning: {
                  type: Type.STRING,
                  description: '1-2 short practical sentences explaining the suggested selling price.',
                },
              },
              required: [
                'detectedProductName',
                'estimatedCostPrice',
                'suggestedSellingPrice',
                'profitPerUnit',
                'recommendedMarginPercent',
                'priceRangeMin',
                'priceRangeMax',
                'reasoning',
              ],
            },
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          res.status(502).json({error: 'AI returned an empty pricing response. Please try again.'});
          return;
        }

        const parsed = JSON.parse(rawText) as {
          detectedProductName?: string;
          estimatedCostPrice?: number;
          suggestedSellingPrice?: number;
          profitPerUnit?: number;
          recommendedMarginPercent?: number;
          priceRangeMin?: number;
          priceRangeMax?: number;
          reasoning?: string;
        };

        const effectiveCost =
          costPrice > 0 ? costPrice : Math.max(0, Number(parsed.estimatedCostPrice || 0));
        const suggestedPrice = Math.max(
          effectiveCost,
          Number(parsed.suggestedSellingPrice || Math.ceil(effectiveCost * 1.15))
        );
        const profitPerUnit = Number((suggestedPrice - effectiveCost).toFixed(2));
        const marginPct =
          suggestedPrice > 0
            ? Number(((profitPerUnit / suggestedPrice) * 100).toFixed(1))
            : 0;

        res.json({
          detectedProductName: parsed.detectedProductName || productName || 'Retail Item',
          buyCostPrice: Number(effectiveCost.toFixed(2)),
          suggestedSellingPrice: Number(suggestedPrice.toFixed(2)),
          profitPerUnit,
          recommendedMarginPercent: marginPct,
          priceRangeMin: Number((parsed.priceRangeMin || suggestedPrice).toFixed(2)),
          priceRangeMax: Number((parsed.priceRangeMax || suggestedPrice).toFixed(2)),
          reasoning:
            parsed.reasoning ||
            'Suggested retail price maintains healthy shopkeeper margin while staying competitive.',
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to generate AI price suggestion.';
        const status =
          message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
            ? 429
            : message.includes('403') || message.includes('PERMISSION_DENIED')
            ? 403
            : 500;
        res.status(status).json({error: message});
      }
    }
  );

  app.post(
    '/api/ai/scan-invoice',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'GEMINI_API_KEY is not configured yet. Add GEMINI_API_KEY in Settings > Secrets to enable AI bill scanning.',
        });
        return;
      }

      const body = req.body as {
        imageDataUrl?: unknown;
        shopCategory?: unknown;
        existingProducts?: unknown;
        lang?: unknown;
      };

      if (typeof body.imageDataUrl !== 'string' || !body.imageDataUrl.trim()) {
        res.status(400).json({error: 'Capture or upload a wholesale bill photo first.'});
        return;
      }

      const match = body.imageDataUrl
        .trim()
        .match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) {
        res.status(400).json({error: 'Invalid image format. Please use JPG, PNG, or WEBP.'});
        return;
      }
      const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
      const data = match[2];
      if (data.length > 5 * 1024 * 1024) {
        res.status(400).json({error: 'Photo is too large. Please capture a smaller bill photo.'});
        return;
      }

      const shopCategory =
        typeof body.shopCategory === 'string' && ALLOWED_CATEGORIES.has(body.shopCategory)
          ? body.shopCategory
          : 'other';

      const catalogList = Array.isArray(body.existingProducts)
        ? body.existingProducts
            .slice(0, 120)
            .map((p: unknown) => {
              const item = p as {id?: unknown; name?: unknown; nameMr?: unknown; unit?: unknown};
              return {
                id: typeof item?.id === 'string' ? item.id.slice(0, 80) : '',
                name: typeof item?.name === 'string' ? item.name.slice(0, 80) : '',
                nameMr: typeof item?.nameMr === 'string' ? item.nameMr.slice(0, 80) : '',
                unit: typeof item?.unit === 'string' && ALLOWED_UNITS.has(item.unit) ? item.unit : 'pcs',
              };
            })
            .filter((p) => p.id && p.name)
        : [];

      const promptText = [
        `You are an expert Indian retail inventory & wholesale invoice OCR assistant for a ${shopCategory} shop.`,
        'Extract EVERY purchased line item visible on this wholesale bill / supplier challan photo.',
        'For each item, extract: item name, purchased quantity, unit (must be one of: kg, litre, pcs, pack, meter, strip), unit buy cost price in INR (if only total line amount is shown, divide by quantity to get unit buy cost), and suggest a practical retail selling price in INR (with healthy shopkeeper margin above buy cost, respecting MRP if printed).',
        catalogList.length > 0
          ? `Match each extracted item to the closest existing product ID from this shop catalog if it is clearly the same product, otherwise leave matchedProductId empty:\n${JSON.stringify(
              catalogList
            )}`
          : 'No existing products provided; set matchedProductId to empty string for all items.',
      ].join('\n');

      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [{inlineData: {mimeType, data}}, {text: promptText}],
          },
          config: {
            thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                supplierNote: {
                  type: Type.STRING,
                  description: 'Supplier name, bill/challan number, or date if visible.',
                },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      matchedProductId: {
                        type: Type.STRING,
                        description: 'Matching product id from catalog, or empty string if new.',
                      },
                      name: {
                        type: Type.STRING,
                        description: 'Clean product name.',
                      },
                      quantity: {
                        type: Type.NUMBER,
                        description: 'Purchased quantity (> 0).',
                      },
                      unit: {
                        type: Type.STRING,
                        description: 'One of kg, litre, pcs, pack, meter, strip.',
                      },
                      buyCostPrice: {
                        type: Type.NUMBER,
                        description: 'Unit purchase cost in INR.',
                      },
                      suggestedSellingPrice: {
                        type: Type.NUMBER,
                        description: 'Suggested retail selling price in INR per unit.',
                      },
                      isLoose: {
                        type: Type.BOOLEAN,
                        description: 'True if sold loose by kg/litre/meter.',
                      },
                    },
                    required: [
                      'matchedProductId',
                      'name',
                      'quantity',
                      'unit',
                      'buyCostPrice',
                      'suggestedSellingPrice',
                      'isLoose',
                    ],
                  },
                },
              },
              required: ['supplierNote', 'items'],
            },
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          res.status(502).json({error: 'Could not read bill items from photo. Please try a clearer photo.'});
          return;
        }

        const parsed = JSON.parse(rawText) as {
          supplierNote?: string;
          items?: Array<{
            matchedProductId?: string;
            name?: string;
            quantity?: number;
            unit?: string;
            buyCostPrice?: number;
            suggestedSellingPrice?: number;
            isLoose?: boolean;
          }>;
        };

        const validIdSet = new Set(catalogList.map((c) => c.id));
        const cleanItems = (Array.isArray(parsed.items) ? parsed.items : [])
          .slice(0, 40)
          .map((item) => {
            const qty = Math.max(0.1, Number(item.quantity) || 1);
            const cost = Math.max(0, Number(item.buyCostPrice) || 0);
            const unit = item.unit && ALLOWED_UNITS.has(item.unit) ? item.unit : 'pack';
            const sell = Math.max(
              cost > 0 ? cost : 1,
              Number(item.suggestedSellingPrice) || (cost > 0 ? Math.ceil(cost * 1.18) : 10)
            );
            const matchedId =
              typeof item.matchedProductId === 'string' && validIdSet.has(item.matchedProductId)
                ? item.matchedProductId
                : '';
            return {
              matchedProductId: matchedId,
              name: String(item.name || 'Wholesale Item').trim().slice(0, 120),
              quantity: Number(qty.toFixed(3)),
              unit,
              buyCostPrice: Number(cost.toFixed(2)),
              suggestedSellingPrice: Number(sell.toFixed(2)),
              isLoose: Boolean(item.isLoose) || unit === 'kg' || unit === 'litre' || unit === 'meter',
            };
          })
          .filter((x) => x.name.length > 0);

        res.json({
          supplierNote: String(parsed.supplierNote || 'Wholesale Bill Scan').trim().slice(0, 140),
          items: cleanItems,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to scan wholesale bill photo.';
        res.status(500).json({error: message});
      }
    }
  );

  app.post(
    '/api/ai/parse-voice-cart',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured. Using offline parser instead.',
        });
        return;
      }

      const body = req.body as {
        transcript?: unknown;
        existingProducts?: unknown;
        lang?: unknown;
      };

      const transcript =
        typeof body.transcript === 'string' ? body.transcript.trim().slice(0, 500) : '';
      if (!transcript) {
        res.status(400).json({error: 'Transcript is required.'});
        return;
      }

      const catalogList = Array.isArray(body.existingProducts)
        ? body.existingProducts
            .slice(0, 150)
            .map((p: unknown) => {
              const item = p as {
                id?: unknown;
                name?: unknown;
                nameMr?: unknown;
                unit?: unknown;
                isLoose?: unknown;
              };
              return {
                id: typeof item?.id === 'string' ? item.id.slice(0, 80) : '',
                name: typeof item?.name === 'string' ? item.name.slice(0, 80) : '',
                nameMr: typeof item?.nameMr === 'string' ? item.nameMr.slice(0, 80) : '',
                unit: typeof item?.unit === 'string' && ALLOWED_UNITS.has(item.unit) ? item.unit : 'pcs',
                isLoose: Boolean(item?.isLoose),
              };
            })
            .filter((p) => p.id && p.name)
        : [];

      if (catalogList.length === 0) {
        res.json({items: []});
        return;
      }

      const promptText = [
        'You convert a shopkeeper/customer spoken order (in English, Marathi, Hindi, Hinglish, or regional Indian languages) into matching POS cart items.',
        `Spoken order: "${transcript}"`,
        `Shop catalog:\n${JSON.stringify(catalogList)}`,
        'Return only items clearly mentioned in the order that match a catalog productId.',
        'If a loose product is in kg/litre and customer says "500 gram" or "अर्धा किलो" or "250g", return quantity as decimal in the catalog product unit (e.g., 0.5 or 0.25).',
        'If quantity is omitted, default to 1.',
      ].join('\n');

      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {parts: [{text: promptText}]},
          config: {
            thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      productId: {type: Type.STRING},
                      quantity: {type: Type.NUMBER},
                      weightLabel: {type: Type.STRING},
                    },
                    required: ['productId', 'quantity'],
                  },
                },
              },
              required: ['items'],
            },
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          res.json({items: []});
          return;
        }
        const parsed = JSON.parse(rawText) as {
          items?: Array<{productId?: string; quantity?: number; weightLabel?: string}>;
        };
        const validIds = new Set(catalogList.map((c) => c.id));
        const items = (Array.isArray(parsed.items) ? parsed.items : [])
          .filter((i) => typeof i.productId === 'string' && validIds.has(i.productId))
          .map((i) => ({
            productId: i.productId!,
            quantity: Math.max(0.05, Number((Number(i.quantity) || 1).toFixed(3))),
            weightLabel: typeof i.weightLabel === 'string' ? i.weightLabel.slice(0, 30) : undefined,
          }));
        res.json({items});
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to parse voice order.';
        res.status(500).json({error: message});
      }
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript').send('export default function registerDevSW() {}\n');
    });
    app.get('/registerSW.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript').send('// disabled in dev\n');
    });
    app.get(['/sw.js', '/dev-sw.js'], (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res
        .type('application/javascript')
        .send(
          'self.addEventListener("install", () => self.skipWaiting());\n' +
            'self.addEventListener("activate", async () => { await self.registration.unregister(); });\n'
        );
    });

    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SmartShop server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
