import { SIGNAL_DICTIONARY } from '../../constants/SignalKeys.js';
import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { RatingNormalizer } from '../../normalizers/RatingNormalizer.js';
import { isArray, isObject } from '../../utils/TypeGuards.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { RatingBreakdownValue } from '../../types/product/Product.js';

// ==========================================
// 1. ORDERS & SALES EXTRACTORS
// ==========================================

export class OrdersExtractor extends BaseExtractor<number> {
  override readonly id: string = 'orders';
  override readonly signals = SIGNAL_DICTIONARY['orders'] ?? [
    'tradeCount',
    'orders',
    'sales',
    'otherText',
    'formatTradeCount',
    'soldCount'
  ];

  protected override parseEntry(entry: FoundEntry): number | null {
    const v = entry.value;

    // 1. التعامل مع الأرقام الصريحة المباشرة
    if (typeof v === 'number' && v >= 0) {
      return v < 10000000 ? Math.floor(v) : null;
    }

    // 2. التعامل مع النصوص المعقدة (مثل "5,000+ sold" أو "2.5k orders")
    if (typeof v === 'string') {
      // FIX: AliExpress sometimes embeds Arabic diacritics (tashkeel) inside
      // this text — e.g. the real string is "1 مُباع" (م + ARABIC DAMMA
      // U+064F + باع), not the plain "مباع" it visually resembles. A literal
      // substring match against undiacritized "مباع" can never succeed
      // against text containing an invisible diacritic between the letters,
      // even though they look identical on screen. Strip Arabic diacritics
      // (U+064B–U+0652, U+0670) before running any keyword checks.
      const stripArabicDiacritics = (s: string) => s.replace(/[\u064B-\u0652\u0670]/g, '');
      const lower = stripArabicDiacritics(v.toLowerCase().trim());

      // فلترة أمنية استبعادية: استبعاد نصوص الخصومات/الأقساط/العملات
      const isInvalidPattern = /sar|usd|eur|month|installment|أقساط|شهر|ريال/i.test(lower);
      if (isInvalidPattern) return null;

      // يجب أن يحتوي النص على دلالات المبيعات أو نمط واضح للأعداد
      // FIX: AliExpress's actual on-page label is "مباع" (e.g. "37 مباع"),
      // not "مبيعات" — the two share a root but are different words, so the
      // old pattern never matched the real text and this always fell
      // through to null. Added "مباع" and "بيع" as a fallback for related
      // phrasings (e.g. "تم بيع 37").
      const isSalesRelated = /sold|order|sale|trade|مبيعات|طلب|مباع|بيع/i.test(lower);
      
      if (isSalesRelated) {
        // معالجة اللاحقة K (مثال: 2.5k أو 10K)
        const matchK = lower.match(/([\d.,]+)\s*k/);
        if (matchK && matchK[1]) {
          const numK = parseFloat(matchK[1].replace(/,/g, ''));
          if (!isNaN(numK)) {
            const finalK = Math.floor(numK * 1000);
            return finalK < 10000000 ? finalK : null;
          }
        }

        // استخراج الرقم العادي المرفق بنص مبيعات
        const matchNum = lower.match(/([\d,]+)/);
        if (matchNum && matchNum[1]) {
          const num = parseInt(matchNum[1].replace(/,/g, ''), 10);
          if (!isNaN(num) && num >= 0 && num < 10000000) {
            return num;
          }
        }
      }
    }

    // 3. معالجة الكائنات الفرعية (Nested Objects / PC_RATING)
    if (isObject(v)) {
      const obj = v as Record<string, unknown>;
      const keys = ['tradeCount', 'count', 'orders', 'saleCount', 'totalSold', 'otherText'];
      for (const k of keys) {
        if (obj[k] != null) {
          const res = this.parseEntry({ ...entry, value: obj[k] } as FoundEntry);
          if (res != null) return res;
        }
      }
    }

    return null;
  }
}

export class SalesExtractor extends OrdersExtractor {
  override readonly id: string = 'sales';
  // FIX: was missing 'otherText' — the actual key that holds the real value
  // (PC_RATING.otherText, e.g. "33 مُباع") that OrdersExtractor already
  // reads successfully. SalesExtractor overrides `signals` entirely rather
  // than extending OrdersExtractor's list, so without 'otherText' here it
  // was searching for keys that don't exist anywhere in the discovered
  // data, always returning null even though the value was already being
  // found (as `orders`) a few lines above.
  override readonly signals = ['sales', 'saleCount', 'soldCount', 'totalSold', 'tradeCount', 'otherText'] as const;
}

// ==========================================
// 2. WISHLIST & FAVORITES EXTRACTORS
// ==========================================

export class WishlistExtractor extends BaseExtractor<number> {
  override readonly id: string = 'wishlistCount';
  override readonly signals = SIGNAL_DICTIONARY['wishlist'] ?? ['wishCount', 'wishlistCount', 'favoriteCount', 'collectCount'];

  protected override parseEntry(entry: FoundEntry): number | null {
    const v = entry.value;

    if (typeof v === 'number' && v >= 0) {
      return Math.floor(v);
    }

    if (typeof v === 'string') {
      const cleaned = v.replace(/[^\d]/g, '');
      if (cleaned.length > 0 && cleaned.length <= 8) {
        const num = parseInt(cleaned, 10);
        return !isNaN(num) ? num : null;
      }
    }

    if (isObject(v)) {
      const obj = v as Record<string, unknown>;
      const keys = ['wishCount', 'wishlistCount', 'favoriteCount', 'collectCount', 'count'];
      for (const k of keys) {
        if (obj[k] != null) {
          const res = this.parseEntry({ ...entry, value: obj[k] } as FoundEntry);
          if (res != null) return res;
        }
      }
    }

    return null;
  }
}

export class FavoriteCountExtractor extends WishlistExtractor {
  override readonly id: string = 'favoriteCount';
}

// ==========================================
// 3. RATING & REVIEWS EXTRACTORS
// ==========================================

export class ReviewCountExtractor extends BaseExtractor<number> {
  override readonly id: string = 'reviewCount';
  override readonly signals = ['totalValidNum', 'reviewCount', 'feedbackCount', 'totalEvaluation', 'totalReviews', 'evaluatedCount'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const v = entry.value;

    // معالجة كائن PC_RATING المباشر
    if (isObject(v) && 'totalValidNum' in v) {
      return RatingNormalizer.normalizeCount(v['totalValidNum']);
    }

    return RatingNormalizer.normalizeCount(v);
  }
}

export class AverageRatingExtractor extends BaseExtractor<number> {
  override readonly id: string = 'averageRating';
  override readonly signals = ['PC_RATING', 'averageStar', 'avgRating', 'averageRating', 'rating', 'starRating', 'score', 'productRating'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const v = entry.value;

    // 1. معالجة كائن PC_RATING إذا جاء كاملاً
    if (isObject(v) && 'rating' in v) {
      const parsed = parseFloat(String(v['rating']));
      if (!isNaN(parsed) && parsed >= 1 && parsed <= 5) {
        return parsed;
      }
    }

    // 2. التحقق المباشر والتأكد من نطاق التقييم [1 - 5]
    if (typeof v === 'number' || typeof v === 'string') {
      const parsed = parseFloat(String(v));
      if (!isNaN(parsed) && parsed >= 1 && parsed <= 5) {
        return parsed;
      }
    }

    return RatingNormalizer.normalizeRating(v);
  }
}

export class RatingBreakdownExtractor extends BaseExtractor<readonly RatingBreakdownValue[]> {
  override readonly id: string = 'ratingBreakdown';
  override readonly signals = ['ratingBreakdown', 'starBreakdown', 'ratingDistribution', 'scoreBreakdown', 'ratingSummary', 'starCountList'] as const;

  protected override parseEntry(entry: FoundEntry): readonly RatingBreakdownValue[] | null {
    const v = entry.value;
    let arr: unknown[] = [];

    if (isArray(v)) {
      arr = v;
    } else if (isObject(v)) {
      const o = v as Record<string, unknown>;
      if (isArray(o['breakdown'])) arr = o['breakdown'];
      else if (isArray(o['distribution'])) arr = o['distribution'];
      else if (isArray(o['list'])) arr = o['list'];
      else if (isArray(o['starCountList'])) arr = o['starCountList'];
      else return null;
    } else {
      return null;
    }

    const result: RatingBreakdownValue[] = arr
      .map(item => {
        if (isObject(item)) {
          const o = item as Record<string, unknown>;
          
          // تحويل القيمة لنوع رقمي (يدعم كلاً من string و number)
          const rawStar = o['star'] ?? o['stars'] ?? o['rating'] ?? o['starNum'];
          const stars = typeof rawStar === 'number' ? rawStar : parseInt(String(rawStar), 10) || 0;

          const rawCount = o['count'] ?? o['num'] ?? o['total'] ?? o['totalNum'];
          const count = typeof rawCount === 'number' ? rawCount : parseInt(String(rawCount), 10) || 0;

          const rawPerc = o['percentage'] ?? o['percent'] ?? o['rate'];
          const percentage = typeof rawPerc === 'number' ? rawPerc : parseFloat(String(rawPerc)) || 0;

          if (stars > 0) {
            return { stars, count, percentage };
          }
        }
        return null;
      })
      .filter((item): item is RatingBreakdownValue => item !== null);

    return result.length > 0 ? result : null;
  }
}

export class ReviewTagsExtractor extends BaseExtractor<readonly string[]> {
  override readonly id: string = 'reviewTags';
  override readonly signals = [
    'reviewTags', 
    'evaluationTags', 
    'commentTags', 
    'feedbackTags', 
    'impressionTags',
    'reviewImpressionList',
    'tagList'
  ] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    const v = entry.value;
    let list: unknown[] = [];

    if (isArray(v)) {
      list = v;
    } else if (isObject(v)) {
      const o = v as Record<string, unknown>;
      if (isArray(o['list'])) list = o['list'];
      else if (isArray(o['tags'])) list = o['tags'];
      else if (isArray(o['impressions'])) list = o['impressions'];
      else if (isArray(o['tagList'])) list = o['tagList'];
    } else {
      return null;
    }

    const cleaned = list
      .map(item => {
        if (typeof item === 'string') return item.trim();
        if (isObject(item)) {
          const o = item as Record<string, unknown>;
          const text = o['feelingText'] ?? o['tagName'] ?? o['name'] ?? o['tag'] ?? o['label'] ?? o['tagDesc'];
          if (typeof text === 'string') return text.trim();
        }
        return null;
      })
      .filter((text): text is string => {
        if (!text) return false;
        // استبعاد الأرقام الخالصة (مثل معرفات Tags IDs)
        if (/^\d+$/.test(text)) return false;
        return text.length > 1 && text.length < 50;
      });

    return cleaned.length > 0 ? cleaned : null;
  }
}