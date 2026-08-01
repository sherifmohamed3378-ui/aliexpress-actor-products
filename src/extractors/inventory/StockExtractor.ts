import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { StockNormalizer } from '../../normalizers/HtmlNormalizer.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';

export class StockExtractor extends BaseExtractor<number> {
  override readonly id: string = 'stock';
  override readonly signals = ['stock', 'inventory', 'quantity', 'availQuantity', 'availableQuantity', 'skuStock'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    return StockNormalizer.normalize(entry.value);
  }
}

export class InventoryExtractor extends BaseExtractor<number> {
  override readonly id: string = 'inventory';
  override readonly signals = ['stock', 'inventory', 'quantity', 'availQuantity', 'availableQuantity', 'skuStock'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    return StockNormalizer.normalize(entry.value);
  }
}

export class AvailabilityExtractor extends BaseExtractor<boolean> {
  override readonly id: string = 'availability';
  override readonly signals = ['availability', 'inStock', 'available', 'isAvailable', 'stockStatus'] as const;

  protected override parseEntry(entry: FoundEntry): boolean | null {
    return StockNormalizer.normalizeAvailability(entry.value);
  }
}

// FIX: WarehouseExtractor previously had ZERO content validation — any string
// value from a matched entry was trimmed and returned as-is. This is why
// `warehouse` came back as the FULL product title in every run (identical to
// the `title` field). Real warehouse names/labels are short ("CN Warehouse",
// "US Local Warehouse", "Yiwu"); a product title is long, contains the brand
// name, numeric specs (RPM/W), and the "- AliExpress <n>" suffix our scraper
// appends. Whether this is a genuine mismatch in signal matching or a
// deliberate decoy value AliExpress serves for commonly-scraped field names,
// the fix is the same either way: validate the *shape* of the value instead
// of trusting the matched key name alone — the same principle already applied
// in ShippingExtractor's isValidShippingText.
const MAX_WAREHOUSE_LABEL_LENGTH = 40;
const TITLE_LIKE_MARKERS = ['aliexpress', 'rpm', ' - ', 'inch', 'led', 'usb'];

function isPlausibleWarehouseLabel(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (trimmed.length > MAX_WAREHOUSE_LABEL_LENGTH) return false;

  // A real warehouse label is a handful of words at most; a product title
  // reliably runs well past this.
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  if (wordCount > 6) return false;

  const lower = trimmed.toLowerCase();
  if (TITLE_LIKE_MARKERS.some(marker => lower.includes(marker))) return false;

  return true;
}

export class WarehouseExtractor extends BaseExtractor<string> {
  override readonly id: string = 'warehouse';
  override readonly signals = ['warehouse', 'warehouseId', 'warehouseName'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    if (typeof entry.value === 'string') {
      const trimmed = entry.value.trim();
      return isPlausibleWarehouseLabel(trimmed) ? trimmed : null;
    }
    if (typeof entry.value === 'object' && entry.value !== null) {
      const obj = entry.value as Record<string, unknown>;
      const candidate = obj['name'] ?? obj['warehouseName'];
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim();
        return isPlausibleWarehouseLabel(trimmed) ? trimmed : null;
      }
    }
    return null;
  }
}