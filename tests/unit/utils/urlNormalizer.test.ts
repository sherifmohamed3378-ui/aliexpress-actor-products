import { describe, it, expect } from 'vitest';
import { normalizeAliExpressUrl } from '../../../src/utils/urlNormalizer.js';

describe('normalizeAliExpressUrl', () => {
  it('returns empty string for empty input', () => {
    expect(normalizeAliExpressUrl('')).toBe('');
  });

  it('returns empty string for null/undefined', () => {
    expect(normalizeAliExpressUrl(null as any)).toBe('');
    expect(normalizeAliExpressUrl(undefined as any)).toBe('');
  });

  it('trims whitespace', () => {
    expect(normalizeAliExpressUrl('  https://www.aliexpress.com/item/123.html  ')).toBe(
      'https://www.aliexpress.com/item/123.html?gatewayAdapt=glo2en'
    );
  });

  describe('category URLs', () => {
    it('converts category URL to wholesale format', () => {
      const input = 'https://www.aliexpress.com/category/66/beauty-health.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).toBe('https://www.aliexpress.com/w/wholesale-beauty-health.html');
    });

    it('converts category with different slug', () => {
      const input = 'https://www.aliexpress.com/category/100003070/electronics.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).toBe('https://www.aliexpress.com/w/wholesale-electronics.html');
    });
  });

  describe('product URLs', () => {
    it('normalizes subdomain to www', () => {
      const input = 'https://ar.aliexpress.com/item/1005001234567890.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).toContain('https://www.aliexpress.com/item/');
    });

    it('normalizes m.aliexpress.com to www', () => {
      const input = 'https://m.aliexpress.com/item/1005001234567890.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).toContain('https://www.aliexpress.com/item/');
    });

    it('normalizes us.aliexpress.com to www', () => {
      const input = 'https://us.aliexpress.com/item/1005001234567890.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).toContain('https://www.aliexpress.com/item/');
    });

    it('adds gatewayAdapt if missing', () => {
      const input = 'https://www.aliexpress.com/item/1005001234567890.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).toContain('gatewayAdapt=glo2en');
    });

    it('replaces existing gatewayAdapt', () => {
      const input = 'https://ar.aliexpress.com/item/1005001234567890.html?gatewayAdapt=glo2ara';
      const result = normalizeAliExpressUrl(input);
      expect(result).toContain('gatewayAdapt=glo2en');
      expect(result).not.toContain('gatewayAdapt=glo2ara');
    });

    it('appends gatewayAdapt with & when other params exist', () => {
      const input = 'https://www.aliexpress.com/item/1005001234567890.html?spm=123';
      const result = normalizeAliExpressUrl(input);
      expect(result).toContain('&gatewayAdapt=glo2en');
    });

    it('adds gatewayAdapt with ? when no params exist', () => {
      const input = 'https://www.aliexpress.com/item/1005001234567890.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).toContain('?gatewayAdapt=glo2en');
    });
  });

  describe('double slash cleanup', () => {
    it('fixes double slashes after domain', () => {
      const input = 'https://www.aliexpress.com//item/123.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).not.toContain('//item');
      expect(result).toContain('/item/');
    });
  });

  describe('preserves non-item URLs', () => {
    it('does not add gatewayAdapt to non-item URLs', () => {
      const input = 'https://www.aliexpress.com/w/wholesale-electronics.html';
      const result = normalizeAliExpressUrl(input);
      expect(result).not.toContain('gatewayAdapt');
    });
  });
});