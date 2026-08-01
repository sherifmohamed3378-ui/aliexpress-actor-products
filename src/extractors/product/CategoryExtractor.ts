import { SIGNAL_DICTIONARY } from '../../constants/SignalKeys.js';
import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { CategoryNormalizer } from '../../normalizers/CategoryNormalizer.js';

import type { ExtractionContext } from '../../core/extraction/ExtractionContext.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { CategoryValue } from '../../types/product/Product.js';

export class CategoryExtractor extends BaseExtractor<CategoryValue> {
  override readonly id: string = 'category';
  override readonly signals = SIGNAL_DICTIONARY['category'] ?? ['category', 'categoryName', 'breadcrumbList'];

  protected override parseEntry(entry: FoundEntry, context?: ExtractionContext): CategoryValue | null {
    const rawVal = entry.value;
    if (!rawVal) return null;

    // حماية: منع إسناد عنوان المنتج عن طريق الخطأ إذا كان النص ينطبق مع title
    if (typeof rawVal === 'string' && context) {
      const ctxObj = context as unknown as Record<string, unknown>;
      let extractedTitle: string | undefined;

      if (ctxObj.extractedData && typeof ctxObj.extractedData === 'object') {
        const dataMap = ctxObj.extractedData as Record<string, unknown>;
        if (typeof dataMap['title'] === 'string') {
          extractedTitle = dataMap['title'];
        }
      }

      if (!extractedTitle && typeof ctxObj['getField'] === 'function') {
        const getFieldFn = ctxObj['getField'] as (key: string) => unknown;
        const res = getFieldFn('title');
        if (typeof res === 'string') {
          extractedTitle = res;
        }
      }

      if (extractedTitle && rawVal.trim().toLowerCase() === extractedTitle.trim().toLowerCase()) {
        return null;
      }
    }

    return CategoryNormalizer.normalizeCategory(rawVal);
  }
}

export class CategoryIdsExtractor extends BaseExtractor<readonly string[]> {
  override readonly id: string = 'categoryIds';
  override readonly signals = ['categoryId', 'cateId', 'categoryIds', 'categoryID', 'cateIdList'] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    const val = entry.value;
    if (val === null || val === undefined) return null;

    if (typeof val === 'string' || typeof val === 'number') {
      const strVal = String(val).trim();
      return strVal ? [strVal] : null;
    }

    if (Array.isArray(val)) {
      const ids = val
        .map(v => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>).cateId || (v as Record<string, unknown>).id : v))
        .map(v => String(v).trim())
        .filter(v => Boolean(v) && /^\d+$/.test(v));
      
      return ids.length > 0 ? ids : null;
    }

    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if (Array.isArray(obj['categoryIds'])) {
        return (obj['categoryIds'] as unknown[]).map(v => String(v).trim()).filter(Boolean);
      }
      if (obj['categoryId'] || obj['cateId']) {
        return [String(obj['categoryId'] || obj['cateId']).trim()];
      }
    }

    return null;
  }
}