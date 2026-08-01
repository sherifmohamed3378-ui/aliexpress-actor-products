import { SIGNAL_DICTIONARY } from '../../constants/SignalKeys.js';
import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';

/**
 * 1. استخراج متوسط التقييم (Average Rating - e.g. 4.8)
 */
export class AverageRatingExtractor extends BaseExtractor<number> {
  override readonly id: string = 'averageRating';
  override readonly signals = SIGNAL_DICTIONARY['averageRating'] ?? [
    'rating',
    'averageStar',
    'feedbackRating',
    'score',
    'eStarRating'
  ];

  protected override parseEntry(entry: FoundEntry): number | null {
    const val = entry.value;
    if (val === null || val === undefined) return null;

    const parsed = typeof val === 'number' ? val : parseFloat(String(val));
    if (isNaN(parsed) || parsed < 0 || parsed > 5) return null;

    return Math.round(parsed * 100) / 100;
  }
}

/**
 * 2. استخراج عدد المراجعات (Review Count - e.g. 854)
 */
export class ReviewCountExtractor extends BaseExtractor<number> {
  override readonly id: string = 'reviewCount';
  override readonly signals = SIGNAL_DICTIONARY['reviewCount'] ?? [
    'totalValidNum',
    'reviewCount',
    'totalEvaluation',
    'feedbackCount'
  ];

  protected override parseEntry(entry: FoundEntry): number | null {
    const val = entry.value;
    if (val === null || val === undefined) return null;

    const parsed = typeof val === 'number' ? val : parseInt(String(val).replace(/,/g, ''), 10);
    if (isNaN(parsed) || parsed < 0) return null;

    return parsed;
  }
}

/**
 * 3. استخراج عدد المبيعات (Orders / Sales - e.g. 5000)
 */
export class OrdersExtractor extends BaseExtractor<number> {
  override readonly id: string = 'orders';
  override readonly signals = SIGNAL_DICTIONARY['orders'] ?? [
    'tradeCount',
    'orders',
    'sales',
    'otherText',
    'formatTradeCount'
  ];

  protected override parseEntry(entry: FoundEntry): number | null {
    const val = entry.value;
    if (val === null || val === undefined) return null;

    // معالجة النصوص مثل "5,000+ sold" أو "3k+ sold"
    if (typeof val === 'string') {
      const cleaned = val.toLowerCase().replace(/,/g, '');
      
      if (cleaned.includes('k')) {
        const matchK = cleaned.match(/([\d.]+)\s*k/);
        if (matchK && matchK[1]) {
          const kVal = parseFloat(matchK[1]);
          if (!isNaN(kVal)) return Math.round(kVal * 1000);
        }
      }

      const match = cleaned.match(/(\d+)/);
      if (match && match[1]) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > 0 && num < 10000000) {
          return num;
        }
      }
    }

    if (typeof val === 'number') {
      return val > 0 && val < 10000000 ? val : null;
    }

    return null;
  }
}

/**
 * 4. استخراج نسبة التقييم الإيجابي للمتجر (Positive Feedback - e.g. 98.5)
 */
export class PositiveFeedbackExtractor extends BaseExtractor<number> {
  override readonly id: string = 'positiveFeedback';
  override readonly signals = SIGNAL_DICTIONARY['positiveFeedback'] ?? [
    'positiveRate',
    'positiveFeedbackRate',
    'sellerPositiveRate'
  ];

  protected override parseEntry(entry: FoundEntry): number | null {
    const val = entry.value;
    if (val === null || val === undefined) return null;

    const strVal = String(val).replace('%', '').trim();
    const parsed = parseFloat(strVal);

    if (isNaN(parsed) || parsed < 0) return null;

    return parsed;
  }
}