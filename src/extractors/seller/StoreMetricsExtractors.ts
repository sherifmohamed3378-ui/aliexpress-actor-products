import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';

// 8. Store Followers Count
export class StoreFollowersExtractor extends BaseExtractor<number> {
  override readonly id = 'storeFollowers';
  override readonly signals = ['followersNum', 'storeFollowers', 'followingCount', 'fansCount'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const num = Number(entry.value);
    return !isNaN(num) && num >= 0 ? num : null;
  }
}

// 9. Store Age / Open Date
export class StoreAgeExtractor extends BaseExtractor<{ openedYears?: number; openDate?: string }> {
  override readonly id = 'storeAge';
  // FIX: the real AliExpress field is `sellerInfo.openedYear` (a plain
  // integer, e.g. 0 for a store under a year old) — not 'openYears'. That
  // one-letter-order typo meant this signal never matched anything. Also
  // added 'sellerInfo' itself as a signal: since openedYear and openTime are
  // sibling keys inside that object, matching the whole object in one shot
  // lets parseEntry combine both into a single result instead of only ever
  // getting whichever leaf key happens to be tried first.
  override readonly signals = ['openTime', 'storeOpenTime', 'openYears', 'openedYear', 'establishedYear', 'sellerInfo'] as const;

  protected override parseEntry(entry: FoundEntry): { openedYears?: number; openDate?: string } | null {
    const v = entry.value;
    if (typeof v === 'number') return { openedYears: v };
    if (typeof v === 'string') return { openDate: v };
    // FIX: handle the whole sellerInfo object — combine openedYear (number)
    // and openTime (date string) into one result instead of only capturing
    // whichever leaf key the traversal happened to hit first.
    if (typeof v === 'object' && v !== null) {
      const obj = v as Record<string, unknown>;
      const result: { openedYears?: number; openDate?: string } = {};
      if (typeof obj['openedYear'] === 'number') result.openedYears = obj['openedYear'];
      if (typeof obj['openTime'] === 'string') result.openDate = obj['openTime'];
      return (result.openedYears !== undefined || result.openDate !== undefined) ? result : null;
    }
    return null;
  }
}

// 10. Store Positive Rating Percentage
export class StorePositiveRateExtractor extends BaseExtractor<number> {
  override readonly id = 'storePositiveRate';
  override readonly signals = ['positiveRate', 'positiveRatingPercentage', 'storeRating'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const rate = parseFloat(String(entry.value).replace('%', ''));
    return !isNaN(rate) && rate <= 100 ? rate : null;
  }

  override validate(value: number): boolean {
    return super.validate(value) && value >= 0 && value <= 100;
  }
}

// 11. Store ID / Seller ID
export class SellerIdExtractor extends BaseExtractor<string> {
  override readonly id = 'sellerId';
  override readonly signals = ['sellerAdminSeq', 'storeId', 'sellerId', 'merchantId'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    return entry.value ? String(entry.value) : null;
  }
}

// 12. Seller/Store Country Location
export class StoreLocationExtractor extends BaseExtractor<string> {
  override readonly id = 'storeLocation';
  override readonly signals = ['storeCountry', 'sellerCountry', 'shipFromCountry'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    return typeof entry.value === 'string' ? entry.value : null;
  }
}

// 13. Store Top Rated Badge
export class TopRatedSellerExtractor extends BaseExtractor<boolean> {
  override readonly id = 'isTopRatedSeller';
  override readonly signals = ['topRatedSeller', 'isTopBrand', 'goldStore'] as const;

  protected override parseEntry(entry: FoundEntry): boolean | null {
    return typeof entry.value === 'boolean' ? entry.value : entry.value === 'true';
  }
}