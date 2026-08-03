import { SIGNAL_DICTIONARY } from '../../constants/SignalKeys.js';
import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';

export class ProductIdExtractor extends BaseExtractor<string> {
  override readonly id: string = 'productId';
  override readonly signals = SIGNAL_DICTIONARY['productId'] ?? ['productId', 'itemId', 'item', 'product'];

  protected override parseEntry(entry: FoundEntry): string | null {
    if (typeof entry.value === 'string' || typeof entry.value === 'number') {
      const str = String(entry.value).trim();
      if (/^\d{6,20}$/.test(str)) return str;
    }

    if (entry.value && typeof entry.value === 'object') {
      const obj = entry.value as Record<string, unknown>;
      for (const k of ['productId', 'itemId', 'id', 'targetId']) {
        const v = obj[k];
        if (v != null) {
          const str = String(v).trim();
          if (/^\d{6,20}$/.test(str)) return str;
        }
      }
    }

    return null;
  }

  // ✅ تغيير protected إلى public
  public override validate(value: string): boolean {
    const isBasicValid = super.validate(value);
    return isBasicValid && /^\d{6,20}$/.test(value);
  }
}