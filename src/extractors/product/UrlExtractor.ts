import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { UrlNormalizer } from '../../normalizers/UrlNormalizer.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';

export class UrlExtractor extends BaseExtractor<string> {
  override readonly id: string = 'url';
  override readonly signals = ['url', 'productUrl', 'itemUrl', 'link', 'canonicalUrl', 'og:url'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    const normalized = UrlNormalizer.normalize(entry.value);
    if (!normalized) return null;
    return normalized;
  }

  // ✅ تغيير protected إلى public
  public override validate(value: string): boolean {
    return super.validate(value) && typeof value === 'string' && value.startsWith('http');
  }
}

export class CanonicalUrlExtractor extends BaseExtractor<string> {
  override readonly id = 'canonicalUrl';
  override readonly signals = ['canonicalUrl', 'og:url', 'canonical'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    return UrlNormalizer.normalize(entry.value);
  }
}