import { describe, it, expect } from 'vitest';
import { RegexPatterns, buildKeyPattern } from '../../../src/utils/RegexPatterns.js';

describe('RegexPatterns', () => {
  describe('PRODUCT_ID', () => {
    it('extracts product ID from /item/ URL', () => {
      const match = 'https://www.aliexpress.com/item/1005001234567890.html'.match(RegexPatterns.PRODUCT_ID);
      expect(match?.[1]).toBe('1005001234567890');
    });

    it('extracts product ID from /product/ URL', () => {
      const match = 'https://www.aliexpress.com/product/123456.html'.match(RegexPatterns.PRODUCT_ID);
      expect(match?.[1]).toBe('123456');
    });

    it('extracts product ID from /i/ URL', () => {
      const match = 'https://www.aliexpress.com/i/9876543210.html'.match(RegexPatterns.PRODUCT_ID);
      expect(match?.[1]).toBe('9876543210');
    });

    it('extracts product ID from query param', () => {
      const match = 'https://www.aliexpress.com?productId=555666777'.match(RegexPatterns.PRODUCT_ID);
      expect(match?.[1]).toBe('555666777');
    });

    it('returns null for invalid URL', () => {
      const match = 'https://www.aliexpress.com/category/123.html'.match(RegexPatterns.PRODUCT_ID);
      expect(match).toBeNull();
    });

    it('requires at least 6 digits', () => {
      const match = 'https://www.aliexpress.com/item/12345.html'.match(RegexPatterns.PRODUCT_ID);
      expect(match).toBeNull();
    });
  });

  describe('PRICE', () => {
    it('matches simple price', () => {
      expect('19.99'.match(RegexPatterns.PRICE)?.[0]).toBe('19.99');
    });

    it('matches price with comma', () => {
      expect('1,999.99'.match(RegexPatterns.PRICE)?.[0]).toBe('1,999.99');
    });

    it('matches integer price', () => {
      expect('50'.match(RegexPatterns.PRICE)?.[0]).toBe('50');
    });
  });

  describe('CURRENCY_SYMBOL', () => {
    it('matches dollar sign', () => {
      expect('$'.match(RegexPatterns.CURRENCY_SYMBOL)?.[0]).toBe('$');
    });

    it('matches euro sign', () => {
      expect('€'.match(RegexPatterns.CURRENCY_SYMBOL)?.[0]).toBe('€');
    });

    it('matches pound sign', () => {
      expect('£'.match(RegexPatterns.CURRENCY_SYMBOL)?.[0]).toBe('£');
    });

    it('does not match invalid symbol', () => {
      expect('A'.match(RegexPatterns.CURRENCY_SYMBOL)).toBeNull();
    });
  });

  describe('IMAGE_URL', () => {
    it('matches jpg URL', () => {
      const text = 'Check out https://example.com/image.jpg here';
      const matches = text.match(RegexPatterns.IMAGE_URL);
      expect(matches?.[0]).toBe('https://example.com/image.jpg');
    });

    it('matches png URL', () => {
      const text = 'Image: https://cdn.com/photo.png';
      const matches = text.match(RegexPatterns.IMAGE_URL);
      expect(matches?.[0]).toBe('https://cdn.com/photo.png');
    });

    it('matches webp URL', () => {
      const text = 'https://site.com/img.webp';
      const matches = text.match(RegexPatterns.IMAGE_URL);
      expect(matches?.[0]).toBe('https://site.com/img.webp');
    });

    it('matches multiple URLs', () => {
      const text = 'Images: https://a.com/1.jpg and https://b.com/2.png';
      const matches = text.match(RegexPatterns.IMAGE_URL);
      expect(matches).toHaveLength(2);
    });
  });

  describe('EMAIL', () => {
    it('matches simple email', () => {
      expect('contact@example.com'.match(RegexPatterns.EMAIL)?.[0]).toBe('contact@example.com');
    });

    it('matches email with dots', () => {
      expect('first.last@company.co.uk'.match(RegexPatterns.EMAIL)?.[0]).toBe('first.last@company.co.uk');
    });

    it('does not match invalid email', () => {
      expect('not-an-email'.match(RegexPatterns.EMAIL)).toBeNull();
    });
  });

  describe('HTML_TAG', () => {
    it('removes simple tags', () => {
      expect('<p>Hello</p>'.replace(RegexPatterns.HTML_TAG, '')).toBe('Hello');
    });

    it('removes multiple tags', () => {
      expect('<div><span>Text</span></div>'.replace(RegexPatterns.HTML_TAG, '')).toBe('Text');
    });

    it('removes self-closing tags', () => {
      expect('Line<br/>Break'.replace(RegexPatterns.HTML_TAG, '')).toBe('LineBreak');
    });
  });

  describe('JSON_IN_SCRIPT', () => {
    it('matches window variable assignment', () => {
      const text = 'window.data = {"key":"value"};';
      const match = text.match(RegexPatterns.JSON_IN_SCRIPT);
      expect(match?.[1]).toBe('{"key":"value"}');
    });

    it('matches simple variable assignment', () => {
      const text = 'const config = {"a":1};';
      const match = text.match(RegexPatterns.JSON_IN_SCRIPT);
      expect(match?.[1]).toBe('{"a":1}');
    });
  });

  describe('SCRIPT_JSON', () => {
    it('matches script tags', () => {
      const html = '<script>var x = 1;</script>';
      // ✅ بدون g flag عشان نجيب capture groups
      const pattern = new RegExp(RegexPatterns.SCRIPT_JSON.source, 'i');
      const match = pattern.exec(html);
      expect(match?.[1]).toBe('var x = 1;');
    });

    it('matches script with attributes', () => {
      const html = '<script type="text/javascript">const y = 2;</script>';
      // ✅ بدون g flag عشان نجيب capture groups
      const pattern = new RegExp(RegexPatterns.SCRIPT_JSON.source, 'i');
      const match = pattern.exec(html);
      expect(match?.[1]).toBe('const y = 2;');
    });
  });
});

describe('buildKeyPattern', () => {
  it('builds pattern for single key', () => {
    const pattern = buildKeyPattern(['title']);
    expect(pattern.test('title')).toBe(true);
    expect(pattern.test('TITLE')).toBe(true);
    expect(pattern.test('other')).toBe(false);
  });

  it('builds pattern for multiple keys', () => {
    const pattern = buildKeyPattern(['title', 'name', 'subject']);
    expect(pattern.test('title')).toBe(true);
    expect(pattern.test('name')).toBe(true);
    expect(pattern.test('subject')).toBe(true);
    expect(pattern.test('price')).toBe(false);
  });

  it('is case insensitive', () => {
    const pattern = buildKeyPattern(['Title']);
    expect(pattern.test('TITLE')).toBe(true);
    expect(pattern.test('title')).toBe(true);
    expect(pattern.test('TiTlE')).toBe(true);
  });

  it('requires full match', () => {
    const pattern = buildKeyPattern(['title']);
    expect(pattern.test('mytitle')).toBe(false);
    expect(pattern.test('titlex')).toBe(false);
  });

  it('escapes special regex characters', () => {
    const pattern = buildKeyPattern(['price.value']);
    expect(pattern.test('price.value')).toBe(true);
    expect(pattern.test('priceXvalue')).toBe(false);
  });

  it('handles empty array', () => {
    const pattern = buildKeyPattern([]);
    expect(pattern.test('anything')).toBe(false);
  });
});