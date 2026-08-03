import { SIGNAL_DICTIONARY } from '../../constants/SignalKeys.js';
import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { TextNormalizer } from '../../normalizers/TextNormalizer.js';
import type { ExtractionContext } from '../../core/extraction/ExtractionContext.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { Field } from '../../types/common/Field.js';

// 🛑 BLOCKLIST: UI labels that contaminate title extraction
const TITLE_BLOCKLIST = new Set([
  'Shipping',
  'Contact',
  'Visit Store',
  'Visit store',
  'Add to Cart',
  'Add to cart',
  'Buy Now',
  'Buy now',
  'Chat',
  'Message',
  'Follow',
  'Share',
  'Report',
  'الشحن',
  'اتصل',
  'زيارة المتجر',
  'أضف إلى السلة',
  'اشترِ الآن',
  'محادثة',
  'مشاركة',
  'إبلاغ',
]);

function isBlockedTitle(value: string): boolean {
  if (!value || value.trim().length < 3) return true;
  const trimmed = value.trim();
  return TITLE_BLOCKLIST.has(trimmed) || TITLE_BLOCKLIST.has(trimmed.toLowerCase());
}

export class TitleExtractor extends BaseExtractor<string> {
  readonly id: string = 'title';
  readonly signals = SIGNAL_DICTIONARY['productTitle'] ?? ['subject', 'title', 'productTitle'];

  protected override parseEntry(entry: FoundEntry): string | null {
    if (typeof entry.value === 'string') {
      const v = entry.value.trim();
      if (v.length < 5) return null;
      if (v.length > 500) return null;
      if (v.startsWith('http')) return null;
      if (isBlockedTitle(v)) return null; // 🛑 NEW: Block UI labels
      return TextNormalizer.normalize(v);
    }

    const normalized = TextNormalizer.normalize(entry.value);
    if (normalized && normalized.length >= 5 && normalized.length <= 500) {
      if (isBlockedTitle(normalized)) return null; // 🛑 NEW: Block UI labels
      return normalized;
    }
    return null;
  }

  public override validate(value: string): boolean {
    if (!value || typeof value !== 'string') return false;
    if (value.length < 3 || value.length > 500) return false;
    if (isBlockedTitle(value)) return false; // 🛑 NEW: Reject blocked titles
    return true;
  }

  public override async extract(context: ExtractionContext): Promise<Field<string> | null> {
    // ========== 🔴 FIX: PRIORITY 1 — API Network Response (mtop.aliexpress.pdp.pc.query) ==========
    const discovery = (context as any).discovery;
    if (discovery?.sources) {
      for (const source of discovery.sources) {
        // Look for the API response that contains PRODUCT_TITLE
        if (source.type === 'NETWORK_RESPONSE' && source.data) {
          const result = source.data.data?.result || source.data.result;
          if (result?.PRODUCT_TITLE?.text) {
            const apiTitle = result.PRODUCT_TITLE.text.trim();
            if (apiTitle.length >= 5 && !isBlockedTitle(apiTitle)) {
              return {
                name: this.id,
                value: TextNormalizer.normalize(apiTitle),
                confidence: 1.0,
                source: {
                  name: 'TitleExtractor',
                  sourceType: 'network_response',
                  sourceKey: 'api.PRODUCT_TITLE.text',
                  path: 'network.mtop.aliexpress.pdp.pc.query',
                  collectorId: source.id || 'NetworkResponseCollector',
                  timestamp: Date.now(),
                  confidence: 1.0,
                } as any,
                sourceKey: 'api.PRODUCT_TITLE.text',
                metadata: {
                  extractionTimeMs: 0,
                  traversalDepth: 0,
                  alternativesConsidered: 0,
                  normalizationApplied: true,
                  validationPassed: true,
                } as any,
              } as Field<string>;
            }
          }
        }
      }
    }

    // ========== 🔴 FIX: PRIORITY 2 — Standard extraction from discovery/indexed data ==========
    const standardResult = await super.extract(context);
    if (standardResult?.value && !isBlockedTitle(standardResult.value)) {
      return standardResult;
    }

    // ========== 🔴 FIX: PRIORITY 3 — HTML fallback (LD+JSON, meta, DOM) ==========
    const html = context.getHtml?.() || '';
    if (html) {
      let extractedTitle: string | null = null;
      let fallbackSource = 'unknown';

      // 3a: LD+JSON schema
      const ldJsonMatches = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi);
      if (ldJsonMatches) {
        for (const scriptTag of ldJsonMatches) {
          try {
            const jsonContent = scriptTag.replace(/<\/?script[^>]*>/gi, '');
            const data = JSON.parse(jsonContent);
            const name = data?.name || data?.headline;
            if (name && typeof name === 'string' && name.trim().length >= 5 && !isBlockedTitle(name)) {
              extractedTitle = name.trim();
              fallbackSource = 'ldjson.name';
              break;
            }
          } catch {
            // ignore
          }
        }
      }

      // 3b: Meta tags
      if (!extractedTitle) {
        const ogTitleMatch =
          html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i) ||
          html.match(/<meta[^>]*name="twitter:title"[^>]*content="([^"]+)"/i);
        if (ogTitleMatch?.[1]) {
          const metaTitle = ogTitleMatch[1].trim();
          if (!isBlockedTitle(metaTitle)) {
            extractedTitle = metaTitle;
            fallbackSource = 'meta.og:title';
          }
        }
      }

      // 3c: <title> tag (last resort — usually contains " | AliExpress")
      if (!extractedTitle) {
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch?.[1]) {
          const titleTag = titleMatch[1].replace(/\s*\|\s*AliExpress.*$/i, '').trim();
          if (titleTag.length >= 5 && !isBlockedTitle(titleTag)) {
            extractedTitle = titleTag;
            fallbackSource = 'html.title';
          }
        }
      }

      if (extractedTitle) {
        const normalized = TextNormalizer.normalize(extractedTitle);
        if (normalized && normalized.length >= 3 && normalized.length <= 500 && !isBlockedTitle(normalized)) {
          return {
            name: this.id,
            value: normalized,
            confidence: fallbackSource.startsWith('api') ? 1.0 : 0.85,
            source: {
              name: 'TitleExtractor',
              sourceType: 'html_fallback',
              sourceKey: fallbackSource,
              path: 'html',
              collectorId: 'fallback',
              timestamp: Date.now(),
              confidence: 0.85,
            } as any,
            sourceKey: fallbackSource,
            metadata: {
              extractionTimeMs: 0,
              traversalDepth: 0,
              alternativesConsidered: 0,
              normalizationApplied: true,
              validationPassed: true,
            } as any,
          } as Field<string>;
        }
      }
    }

    return null;
  }
}