import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { PriceNormalizer } from '../../normalizers/PriceNormalizer.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { PriceValue } from '../../types/product/Product.js';

const MIN_PLAUSIBLE_PRICE = 0.01;
const MAX_PLAUSIBLE_PRICE = 100000;

function unwrapPriceValue(value: unknown): unknown {
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const hasPriceShape =
      'value' in obj && ('currency' in obj || 'formatedAmount' in obj);
    if (hasPriceShape) return obj['value'];
  }
  return value;
}

export class OriginalPriceExtractor extends BaseExtractor<PriceValue> {
  override readonly id: string = 'originalPrice';
  override readonly signals = ['originalPrice'] as const;

  // 🟢 1. تقييد المسار لتجنب البحث في أجزاء الـ Recommendations أو الـ Banners
  override readonly pathPrefix = 'priceModule';

  protected override parseEntry(entry: FoundEntry): PriceValue | null {
    // ========== 🔴 FIX: Check for API SKU price map first ==========
    if (entry.value && typeof entry.value === 'object') {
      const obj = entry.value as Record<string, unknown>;
      
      // If this is a skuIdStrPriceInfoMap entry, extract original price
      if (obj['originalPrice'] || obj['originalPriceStr']) {
        let amount: number | null = null;
        let currency: string | null = null;
        
        if (obj['originalPrice'] && typeof obj['originalPrice'] === 'object') {
          const op = obj['originalPrice'] as Record<string, unknown>;
          if (typeof op['value'] === 'string' || typeof op['value'] === 'number') {
            amount = parseFloat(String(op['value']));
          }
          if (typeof op['currency'] === 'string') {
            currency = op['currency'];
          }
        } else if (obj['originalPriceStr']) {
          amount = this.cleanPriceString(String(obj['originalPriceStr']));
          currency = this.detectCurrency(String(obj['originalPriceStr']));
        }
        
        if (amount && amount > 0) {
          return { amount };
        }
      }
    }
    
    const normalized = PriceNormalizer.normalize(unwrapPriceValue(entry.value));
    return normalized;
  }

  // 🟢 2. استخدام دالة validate() المدمجة في BaseExtractor للتحقق من السعر
  override validate(value: PriceValue): boolean {
    const isBasicValid = super.validate(value);
    return (
      isBasicValid &&
      typeof value.amount === 'number' &&
      value.amount >= MIN_PLAUSIBLE_PRICE &&
      value.amount <= MAX_PLAUSIBLE_PRICE
    );
  }

  // 🔴 NEW: Helper to clean price strings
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

export class SalePriceExtractor extends BaseExtractor<PriceValue> {
  override readonly id: string = 'salePrice';
  override readonly signals = ['salePriceString', 'salePriceLocal'] as const;

  // 🟢 1. تقييد المسار
  override readonly pathPrefix = 'priceModule';

  private static readonly SENTINEL_AMOUNTS = new Set([1, 1.0]);

  protected override parseEntry(entry: FoundEntry): PriceValue | null {
    // ========== 🔴 FIX: Check for API SKU price map entry first ==========
    if (entry.value && typeof entry.value === 'object') {
      const obj = entry.value as Record<string, unknown>;
      
      if (obj['salePrice'] || obj['salePriceString'] || obj['skuActivityAmount']) {
        let amount: number | null = null;
        let currency: string | null = null;
        
        if (obj['salePrice'] && typeof obj['salePrice'] === 'object') {
          const sp = obj['salePrice'] as Record<string, unknown>;
          if (typeof sp['value'] === 'string' || typeof sp['value'] === 'number') {
            amount = parseFloat(String(sp['value']));
          }
          if (typeof sp['currency'] === 'string') {
            currency = sp['currency'];
          }
        } else if (obj['salePriceString']) {
          amount = this.cleanPriceString(String(obj['salePriceString']));
          currency = this.detectCurrency(String(obj['salePriceString']));
        } else if (obj['skuActivityAmount'] && typeof obj['skuActivityAmount'] === 'object') {
          const sa = obj['skuActivityAmount'] as Record<string, unknown>;
          if (typeof sa['value'] === 'string' || typeof sa['value'] === 'number') {
            amount = parseFloat(String(sa['value']));
          }
        }
        
        if (amount && amount > 0) {
          return { amount };
        }
      }
    }

    const rawValue =
      typeof entry.value === 'string' && entry.value.includes('|')
        ? entry.value.split('|')[0]
        : entry.value;

    const normalized = PriceNormalizer.normalize(unwrapPriceValue(rawValue));
    return normalized;
  }

  // 🟢 2. تفعيل الـ validate وتصفية أسعار الـ Sentinel
  override validate(value: PriceValue): boolean {
    const isBasicValid = super.validate(value);
    if (!isBasicValid || typeof value.amount !== 'number') return false;

    const amount = value.amount;
    if (amount < MIN_PLAUSIBLE_PRICE || amount > MAX_PLAUSIBLE_PRICE) return false;
    if (SalePriceExtractor.SENTINEL_AMOUNTS.has(amount)) return false;

    return true;
  }

  // 🔴 NEW: Helper to clean price strings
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

export class PriceRangeExtractor extends BaseExtractor<{ min: number; max: number }> {
  override readonly id: string = 'priceRange';
  override readonly signals = ['priceRange', 'minPrice', 'maxPrice', 'priceInterval'] as const;
  override readonly pathPrefix = 'priceModule';

  protected override parseEntry(entry: FoundEntry): { min: number; max: number } | null {
    const range = PriceNormalizer.normalizeRange(entry.value);
    if (range) return range;

    if (entry.value && typeof entry.value === 'object') {
      const obj = entry.value as Record<string, unknown>;
      const minRaw = obj['min'] ?? obj['minPrice'] ?? obj['low'];
      const maxRaw = obj['max'] ?? obj['maxPrice'] ?? obj['high'];
      const min = PriceNormalizer.normalize(minRaw)?.amount;
      const max = PriceNormalizer.normalize(maxRaw)?.amount;
      if (min != null && max != null) {
        return { min, max };
      }
    }

    return null;
  }

  override validate(value: { min: number; max: number }): boolean {
    const isBasicValid = super.validate(value);
    if (!isBasicValid) return false;

    const { min, max } = value;
    return (
      min >= MIN_PLAUSIBLE_PRICE &&
      min <= MAX_PLAUSIBLE_PRICE &&
      max >= MIN_PLAUSIBLE_PRICE &&
      max <= MAX_PLAUSIBLE_PRICE &&
      min <= max
    );
  }
}