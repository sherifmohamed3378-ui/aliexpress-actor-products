/**
 * AliExpress Price Extractor
 * Fully compliant with IExtractor async interface and SourceMetadata structure.
 */

import type { ExtractionContext } from '../../core/extraction/ExtractionContext.js';
import type { Field } from '../../types/common/Field.js';

export interface PriceExtractorResult {
  amount: number | null;
  originalAmount: number | null;
  currency: string | null;
}

export class PriceExtractor {
  public readonly id = 'price';
  public readonly name = 'price';
  public readonly signals = ['price', 'priceModule', 'runParams', '__AEP_DATA__', 'salePrice'];

  // ✅ ADD: extractMany required by IExtractor
  public async extractMany(context: ExtractionContext): Promise<Field<PriceExtractorResult>[]> {
    const single = await this.extract(context);
    return single ? [single] : [];
  }

  public canExtract(_context: ExtractionContext): boolean {
    return true;
  }

  public async extract(contextOrWindowObjects: ExtractionContext | any = {}): Promise<Field<PriceExtractorResult> | null> {
    let windowObjects: Record<string, any> = {};
    let html = '';
    let networkResponses: Array<{ url: string; body: string }> = [];
    let detectedSourceKey: string | null = null;

    if (contextOrWindowObjects && typeof contextOrWindowObjects === 'object') {
      const discovery = contextOrWindowObjects.discovery;
      if (discovery?.sources) {
        for (const source of discovery.sources) {
          if (source.data && typeof source.data === 'object') {
            Object.assign(windowObjects, source.data);
          }
        }
        html = contextOrWindowObjects.getHtml?.() || '';
        networkResponses = contextOrWindowObjects.networkResponses || [];
      } else if ('windowObjects' in contextOrWindowObjects || 'html' in contextOrWindowObjects) {
        windowObjects = contextOrWindowObjects.windowObjects || {};
        html = contextOrWindowObjects.html || '';
        networkResponses = contextOrWindowObjects.networkResponses || [];
      } else {
        windowObjects = contextOrWindowObjects || {};
      }
    }

    let amount: number | null = null;
    let originalAmount: number | null = null;
    let currency: string | null = null;

    // ========== 🔴 FIX 1: HIGHEST PRIORITY — API Network Response (mtop.aliexpress.pdp.pc.query) ==========
    if (amount === null) {
      for (const resp of networkResponses) {
        try {
          const body = typeof resp.body === 'string' ? JSON.parse(resp.body) : resp.body;
          const result = body?.data?.result || body?.result;
          
          if (result?.PRICE?.skuIdStrPriceInfoMap) {
            const priceModule = result.PRICE;
            const skuMap = priceModule.skuIdStrPriceInfoMap;
            const selectedSkuId = result.SKU?.selectedSkuIdStr || Object.keys(skuMap)[0];
            
            if (selectedSkuId && skuMap[selectedSkuId]) {
              const skuPrice = skuMap[selectedSkuId];
              detectedSourceKey = 'api.PRICE.skuIdStrPriceInfoMap';
              
              // Parse sale price
              if (skuPrice.salePrice?.value) {
                amount = parseFloat(String(skuPrice.salePrice.value));
              } else if (skuPrice.salePriceString) {
                amount = this.cleanPriceString(skuPrice.salePriceString);
              }
              
              // Parse original price
              if (skuPrice.originalPrice?.value) {
                originalAmount = parseFloat(String(skuPrice.originalPrice.value));
                currency = skuPrice.originalPrice.currency || null;
              } else if (skuPrice.originalPriceStr) {
                originalAmount = this.cleanPriceString(skuPrice.originalPriceStr);
              }
              
              // Fallback currency detection
              if (!currency && skuPrice.salePriceString) {
                currency = this.detectCurrency(skuPrice.salePriceString);
              }
              
              if (amount && amount > 0) break;
            }
          }
        } catch {
          // ignore malformed responses
        }
      }
    }

    // Direct fields (for unit tests)
    if (amount === null && windowObjects.salePrice !== undefined) {
      const parsed = parseFloat(String(windowObjects.salePrice));
      if (!isNaN(parsed) && parsed > 0) {
        amount = parsed;
        detectedSourceKey = 'salePrice';
      }
    }
    if (amount === null && windowObjects.price !== undefined) {
      const rawPrice = String(windowObjects.price);
      const numericMatch = rawPrice.match(/-?\d+(\.\d+)?/);
      if (numericMatch) {
        const parsed = parseFloat(numericMatch[0]);
        if (!isNaN(parsed) && parsed > 0) {
          amount = parsed;
          detectedSourceKey = 'price';
        }
      }
    }

    // window.runParams
    if (amount === null) {
      const runParams = windowObjects?.runParams;
      if (runParams?.data?.priceModule) {
        const pm = runParams.data.priceModule;
        detectedSourceKey = 'runParams.data.priceModule';

        const currentVal =
          pm.minActivityAmount?.value ??
          pm.minAmount?.value ??
          pm.skuPriceList?.[0]?.skuVal?.actSkuPrice?.value ??
          pm.skuPriceList?.[0]?.skuVal?.skuPrice?.value ??
          pm.maxAmount?.value;

        if (currentVal !== undefined && currentVal !== null) {
          const parsed = parseFloat(String(currentVal));
          if (!isNaN(parsed) && parsed > 0) amount = parsed;
        }

        const origVal = pm.maxAmount?.value ?? pm.origPrice?.value;
        if (origVal !== undefined && origVal !== null) {
          const parsedOrig = parseFloat(String(origVal));
          if (!isNaN(parsedOrig) && parsedOrig > 0) originalAmount = parsedOrig;
        }

        currency = pm.minAmount?.currency ?? pm.currencyCode ?? null;
      }
    }

    // window.__AEP_DATA__
    if (amount === null && windowObjects?.__AEP_DATA__) {
      const aep = windowObjects.__AEP_DATA__;
      const priceComp = aep?.productInfoComponent?.priceComponent || aep?.priceComponent || aep?.priceModule;
      if (priceComp) {
        detectedSourceKey = 'window.__AEP_DATA__.priceComponent';
        const currentVal = priceComp.discountPrice?.value ?? priceComp.minAmount?.value ?? priceComp.price?.value;
        if (currentVal !== undefined && currentVal !== null) {
          const parsed = parseFloat(String(currentVal));
          if (!isNaN(parsed) && parsed > 0) amount = parsed;
        }
        const origVal = priceComp.origPrice?.value ?? priceComp.maxAmount?.value;
        if (origVal !== undefined && origVal !== null) {
          const parsedOrig = parseFloat(String(origVal));
          if (!isNaN(parsedOrig) && parsedOrig > 0) originalAmount = parsedOrig;
        }
        currency = currency ?? priceComp.minAmount?.currency ?? priceComp.currencyCode ?? null;
      }
    }

    // Regex fallback
    if (amount === null) {
      const rawScripts = html || '';
      if (rawScripts.length > 0) {
        detectedSourceKey = 'raw_script_regex';
        const minAmountMatch = rawScripts.match(/"minAmount":\s*\{\s*"currency":\s*"([^"]+)",\s*"value":\s*([\d.]+)/);
        if (minAmountMatch?.[1] && minAmountMatch?.[2]) {
          currency = currency ?? minAmountMatch[1];
          const parsed = parseFloat(minAmountMatch[2]);
          if (!isNaN(parsed) && parsed > 0) amount = parsed;
        } else {
          const formatedAmountMatch = rawScripts.match(/"formatedAmount":\s*"([^"]+)"/);
          if (formatedAmountMatch?.[1]) {
            const cleanPrice = formatedAmountMatch[1].replace(/[^0-9.]/g, '');
            if (cleanPrice) {
              const parsed = parseFloat(cleanPrice);
              if (!isNaN(parsed) && parsed > 0) amount = parsed;
            }
          }
        }
      }
    }

    // ✅ FIX: Final validation - reject non-positive amounts
    if (amount !== null && amount <= 0) amount = null;
    if (originalAmount !== null && originalAmount <= 0) originalAmount = null;

    if (amount === null && originalAmount === null) {
      return null;
    }

    return {
      name: 'price',
      value: {
        amount,
        originalAmount,
        currency,
      },
      confidence: 1.0,
      source: {
        name: 'PriceExtractor',
        sourceType: 'extractor' as any,
        sourceKey: detectedSourceKey ?? 'unknown',
        path: 'price',
        collectorId: 'PriceExtractor',
        timestamp: Date.now(),
        confidence: 1.0,
      } as any,
      sourceKey: detectedSourceKey ?? 'unknown',
      metadata: {
        extractionTimeMs: 0,
        traversalDepth: 0,
        alternativesConsidered: 0,
        normalizationApplied: false,
        validationPassed: true,
      } as any,
    } as Field<PriceExtractorResult>;
  }

  // 🔴 NEW: Helper to clean price strings like "SAR 404.42"
  private cleanPriceString(str: string): number | null {
    if (!str) return null;
    const cleaned = str.replace(/[^\d.]/g, '');
    const val = parseFloat(cleaned);
    return isNaN(val) || val <= 0 ? null : val;
  }

  // 🔴 NEW: Detect currency from price string
  private detectCurrency(str: string): string | null {
    if (!str) return null;
    if (str.includes('ر.س') || str.includes('SAR')) return 'SAR';
    if (str.includes('$') || str.includes('USD')) return 'USD';
    if (str.includes('€')) return 'EUR';
    if (str.includes('£')) return 'GBP';
    if (str.includes('د.إ') || str.includes('AED')) return 'AED';
    return null;
  }
}