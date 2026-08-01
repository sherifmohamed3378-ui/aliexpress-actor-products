export class UrlUtils {
  // FIX: the old final fallback did `https://${trimmed}` on ANY leftover string with
  // zero shape validation — so a garbage value like "1.0" (an unrelated boolean-flag
  // field AliExpress encodes as a "1.0"/"0.0" string, picked up by an over-broad
  // extractor signal) became "https://1.0" and was written to the output as if it
  // were a real video/image URL. A string only gets treated as a bare domain if it
  // actually looks like one: at least one dot, no whitespace, and not purely numeric
  // (a numeric string with a dot, like "1.0" or "33.35", is a number/price, not a host).
  private static looksLikeBareDomain(value: string): boolean {
    if (/\s/.test(value)) return false;
    if (/^\d+(\.\d+)?$/.test(value)) return false; // purely numeric (with optional decimal) — not a host
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(value);
  }

  static normalize(url: string, base?: string): string | null {
    if (!url) return null;
    const trimmed = url.trim();

    try {
      if (trimmed.startsWith('//')) {
        return `https:${trimmed}`;
      }
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        return trimmed;
      }
      if (base) {
        return new URL(trimmed, base).toString();
      }
      // Relative image paths on AliExpress often start with / or without protocol
      if (trimmed.startsWith('/')) {
        return `https://ae01.alicdn.com${trimmed}`;
      }
      // FIX: only treat the leftover string as a bare domain if it actually looks
      // like one. Otherwise it's very likely an unrelated flag/number that some
      // over-broad signal matched — return null instead of fabricating a fake URL.
      if (!this.looksLikeBareDomain(trimmed)) {
        return null;
      }
      return `https://${trimmed.replace(/^\/+/, '')}`;
    } catch {
      return null;
    }
  }

  static isAliExpressImage(url: string): boolean {
    return /alicdn\.com|alibaba\.com|aliexpress\.com/.test(url);
  }

  static makeCanonical(productId: string): string {
    return `https://www.aliexpress.com/item/${productId}.html`;
  }

  static extractDomain(url: string): string | null {
    try {
      return new URL(url).hostname;
    } catch {
      return null;
    }
  }

  static ensureHttps(url: string): string {
    if (url.startsWith('//')) return `https:${url}`;
    if (url.startsWith('http://')) return url.replace('http://', 'https://');
    return url;
  }
}