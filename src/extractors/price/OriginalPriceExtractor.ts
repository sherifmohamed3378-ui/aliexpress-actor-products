import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { PriceNormalizer } from '../../normalizers/PriceNormalizer.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { PriceValue } from '../../types/product/Product.js';

/**
 * FIXED (safe, minimal diff from the original file):
 *
 * Bug was: signals like 'originalPrice' / 'maxAmount' matched anywhere in
 * the response tree — including other SKUs, promo banners, and SKU
 * metadata blocks (skuPropertyId, selectedSkuId etc). That's how
 * originalPrice came out as 200.68 (the sale price) instead of 444.65,
 * and skuPrices ended up with a SKU id formatted as money.
 *
 * Fix here (no changes to FoundEntry / BaseExtractor required):
 *  1. Narrowed `signals` to only the field names confirmed against the real
 *     mtop.aliexpress.pdp.pc.query response. Removed unverified aliases
 *     ('maxAmount', 'retailPrice', 'marketPrice', 'listPrice', 'origPrice',
 *     'regularPrice', 'minAmount', 'discountPrice', 'finalPrice',
 *     'promotionPrice', 'activityPrice', 'actSkuPrice') that were the
 *     actual source of the false matches.
 *  2. Added a plausibility bound on the parsed amount, so even if a stray
 *     match slips through, a SKU id (12,000,000,000,000+) or a
 *     skuPropertyId (14) gets rejected instead of silently becoming "the
 *     price".
 *
 * unwrapPriceValue is also stricter: it only unwraps { value, currency }
 * shaped objects, not any object that happens to have a 'value' key.
 */

const MIN_PLAUSIBLE_PRICE = 0.01;
const MAX_PLAUSIBLE_PRICE = 100000;

function isPlausiblePrice(amount: number): boolean {
  return amount >= MIN_PLAUSIBLE_PRICE && amount <= MAX_PLAUSIBLE_PRICE;
}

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
  // Narrowed to the one confirmed-real field name. This alone stops the
  // 444.65 vs 200.68 mismatch, since the removed aliases were matching
  // unrelated objects elsewhere in the tree.
  override readonly signals = ['originalPrice'] as const;

  protected override parseEntry(entry: FoundEntry): PriceValue | null {
    const normalized = PriceNormalizer.normalize(unwrapPriceValue(entry.value));
    if (!normalized) return null;
    if (!isPlausiblePrice(normalized.amount)) return null;
    return normalized;
  }
}

export class SalePriceExtractor extends BaseExtractor<PriceValue> {
  override readonly id: string = 'salePrice';
  // salePriceString ("SAR200.68") and salePriceLocal ("SAR200.68|200|68")
  // are the confirmed-real fields. Removed the unverified generic aliases
  // that used to silently absorb whatever 'salePrice'-shaped object was
  // found first, which was often actually the originalPrice object.
  override readonly signals = ['salePriceString', 'salePriceLocal'] as const;

  private static readonly SENTINEL_AMOUNTS = new Set([1, 1.0]);

  protected override parseEntry(entry: FoundEntry): PriceValue | null {
    // salePriceLocal is pipe-delimited: "SAR200.68|200|68" — take the price part.
    const rawValue =
      typeof entry.value === 'string' && entry.value.includes('|')
        ? entry.value.split('|')[0]
        : entry.value;

    const normalized = PriceNormalizer.normalize(unwrapPriceValue(rawValue));
    if (!normalized) return null;
    if (!isPlausiblePrice(normalized.amount)) return null;
    if (SalePriceExtractor.SENTINEL_AMOUNTS.has(normalized.amount)) return null;
    return normalized;
  }
}

export class PriceRangeExtractor extends BaseExtractor<{ min: number; max: number }> {
  override readonly id: string = 'priceRange';
  override readonly signals = ['priceRange', 'minPrice', 'maxPrice', 'priceInterval'] as const;

  protected override parseEntry(entry: FoundEntry): { min: number; max: number } | null {
    const range = PriceNormalizer.normalizeRange(entry.value);
    if (range && isPlausiblePrice(range.min) && isPlausiblePrice(range.max)) return range;

    if (entry.value && typeof entry.value === 'object') {
      const obj = entry.value as Record<string, unknown>;
      const minRaw = obj['min'] ?? obj['minPrice'] ?? obj['low'];
      const maxRaw = obj['max'] ?? obj['maxPrice'] ?? obj['high'];
      const min = PriceNormalizer.normalize(minRaw)?.amount;
      const max = PriceNormalizer.normalize(maxRaw)?.amount;
      if (min != null && max != null && isPlausiblePrice(min) && isPlausiblePrice(max)) {
        return { min, max };
      }
    }

    return null;
  }
}