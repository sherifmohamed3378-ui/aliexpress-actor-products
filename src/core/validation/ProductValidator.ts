import type { AliExpressProduct } from '../../types/product/Product.js';

export interface ValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

// 🛑 Blocked values that indicate UI contamination
const BLOCKED_TITLES = new Set([
  'Shipping', 'Contact', 'Visit Store', 'Visit store', 'Add to Cart',
  'Add to cart', 'Buy Now', 'Buy now', 'Chat', 'Message', 'Follow',
  'Share', 'Report', 'الشحن', 'اتصل', 'زيارة المتجر', 'أضف إلى السلة',
  'اشترِ الآن', 'محادثة', 'مشاركة', 'إبلاغ',
]);

const BLOCKED_SELLER_NAMES = new Set([
  'Contact', 'Visit Store', 'Visit store', 'Chat Now', 'Chat now',
  'Message', 'Follow', 'Follow Store', 'Add to Cart', 'Buy Now',
  'Share', 'Report', 'اتصل', 'زيارة المتجر', 'محادثة', 'متابعة',
  'أضف إلى السلة', 'اشترِ الآن', 'مشاركة', 'إبلاغ',
]);

function isBlockedTitle(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return trimmed.length < 3 || BLOCKED_TITLES.has(trimmed) || BLOCKED_TITLES.has(trimmed.toLowerCase());
}

function isBlockedSellerName(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return trimmed.length < 1 || BLOCKED_SELLER_NAMES.has(trimmed) || BLOCKED_SELLER_NAMES.has(trimmed.toLowerCase());
}

export class ProductValidator {
  validate(product: AliExpressProduct): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // ========== 🔴 FIX 1: Strict title validation ==========
    if (!product.title) {
      errors.push('Missing title');
    } else if (product.title.confidence < 0.5) {
      warnings.push(`Low confidence title: ${product.title.confidence}`);
    } else if (isBlockedTitle(product.title.value)) {
      errors.push(`Title is contaminated/blocked: "${String(product.title.value)}"`);
    }

    if (!product.productId) {
      warnings.push('Missing productId');
    }

    // ========== 🔴 FIX 2: Price validation — must have salePrice ==========
    if (!product.salePrice?.value) {
      errors.push('Missing sale price');
    } else {
      const amount = product.salePrice.value.amount;
      if (amount === null || amount === undefined) {
        errors.push('Sale price amount is null');
      } else if (amount <= 0) {
        errors.push('Invalid sale price amount');
      } else if (amount > 1_000_000) {
        warnings.push('Suspiciously high price');
      }
    }

    // Original price should exist and be >= sale price
    if (!product.originalPrice?.value) {
      warnings.push('Missing original price');
    } else if (product.salePrice?.value && product.originalPrice.value.amount) {
      if (product.salePrice.value.amount > product.originalPrice.value.amount) {
        errors.push(
          `Sale price (${product.salePrice.value.amount}) higher than original price (${product.originalPrice.value.amount})`
        );
      }
    }

    // ========== 🔴 FIX 3: Seller/Store validation ==========
    if (!product.seller?.value) {
      warnings.push('Missing seller');
    } else {
      const sellerName = String((product.seller.value as any)?.name || product.seller.value).trim();
      if (isBlockedSellerName(sellerName)) {
        errors.push(`Seller name is contaminated/blocked: "${sellerName}"`);
      }
      // Seller name must differ from product title
      if (product.title?.value) {
        const titleValue = String(product.title.value).trim().toLowerCase();
        if (sellerName.toLowerCase() === titleValue) {
          errors.push('Seller name matches product title — field collision detected');
        }
      }
    }

    if (!product.store?.value) {
      warnings.push('Missing store');
    } else {
      const storeName = String((product.store.value as any)?.name || product.store.value).trim();
      if (isBlockedSellerName(storeName)) {
        errors.push(`Store name is contaminated/blocked: "${storeName}"`);
      }
    }

    // ========== 🔴 FIX 4: positiveFeedback validation ==========
    if (product.positiveFeedback?.value != null) {
      const pf = Number(product.positiveFeedback.value);
      if (Number.isNaN(pf) || pf < 0 || pf > 100) {
        errors.push(`positiveFeedback out of range: ${product.positiveFeedback.value}`);
      }
    }

    // Images
    if (!product.images && !product.gallery && !product.mainImage) {
      errors.push('No images extracted');
    }

    // Review sanity
    if (product.averageRating?.value) {
      const r = product.averageRating.value;
      if (r < 0 || r > 5) errors.push(`Invalid rating ${r}`);
    }

    // Stock
    if (product.stock?.value != null && product.stock.value < 0) {
      errors.push('Negative stock');
    }

    // ========== 🔴 FIX 5: SKU validation ==========
    if (!product.skuProperties || (Array.isArray(product.skuProperties) && product.skuProperties.length === 0)) {
      warnings.push('No SKU variants found');
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }
}

export class FieldValidator {
  static isValidStringField(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0;
  }

  static isValidNumberField(value: unknown): boolean {
    return typeof value === 'number' && !Number.isNaN(value);
  }

  static isValidPriceField(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return false;
    const obj = value as Record<string, unknown>;
    return typeof obj['amount'] === 'number' && (obj['amount'] as number) > 0;
  }
}