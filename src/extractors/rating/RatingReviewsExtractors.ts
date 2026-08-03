import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import { isArray } from '../../utils/TypeGuards.js';

// 14. Review Photos / Buyer Photos
export class ReviewPhotosExtractor extends BaseExtractor<readonly string[]> {
  override readonly id = 'reviewPhotos';
  override readonly signals = ['reviewImages', 'buyerPhotos', 'evaluationImages'] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    if (isArray(entry.value)) {
      const photos = entry.value.map(img => String(img)).filter(url => url.startsWith('http'));
      return photos.length > 0 ? photos : null;
    }
    return null;
  }
}

// 15. Average Rating Score (e.g., 4.8 / 5.0)
export class AverageStarRatingExtractor extends BaseExtractor<number> {
  override readonly id = 'averageRating';
  override readonly signals = ['easedRatingScore', 'averageStar', 'starRating'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const rating = parseFloat(String(entry.value));
    return !isNaN(rating) ? rating : null;
  }

  override validate(value: number): boolean {
    return super.validate(value) && value >= 1.0 && value <= 5.0;
  }
}

// 16. Total Reviews Count
export class TotalReviewsCountExtractor extends BaseExtractor<number> {
  override readonly id = 'totalReviews';
  override readonly signals = ['totalValidNum', 'reviewCount', 'feedbackCount'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const count = Number(entry.value);
    return !isNaN(count) && count >= 0 ? count : null;
  }
}