import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { PriceNormalizer } from '../../normalizers/PriceNormalizer.js';
import { TextNormalizer } from '../../normalizers/TextNormalizer.js';
import { PlaceholderGuard } from '../../utils/PlaceholderGuard.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { PriceValue, ShippingMethodValue } from '../../types/product/Product.js';

// قائمة بالقيم والرموز الداخلية الخاصة بـ AliExpress التي يجب استبعادها
const BANNED_DELIVERY_KEYS = new Set([
  'decision_committed_time',
  'committed_time',
  'guaranteed_delivery',
  'fast_delivery',
  'choice_delivery',
  'express_delivery',
  'unknown'
]);

// كلمات دليليّة شائعة في عناوين أو أوصاف منتجات علي إكسبريس يجب استبعادها إذا ظهرت في حقل الشحن
const PRODUCT_TITLE_KEYWORDS = [
  'blush', 'mask', 'beauty', 'liquid', 'rechargeable', 
  'facial', 'led', 'pcs', 'set', 'skin', 'care', 'soft'
];

function isValidShippingText(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length <= 1) return false;
  if (trimmed.startsWith('#')) return false;
  if (!Number.isNaN(Number(trimmed))) return false;

  // FIX: reject internal tracking/analytics parameter fragments (e.g.
  // "gps-id=pcDetailTopMoreOtherSeller&scm=1007...") picked up from a nearby link's
  // query string instead of the actual shipping value. These previously passed every
  // other check (not numeric, under 60 chars, no product-title keywords) and leaked
  // into shippingCurrency/weight/shippingCompanies.
  if (PlaceholderGuard.isTrackingParamFragment(trimmed)) return false;

  // FIX: reject payment/installment messages (Tamara/Tabby-style "Split into N
  // payments of X with no late fees"). These aren't tied to one key name — any
  // signal loosely named around "amount"/"fee"/"delivery" can end up matching
  // this text depending on page layout, so filter on content, not just the key.
  const lowerForPayment = trimmed.toLowerCase();
  if (
    /split into \d+ payments?/i.test(lowerForPayment) ||
    /\d+\s*(installments?|أقساط|دفعات)/i.test(lowerForPayment) ||
    /no late fees?/i.test(lowerForPayment) ||
    /بدون فوائد|بدون رسوم/i.test(trimmed)
  ) {
    return false;
  }

  // 1. فلترة بالطول: نصوص التوصيل عادة قصيرة ولن تتجاوز 60 حرفاً
  // عناوين المنتجات تكون طويلة جداً وتتعدى هذا الحد
  if (trimmed.length > 60) return false;

  const lower = trimmed.toLowerCase();

  // 2. استبعاد الأكواد والـ internal keys الخاصة بـ AliExpress
  if (BANNED_DELIVERY_KEYS.has(lower) || lower.includes('decision_')) return false;

  // 3. استبعاد الكلمات الواردة في عناوين أو أوصاف المنتجات
  if (PRODUCT_TITLE_KEYWORDS.some(keyword => lower.includes(keyword))) {
    return false;
  }

  return true;
}

export class ShipFromExtractor extends BaseExtractor<string> {
  override readonly id: string = 'shipFrom';
  override readonly signals = ['shipFrom', 'sendFrom', 'origin', 'warehouse', 'dispatchFrom', 'shipFromCountry'] as const;
  
  protected override parseEntry(entry: FoundEntry): string | null {
    const text = TextNormalizer.normalize(entry.value);
    return isValidShippingText(text) ? text : null;
  }
}

export class ShipsToExtractor extends BaseExtractor<readonly string[]> {
  override readonly id: string = 'shipsTo';
  override readonly signals = ['shipTo', 'shipsTo', 'deliveryTo', 'shipToCountry'] as const;
  
  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    const v = entry.value;
    let list: unknown[] = [];
    if (typeof v === 'string') list = [v];
    else if (Array.isArray(v)) list = v;
    else if (typeof v === 'object' && v !== null) {
      const obj = v as Record<string, unknown>;
      if (Array.isArray(obj['countries'])) list = obj['countries'] as unknown[];
      else if (typeof obj['country'] === 'string') list = [obj['country']];
    }

    const filtered = list
      .map(x => (typeof x === 'string' ? x.trim() : String(x)))
      .filter(x => isValidShippingText(x));

    return filtered.length > 0 ? filtered : null;
  }
}

// FIX: isValidShippingText only rejects things that are clearly wrong shape
// (too long, numeric, product-title keywords). It does NOT confirm the text
// is actually ABOUT delivery — a short generic UI label like "Business info"
// or "Certified" sails through untouched. Delivery-time text virtually always
// contains either a digit (a date, a day-count, "3-5 days") or an explicit
// delivery/shipping keyword. Require one of those specifically for this field.
const DELIVERY_RELEVANCE_RE = /\d|day|days|delivery|ship|arrive|est\.?|تسليم|شحن|توصيل|أيام|يوم/i;

// FIX: a bare digit check alone let coupon/promo text through too — e.g.
// '<span style="color:#F00633;">SAR8.00 off on SAR70.00</span>' has digits
// but is a discount coupon message, not a delivery estimate. Reject markup
// and known coupon-phrasing outright before applying the relevance check.
const HTML_TAG_RE = /<[a-z][\s\S]*>/i;
const COUPON_MESSAGE_RE = /\boff\s+on\b|\bcoupon\b|\bdiscount\b|خصم|كوبون/i;

function isDeliveryRelevantText(val: string): boolean {
  if (HTML_TAG_RE.test(val)) return false;
  if (COUPON_MESSAGE_RE.test(val)) return false;
  return DELIVERY_RELEVANCE_RE.test(val);
}

// FIX: AliExpress's real delivery-window data lives inside
// deliveryLayoutInfo[0].bizData as TWO separate date strings —
// displayEtaMinDate / displayEtaMaxDate (e.g. "أغسطس 11" / "أغسطس 16") —
// not as a single pre-formatted "estimatedDelivery" string anywhere on the
// page. Handle both: (a) the whole bizData object arriving as one FoundEntry
// (combine the pair), and (b) either date arriving on its own as a leaf key
// (fall back to just that one date rather than returning nothing).
function combineEtaRange(min: unknown, max: unknown): string | null {
  const minText = TextNormalizer.normalize(min);
  const maxText = TextNormalizer.normalize(max);
  if (minText && maxText) return `${minText} - ${maxText}`;
  if (minText) return minText;
  if (maxText) return maxText;
  return null;
}

export class EstimatedDeliveryExtractor extends BaseExtractor<string> {
  override readonly id: string = 'estimatedDelivery';
  // FIX: removed 'displayAmountText', 'deliveryFeeText', 'displayDeliveryFee' —
  // these are payment/installment (e.g. Tamara "Split into 4 payments...")
  // display fields, NOT delivery-time fields. Their names loosely overlapped
  // with delivery-time signals and were matching the installment widget text
  // instead of the actual shipping ETA.
  // FIX: added 'bizData' (the object that actually holds displayEtaMinDate /
  // displayEtaMaxDate together), plus the two leaf keys themselves as a
  // fallback in case only one of the pair gets indexed on its own.
  override readonly signals = [
    'estimatedDelivery', 
    'deliveryTime', 
    'deliveryDate', 
    'eta', 
    'leadTime', 
    'deliveryDayText', 
    'timeCommitmentText',
    'timeCommitment',
    'bizData',
    'displayEtaMinDate',
    'displayEtaMaxDate',
  ] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    const v = entry.value;

    // إذا كانت القيمة عبارة عن Object يحتوي على حقول النص المقروء
    if (typeof v === 'object' && v !== null) {
      const obj = v as Record<string, unknown>;

      // FIX: bizData-shaped object — combine the min/max ETA date pair.
      if ('displayEtaMinDate' in obj || 'displayEtaMaxDate' in obj) {
        const combined = combineEtaRange(obj['displayEtaMinDate'], obj['displayEtaMaxDate']);
        if (combined && isValidShippingText(combined) && isDeliveryRelevantText(combined)) {
          return combined;
        }
      }

      const candidate = TextNormalizer.normalize(
        obj['deliveryDayText'] ?? obj['timeCommitmentText'] ?? obj['text']
      );
      if (candidate && isValidShippingText(candidate) && isDeliveryRelevantText(candidate)) {
        return candidate;
      }
      return null;
    }

    const text = TextNormalizer.normalize(v);
    if (!text || !isValidShippingText(text) || !isDeliveryRelevantText(text)) return null;
    return text;
  }
}

export class DeliveryRangeExtractor extends BaseExtractor<{ min: string; max: string }> {
  override readonly id: string = 'deliveryRange';
  // FIX: added 'bizData' (holds deliveryDayMin/deliveryDayMax together) and
  // the two leaf keys themselves as a fallback. The previous signal list
  // ('deliveryRange', 'deliveryTimeRange', 'etaRange') doesn't match any key
  // AliExpress actually emits — deliveryDayMin/deliveryDayMax is the real
  // numeric range (e.g. 9-14 days).
  override readonly signals = [
    'deliveryRange',
    'deliveryTimeRange',
    'etaRange',
    'bizData',
    'deliveryDayMin',
    'deliveryDayMax',
  ] as const;
  
  protected override parseEntry(entry: FoundEntry): { min: string; max: string } | null {
    const v = entry.value;
    if (typeof v === 'string' && isValidShippingText(v)) {
      const parts = v.split('-').map(s => s.trim());
      if (parts.length === 2 && parts[0] && parts[1]) return { min: parts[0], max: parts[1] };
      return { min: v, max: v };
    }
    if (typeof v === 'number') {
      // A lone leaf (deliveryDayMin or deliveryDayMax matched on its own)
      // without its pair — not enough to build a range by itself.
      return null;
    }
    if (typeof v === 'object' && v !== null) {
      const obj = v as Record<string, unknown>;

      // FIX: bizData-shaped object — deliveryDayMin/deliveryDayMax numeric pair.
      if ('deliveryDayMin' in obj && 'deliveryDayMax' in obj) {
        const min = TextNormalizer.normalize(obj['deliveryDayMin']);
        const max = TextNormalizer.normalize(obj['deliveryDayMax']);
        if (min && max) return { min, max };
      }

      const min = TextNormalizer.normalize(obj['min'] ?? obj['from'] ?? obj['start']);
      const max = TextNormalizer.normalize(obj['max'] ?? obj['to'] ?? obj['end']);
      if (
  min !== null &&
  max !== null &&
  isValidShippingText(min) &&
  isValidShippingText(max)
) {
  return { min, max };
}
    }
    return null;
  }
}

export class ShippingCompaniesExtractor extends BaseExtractor<readonly string[]> {
  override readonly id: string = 'shippingCompanies';
  override readonly signals = ['shippingCompanies', 'logisticsCompany', 'carrier', 'deliveryCompany'] as const;
  
  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    const v = entry.value;
    let list: unknown[] = [];
    if (typeof v === 'string') list = [v];
    else if (Array.isArray(v)) list = v;
    else if (typeof v === 'object' && v !== null) {
      const obj = v as Record<string, unknown>;
      if (Array.isArray(obj['company'])) list = obj['company'] as unknown[];
      else if (typeof obj['name'] === 'string') list = [obj['name']];
    }

    const filtered = list
      .map(x => (typeof x === 'string' ? x.trim() : String(x)))
      // FIX: require at least 3 chars — 1-2 char fragments like "in" (a broken
      // substring picked up from elsewhere) aren't real carrier names.
      .filter(x => isValidShippingText(x) && x.length >= 3 && x.toLowerCase() !== 'unknown');

    return filtered.length > 0 ? filtered : null;
  }
}

export class ShippingCostExtractor extends BaseExtractor<PriceValue> {
  override readonly id: string = 'shippingCost';

  // FIX: شيلنا 'freight' لمنع التطابق مع freightCommitDay و freightCurrency
  // وأضفنا المفاتيح المحددة جداً الخاصة بـ AliExpress
  override readonly signals = [
    'shippingFee',
    'shippingCost',
    'deliveryFee',
    'logisticsFee',
    'freightAmount',
    'freightFee',
    'displayAmount',
  ] as const;

  // FIX: قائمة حظر صريحة لأي مفتاح بيعبر عن مدة زمنية أو التزام أو تعويض
  private static readonly BANNED_KEY_PATTERN = /commit|day|time|duration|guarantee|compensation/i;

  // FIX: shippingCost was resolving to exactly 19.00 across dozens of totally
  // unrelated products, including ones the page itself shows as free
  // shipping. That earlier fix assumed 19 was always a false-positive
  // "free shipping over SAR 19" marketing threshold. Verified against real
  // deliveryLayoutInfo[0].bizData payloads: displayAmount:19 there IS the
  // actual charged shipping fee for AliExpress Standard Shipping — a very
  // common flat rate, not a sentinel. 'displayAmount' now trusted like the
  // other strong keys; the sentinel set is kept (empty-effect today) only
  // in case a genuine false-positive source turns up again on a different key.
  private static readonly SUSPICIOUS_SENTINEL_AMOUNTS = new Set<number>([]);
  private static readonly STRONG_EXACT_KEYS = new Set(['shippingFee', 'shippingCost', 'deliveryFee', 'displayAmount']);

  // FIX: free-shipping was only recognized from an exact string match
  // ('free' / 'free shipping' / 'مجاني'). AliExpress also expresses this as a
  // boolean flag (isFreeShipping / freeShipping: true) or an object like
  // { freeShipping: true } — none of which matched, so the extractor kept
  // searching and landed on the sentinel above instead.
  private static isFreeShippingIndicator(value: unknown): boolean {
    if (typeof value === 'boolean') return value === true;
    if (typeof value === 'string') {
      const v = value.trim().toLowerCase();
      return v === 'free' || v === 'free shipping' || v === 'مجاني' || v === 'شحن مجاني' || v === 'true';
    }
    if (typeof value === 'object' && value !== null) {
      const obj = value as Record<string, unknown>;
      if (obj['freeShipping'] === true || obj['isFree'] === true || obj['isFreeShipping'] === true) return true;
    }
    return false;
  }

  protected override parseEntry(entry: FoundEntry): PriceValue | null {
    // 1. استبعاد المفاتيح المحظورة (مثل freightCommitDay التي قيمتها 75)
    if (ShippingCostExtractor.BANNED_KEY_PATTERN.test(entry.key)) {
      return null;
    }

    if (PlaceholderGuard.isJunkValue(entry.value)) return null;

    // 2. التعامل مع حالات الشحن المجاني (نص أو boolean أو object)
    if (ShippingCostExtractor.isFreeShippingIndicator(entry.value)) {
      return { amount: 0, raw: '0', formatted: '0.00' };
    }

    if (typeof entry.value === 'string') {
      const valLower = entry.value.trim().toLowerCase();

      // FIX: "charge" is AliExpress's own boolean-ish flag meaning
      // "shipping is not free" (as opposed to a free-shipping string) — it is
      // NOT the fee amount itself. Previously this returned null outright,
      // which killed the field entirely when 'shippingFee' was the only
      // signal that matched (e.g. displayAmount wasn't in the signal list
      // yet). Now that 'displayAmount' is also a signal, returning null here
      // is safe: it just means this particular entry isn't usable, and the
      // engine will fall through to try the next matched signal instead.
      if (valLower === 'charge') {
        return null;
      }
    }

    // 3. تحويل السعر الرقمي العادي
    const normalized = PriceNormalizer.normalize(entry.value);
    if (!normalized) return null;

    if (
      ShippingCostExtractor.SUSPICIOUS_SENTINEL_AMOUNTS.has(normalized.amount) &&
      !ShippingCostExtractor.STRONG_EXACT_KEYS.has(entry.key)
    ) {
      return null;
    }

    return normalized;
  }
}

export class ShippingCurrencyExtractor extends BaseExtractor<string> {
  override readonly id: string = 'shippingCurrency';
  override readonly signals = ['freightCurrency', 'shippingCurrency'] as const;
  
  protected override parseEntry(entry: FoundEntry): string | null {
    const text = TextNormalizer.normalize(entry.value);
    if (text && text.toLowerCase() !== 'shipping' && isValidShippingText(text)) {
      return text;
    }
    return null;
  }
}

export class ShippingMethodsExtractor extends BaseExtractor<readonly ShippingMethodValue[]> {
  override readonly id: string = 'shippingMethods';
  override readonly signals = ['shippingMethods', 'freightList', 'logisticsList', 'deliveryMethods', 'shippingOptions'] as const;
  
  protected override parseEntry(entry: FoundEntry): readonly ShippingMethodValue[] | null {
    const v = entry.value;
    let arr: unknown[] = [];
    if (Array.isArray(v)) arr = v as unknown[];
    else if (typeof v === 'object' && v !== null) {
      const obj = v as Record<string, unknown>;
      if (Array.isArray(obj['list'])) arr = obj['list'] as unknown[];
      else if (Array.isArray(obj['methods'])) arr = obj['methods'] as unknown[];
      else if (Array.isArray(obj['options'])) arr = obj['options'] as unknown[];
      else arr = [v];
    }

    const methods: ShippingMethodValue[] = arr.map(item => {
      if (typeof item === 'object' && item !== null) {
        const o = item as Record<string, unknown>;
        const companyRaw = TextNormalizer.normalize(o['company'] ?? o['carrier'] ?? o['logisticsCompany'] ?? o['name'] ?? o['serviceName']);
        if (!isValidShippingText(companyRaw) || companyRaw?.toLowerCase() === 'unknown') return null;

        const cost = PriceNormalizer.normalize(o['cost'] ?? o['freight'] ?? o['fee'] ?? o['price'])?.amount ?? 0;
        const currencyRaw = o['currency'] ?? o['freightCurrency'] ?? 'SAR';
        const currency = typeof currencyRaw === 'string' ? currencyRaw : 'SAR';
        
        // استخراج النص الحقيقي لوقت التوصيل مع تطبيق الفلترة
        const estimatedRaw = TextNormalizer.normalize(
  o['displayAmountText'] ??
    o['deliveryDayText'] ??
    o['timeCommitmentText'] ??
    o['estimatedDelivery'] ??
    o['deliveryTime'] ??
    o['eta'],
);

const estimated = isValidShippingText(estimatedRaw)
  ? estimatedRaw
  : undefined;

if (!companyRaw) {
  return null;
}

return {
  company: companyRaw,
  cost,
  currency,
  ...(estimated ? { estimatedDelivery: estimated } : {}),
};
      }
      return null;
    }).filter(Boolean) as ShippingMethodValue[];

    return methods.length > 0 ? methods : null;
  }
}