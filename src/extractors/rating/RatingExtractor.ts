/**
 * RatingExtractor.ts
 * Extracts rating, reviews, breakdown, and review tags.
 *
 * @module extractors/rating
 */

import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { RatingNormalizer } from '../../normalizers/RatingNormalizer.js';
import { isArray, isObject } from '../../utils/TypeGuards.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { RatingBreakdownValue } from '../../types/product/Product.js';

export class ReviewCountExtractor extends BaseExtractor<number> {
  override readonly id: string = 'reviewCount';
  override readonly signals = [
    'totalValidNum',    // AliExpress PC_RATING signal
    'reviewCount',
    'feedbackCount',
    'totalEvaluation',
    'totalReviews',
    'evaluatedCount'
  ] as const;

  // FIX: a bare count of exactly 1 was appearing identically across
  // completely unrelated products — a placeholder/flag-field symptom, not a
  // real review count. Only trust a bare 1 from an unambiguous, exact key.
  private static readonly STRONG_EXACT_KEYS = new Set(['totalValidNum', 'reviewCount', 'totalReviews']);

  protected override parseEntry(entry: FoundEntry): number | null {
    const val = entry.value;

    // استخراج مباشر إذا تم تمرير كائن PC_RATING بالكامل
    if (isObject(val) && 'totalValidNum' in val) {
      const count = RatingNormalizer.normalizeCount(val['totalValidNum']);
      if (count === 1 && !ReviewCountExtractor.STRONG_EXACT_KEYS.has(entry.key)) return null;
      return count;
    }

    const count = RatingNormalizer.normalizeCount(val);
    if (count === 1 && !ReviewCountExtractor.STRONG_EXACT_KEYS.has(entry.key)) return null;
    return count;
  }
}

export class AverageRatingExtractor extends BaseExtractor<number> {
  override readonly id: string = 'averageRating';
  override readonly signals = [
    'PC_RATING',         // إضافة الحاوية كـ signal مباشر بوزن مرتفع
    'averageStar',
    'avgRating',
    'averageRating',
    'rating',
    'starRating',
    'score',
    'productRating'
  ] as const;

  // FIX: a bare integer 1 was appearing identically across unrelated
  // products (alongside the same "1" leaking into reviewCount and even
  // unrelated fields like videoDuration in the same runs) — a shared
  // placeholder/flag field, not an actual 1-star rating. Real ratings from
  // AliExpress (PC_RATING) are near-always a decimal like 4.8/4.9. Only
  // trust a bare integer 1 from an unambiguous, exact rating key.
  private static readonly STRONG_EXACT_KEYS = new Set(['PC_RATING', 'averageRating', 'rating', 'averageStar']);

  protected override parseEntry(entry: FoundEntry): number | null {
    const val = entry.value;

    // معالجة كائن PC_RATING المباشر من AliExpress
    if (isObject(val) && 'rating' in val) {
      const parsed = parseFloat(String(val['rating']));
      if (!isNaN(parsed) && parsed >= 1 && parsed <= 5) {
        if (parsed === 1 && !AverageRatingExtractor.STRONG_EXACT_KEYS.has(entry.key)) return null;
        return parsed;
      }
    }

    // إذا كانت القيمة نصاً يحتوي على رقم تقييم (مثال: "4.8")
    if (typeof val === 'string' || typeof val === 'number') {
      const parsed = parseFloat(String(val));
      if (!isNaN(parsed) && parsed >= 1 && parsed <= 5) {
        if (parsed === 1 && !AverageRatingExtractor.STRONG_EXACT_KEYS.has(entry.key)) return null;
        return parsed;
      }
    }

    return RatingNormalizer.normalizeRating(val);
  }
}

export class RatingBreakdownExtractor extends BaseExtractor<readonly RatingBreakdownValue[]> {
  override readonly id: string = 'ratingBreakdown';
  override readonly signals = [
    'ratingBreakdown',
    'starBreakdown',
    'ratingDistribution',
    'scoreBreakdown',
    'ratingSummary',
    'starCountList'
  ] as const;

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
        if (/^\d+$/.test(text)) return false;
        return text.length > 1 && text.length < 50;
      });

    return cleaned.length > 0 ? cleaned : null;
  }
}