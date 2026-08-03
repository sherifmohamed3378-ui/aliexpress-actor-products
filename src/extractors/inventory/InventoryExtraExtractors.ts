import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import { isArray } from '../../utils/TypeGuards.js';

// 17. Total Products Sold (Volume)
export class ProductsSoldExtractor extends BaseExtractor<number> {
  override readonly id = 'productsSold';
  override readonly signals = ['tradeCount', 'salesCount', 'totalOrders', 'volume'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const num = Number(String(entry.value).replace(/[^0-9]/g, ''));
    return !isNaN(num) ? num : null;
  }
}

// 18. Stock Left / Low Stock Alert
export class StockAvailabilityExtractor extends BaseExtractor<number> {
  override readonly id = 'stockAvailability';
  override readonly signals = ['totalStock', 'availQuantity', 'leftStock'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    const stock = Number(entry.value);
    return !isNaN(stock) && stock >= 0 ? stock : null;
  }
}

// 19. Product Search Tags / Keywords
export class ProductTagsExtractor extends BaseExtractor<readonly string[]> {
  override readonly id = 'productTags';
  override readonly signals = ['searchKeywords', 'productTags', 'metaKeywords'] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    if (typeof entry.value === 'string') {
      return entry.value.split(',').map(t => t.trim()).filter(Boolean);
    }
    if (isArray(entry.value)) {
      return entry.value.map(t => String(t)).filter(Boolean);
    }
    return null;
  }
}

// 20. Warranty / Service Guarantees
export class ServiceGuaranteeExtractor extends BaseExtractor<readonly string[]> {
  override readonly id = 'serviceGuarantees';
  override readonly signals = ['guaranteeList', 'buyerProtection', 'services'] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    if (isArray(entry.value)) {
      return entry.value.map(s => String(s)).filter(Boolean);
    }
    return null;
  }
}

// 21. Tax / Customs Note
export class TaxNoteExtractor extends BaseExtractor<string> {
  override readonly id = 'taxNote';
  override readonly signals = ['vatDesc', 'taxInfo', 'customsNotice'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    return typeof entry.value === 'string' ? entry.value.trim() : null;
  }
}