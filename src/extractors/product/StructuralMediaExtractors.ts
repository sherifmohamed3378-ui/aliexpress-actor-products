import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import { isObject, isArray } from '../../utils/TypeGuards.js';

// 1. Specs / Product Attributes
export class ProductSpecsExtractor extends BaseExtractor<Record<string, string>> {
  override readonly id = 'productSpecs';
  override readonly signals = ['props', 'productProperties', 'specsList', 'attributes'] as const;
  override readonly pathPrefix = 'specsModule';

  protected override parseEntry(entry: FoundEntry): Record<string, string> | null {
    const v = entry.value;
    if (!isArray(v) && !isObject(v)) return null;
    const result: Record<string, string> = {};

    const list = isArray(v) ? v : (v as Record<string, unknown>)['props'] ?? [v];
    if (!isArray(list)) return null;

    for (const item of list) {
      if (isObject(item)) {
        const attr = item as Record<string, unknown>;
        const name = String(attr['attrName'] ?? attr['name'] ?? attr['key'] ?? '');
        const val = String(attr['attrValue'] ?? attr['value'] ?? '');
        if (name && val) result[name] = val;
      }
    }
    return Object.keys(result).length > 0 ? result : null;
  }
}

// 2. Product Videos
export class ProductVideosExtractor extends BaseExtractor<readonly string[]> {
  override readonly id = 'productVideos';
  override readonly signals = ['videoList', 'videoUrl', 'productVideos', 'mainVideo'] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    const v = entry.value;
    if (typeof v === 'string' && (v.endsWith('.mp4') || v.includes('video'))) return [v];
    if (isArray(v)) {
      const urls = v.map(item => isObject(item) ? String((item as Record<string, unknown>)['url'] ?? '') : String(item)).filter(url => url.startsWith('http'));
      return urls.length > 0 ? urls : null;
    }
    return null;
  }
}

// 3. Category Path (Breadcrumbs)
export class CategoryPathExtractor extends BaseExtractor<readonly string[]> {
  override readonly id = 'categoryPath';
  override readonly signals = ['breadcrumbs', 'categoryList', 'categoryPath'] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    if (isArray(entry.value)) {
      const cats = entry.value.map(c => isObject(c) ? String((c as Record<string, unknown>)['name'] ?? '') : String(c)).filter(Boolean);
      return cats.length > 0 ? cats : null;
    }
    return null;
  }
}

// 4. Shipping Details
export class ShippingDetailsExtractor extends BaseExtractor<Record<string, unknown>> {
  override readonly id = 'shippingDetails';
  override readonly signals = ['shippingModule', 'deliveryInfo', 'freightExt'] as const;

  protected override parseEntry(entry: FoundEntry): Record<string, unknown> | null {
    return isObject(entry.value) ? entry.value as Record<string, unknown> : null;
  }
}

// 5. Package Size & Weight
export class PackageDimensionsExtractor extends BaseExtractor<{ weight?: number; length?: number; width?: number; height?: number }> {
  override readonly id = 'packageDimensions';
  override readonly signals = ['packageDetail', 'packageSize', 'shippingWeight'] as const;

  protected override parseEntry(entry: FoundEntry): { weight?: number; length?: number; width?: number; height?: number } | null {
    if (!isObject(entry.value)) return null;
    const obj = entry.value as Record<string, unknown>;

    const result: { weight?: number; length?: number; width?: number; height?: number } = {};

    const weight = Number(obj['weight'] ?? obj['grossWeight']);
    if (!isNaN(weight) && weight > 0) result.weight = weight;

    const length = Number(obj['length']);
    if (!isNaN(length) && length > 0) result.length = length;

    const width = Number(obj['width']);
    if (!isNaN(width) && width > 0) result.width = width;

    const height = Number(obj['height']);
    if (!isNaN(height) && height > 0) result.height = height;

    return Object.keys(result).length > 0 ? result : null;
  }
}

// 6. Brand Name
export class BrandExtractor extends BaseExtractor<string> {
  override readonly id = 'brand';
  override readonly signals = ['brandName', 'brand', 'manufacturer'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    return typeof entry.value === 'string' ? entry.value.trim() : null;
  }
}

// 7. Model Number
export class ModelNumberExtractor extends BaseExtractor<string> {
  override readonly id = 'modelNumber';
  override readonly signals = ['modelNumber', 'model', 'itemModel'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    return typeof entry.value === 'string' ? entry.value.trim() : null;
  }
}