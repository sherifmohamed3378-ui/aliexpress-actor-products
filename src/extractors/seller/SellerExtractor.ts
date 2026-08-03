/**
 * SellerExtractor.ts
 * Extracts seller/store information with resilient discovery, length-veto protections,
 * strict placeholder rejection, and UI label blocklist to prevent button text leakage.
 *
 * @module extractors/seller
 */

import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { TextNormalizer } from '../../normalizers/TextNormalizer.js';
import { isObject } from '../../utils/TypeGuards.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { SellerValue } from '../../types/product/Product.js';

// 🛑 UI LABEL BLOCKLIST: Prevent button text from leaking into seller/store fields
const UI_LABEL_BLOCKLIST = new Set([
  'Contact',
  'Visit Store',
  'Visit store',
  'Chat Now',
  'Chat now',
  'Message',
  'Follow',
  'Follow Store',
  'Add to Cart',
  'Buy Now',
  'Share',
  'Report',
  'اتصل',
  'زيارة المتجر',
  'محادثة',
  'متابعة',
  'أضف إلى السلة',
  'اشترِ الآن',
  'مشاركة',
  'إبلاغ',
]);

// 🛑 Generic placeholders
const SELLER_PLACEHOLDERS = new Set([
  'name',
  'store no.',
  'store no',
  'seller name',
  'shop name',
  'store',
  '1.0',
  '1.00',
  '0.0',
  '0.00',
  'null',
  'undefined',
  'n/a',
]);

function isBlockedValue(val: string): boolean {
  if (!val || val.trim().length === 0) return true;
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  return UI_LABEL_BLOCKLIST.has(trimmed) || 
         UI_LABEL_BLOCKLIST.has(lower) || 
         SELLER_PLACEHOLDERS.has(lower);
}

/**
 * يفحص ما إذا كان النص يتجاوز الطول المنطقي لاسم بائع/متجر،
 * لمنع تسريب عناوين المنتجات الطويلة القادمة من microdata (itemprop="name")
 */
function isInvalidSellerName(name: string): boolean {
  if (isBlockedValue(name)) return true;
  // أقصى طول لاسم بائع منطقي هو 60 حرفاً
  if (name.length > 60) return true;
  return false;
}

function parseSellerValue(value: unknown): SellerValue | null {
  if (typeof value === 'string') {
    const name = TextNormalizer.normalize(value);
    if (!name || isInvalidSellerName(name)) return null;
    return { name, id: '' };
  }

  if (isObject(value)) {
    const o = value as Record<string, unknown>;
    const rawName = o['storeName'] ?? o['sellerName'] ?? o['shopName'] ?? o['name'];
    if (typeof rawName !== 'string' && typeof rawName !== 'number') return null;

    const name = TextNormalizer.normalize(rawName);
    if (!name || isInvalidSellerName(name)) return null;

    const rawId = o['storeId'] ?? o['sellerId'] ?? o['shopId'] ?? o['sellerAdminSeq'] ?? '';
    const idStr = String(rawId).trim();
    const cleanId = isBlockedValue(idStr) ? '' : idStr;

    const urlRaw = o['storeUrl'];
    const levelRaw = o['level'] ?? o['storeLevel'];

    let result: SellerValue = { name, id: cleanId };
    if (typeof urlRaw === 'string') result = { ...result, url: urlRaw };
    
    if (typeof levelRaw === 'string' || typeof levelRaw === 'number') {
      const levelStr = String(levelRaw).trim();
      if (!isBlockedValue(levelStr)) {
        result = { ...result, level: levelStr };
      }
    }

    return result;
  }
  return null;
}

export class SellerExtractor extends BaseExtractor<SellerValue> {
  override readonly id: string = 'seller';
  // FIX: إزالة 'store' من الـ signals للـ Seller الجوهري تجنباً للتقاطع مع كائنات عامة
  override readonly signals = ['seller', 'sellerInfo', 'sellerDetail', 'sellerAdminSeq', 'sellerName'] as const;

  protected override parseEntry(entry: FoundEntry): SellerValue | null {
    return parseSellerValue(entry.value);
  }
}

export class StoreExtractor extends BaseExtractor<SellerValue> {
  override readonly id: string = 'store';
  // FIX: تخصيص الـ signals لحصرها في المتاجر وإزالة المفاتيح المبهمة
  override readonly signals = ['store', 'storeInfo', 'storeModule', 'storeHeader', 'shopInfo', 'storeName'] as const;

  protected override parseEntry(entry: FoundEntry): SellerValue | null {
    return parseSellerValue(entry.value);
  }
}

export class StoreIdExtractor extends BaseExtractor<string> {
  override readonly id: string = 'storeId';
  override readonly signals = ['storeId', 'sellerId', 'shopId', 'storeNumId', 'sellerAdminSeq'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    if (typeof entry.value === 'string' || typeof entry.value === 'number') {
      const val = String(entry.value).trim();
      return isBlockedValue(val) ? null : val;
    }
    if (isObject(entry.value)) {
      const o = entry.value as Record<string, unknown>;
      const v = o['storeId'] ?? o['sellerId'] ?? o['id'] ?? o['sellerAdminSeq'];
      if (v != null) {
        const val = String(v).trim();
        return isBlockedValue(val) ? null : val;
      }
    }
    return null;
  }
}

export class StoreUrlExtractor extends BaseExtractor<string> {
  override readonly id: string = 'storeUrl';
  override readonly signals = ['storeUrl', 'sellerUrl', 'shopUrl', 'storeLink'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    if (typeof entry.value === 'string') {
      const trimmed = entry.value.trim();
      if (isBlockedValue(trimmed)) return null;
      if (trimmed.includes('aliexpress') || trimmed.startsWith('/store') || trimmed.startsWith('http')) {
        return trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
      }
      return trimmed || null;
    }
    return null;
  }
}

export class StoreLevelExtractor extends BaseExtractor<string> {
  override readonly id: string = 'storeLevel';
  override readonly signals = ['storeLevel', 'sellerLevel', 'storeRank'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    if (typeof entry.value !== 'string' && typeof entry.value !== 'number') return null;
    const norm = TextNormalizer.normalize(entry.value);
    if (!norm || isBlockedValue(norm)) return null;
    return norm;
  }
}

export class FollowersExtractor extends BaseExtractor<number> {
  override readonly id: string = 'followers';
  // FIX: AliExpress product pages don't expose a literal "followers" count
  // anywhere in the data we've seen — no key named 'followers', 'fans',
  // 'followerCount', or 'followCount' ever appears. The closest real signal
  // is the store's WISHLIST module: { "storeWishedCount": 1637, ... } — the
  // number of buyers who've wishlisted/favorited the store. Added as a
  // signal so the field stops resolving to null.
  //
  // ⚠️ Semantic caveat: "store wishlist count" approximates but is NOT
  // identical to a true "followers" count. If your scoring/AI pipeline
  // treats this as a literal follower metric, consider renaming the output
  // field (e.g. storeWishlistCount) so downstream consumers aren't misled
  // by a name that implies more precision than the source data has.
  override readonly signals = ['followers', 'fans', 'followerCount', 'followCount', 'storeWishedCount'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    if (typeof entry.value === 'number') return Math.floor(entry.value);
    if (typeof entry.value === 'string') {
      const n = Number.parseInt(entry.value.replace(/[^\d]/g, ''), 10);
      return Number.isNaN(n) ? null : n;
    }
    return null;
  }
}

export class PositiveFeedbackExtractor extends BaseExtractor<number> {
  override readonly id: string = 'positiveFeedback';
  override readonly signals = ['positiveRate', 'positiveFeedback', 'feedbackRate', 'sellerPositiveRate'] as const;

  protected override parseEntry(entry: FoundEntry): number | null {
    if (typeof entry.value === 'number') {
      return entry.value > 1 ? entry.value / 100 : entry.value;
    }
    if (typeof entry.value === 'string') {
      const cleaned = entry.value.replace('%', '').trim();
      const n = Number.parseFloat(cleaned);
      if (!Number.isNaN(n)) return n > 1 ? n / 100 : n;
    }
    return null;
  }
}