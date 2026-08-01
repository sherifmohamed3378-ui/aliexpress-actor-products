/**
 * DomFallbackCollector.ts
 * LAST RESORT - DOM based extraction.
 * Uses semantic heuristics, not CSS classes, to survive frontend changes.
 * Looks for data- attributes, itemprop, text patterns, etc.
 */

import { SourceType } from '../../../constants/ConfidenceWeights.js';
import { logger } from '../../../utils/Logger.js';

import type { ICollector, ICollectionContext } from './ICollector.js';
import type { RawDataSource } from '../../../types/discovery/DiscoveryTypes.js';

// FIX: `itemprop="X">text<` grabs ANY microdata found anywhere in the raw HTML,
// including generic schema.org boilerplate that AliExpress (and most sites) embeds
// identically on EVERY page for SEO structured data. That boilerplate sometimes
// contains literal placeholder text (e.g. itemprop="name">Name<, itemprop="identifier">Store no.<)
// that isn't specific to the product being scraped at all. This showed up as
// store.name/store.id being IDENTICAL across two completely different products.
// Reject exact known-junk values rather than accepting any itemprop text at face value.
const KNOWN_PLACEHOLDER_VALUES = new Set<string>(
  [
    'name',
    'store no.',
    'store no',
    'n/a',
    '-',
    'size chart',
    'shipping',
    'certified original',
    'value',
    'label',
    // FIX: common Schema.org dummy price/number fallbacks — sites often stuff a
    // placeholder like content="1.00" into itemprop="price" meta tags when the
    // real price isn't available at server-render time, just to satisfy
    // structured-data validators. This is a strong suspect for why totally
    // different products all showed salePrice/shippingCost === 1.00.
    '1.0',
    '1.00',
    '0.0',
    '0.00',
  ].map(v => v.toLowerCase())
);

function isPlaceholderValue(value: string): boolean {
  return KNOWN_PLACEHOLDER_VALUES.has(value.trim().toLowerCase());
}

export class DomFallbackCollector implements ICollector {
  readonly id = 'DomFallbackCollector';
  private readonly log = logger.child(this.id);

  canCollect(_context: ICollectionContext): boolean {
    // Always can, but should be last resort
    return true;
  }

  async collect(context: ICollectionContext): Promise<readonly RawDataSource[]> {
    if (!context.html) return [];

    const sources: RawDataSource[] = [];
    const html = context.html;

    // Extract itemprop data (microdata is more stable than classes)
    const microdata: Record<string, string> = {};
    const itempropRegex = /itemprop=["']([^"']+)["'][^>]*?content=["']([^"']*)["']/gi;
    let match: RegExpExecArray | null;
    while ((match = itempropRegex.exec(html)) !== null) {
      const key = match[1];
      const value = match[2];
      // FIX: skip known placeholder/boilerplate values instead of accepting them.
      if (key && value && !isPlaceholderValue(value)) {
        // FIX: تمييز itemprop="name" إذا كان عبارة عن عنوان منتج طويل (> 60 حرف)
        // لمنع تسريبه للحقول الأستخراجية مثل seller.name, store.name, category.name
        if (key.toLowerCase() === 'name' && value.trim().length > 60) {
          microdata['productTitleFromMicrodata'] = value.trim();
        } else {
          microdata[key] = value;
        }
      }
    }

    const itempropRegex2 = /itemprop=["']([^"']+)["'][^>]*>([^<]+)</gi;
    while ((match = itempropRegex2.exec(html)) !== null) {
      const key = match[1];
      const value = match[2];
      // FIX: skip known placeholder/boilerplate values instead of accepting them.
      if (key && value && !microdata[key] && !isPlaceholderValue(value)) {
        const trimmedVal = value.trim();
        // FIX: معالجة نفس تسريب الاسم الطويل للأنواع ذات الأوسام المختلفة
        if (key.toLowerCase() === 'name' && trimmedVal.length > 60) {
          microdata['productTitleFromMicrodata'] = trimmedVal;
        } else {
          microdata[key] = trimmedVal;
        }
      }
    }

    if (Object.keys(microdata).length > 0) {
      sources.push({
        id: 'dom.microdata',
        type: SourceType.DOM_FALLBACK,
        data: microdata,
        url: context.url,
        timestamp: Date.now(),
        sizeBytes: JSON.stringify(microdata).length,
        collectorId: this.id,
      });
    }

    // Extract from semantic tags without relying on classes
    const semantic: Record<string, unknown> = {};

    // H1 is often title
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match?.[1]) {
      semantic['domTitle'] = h1Match[1].replace(/<[^>]*>/g, '').trim();
    }

    // Images with alicdn
    const imgRegex = /<img[^>]*src=["']([^"']*(?:alicdn|alibaba)[^"']*)["'][^>]*>/gi;
    const images: string[] = [];
    while ((match = imgRegex.exec(html)) !== null) {
      const src = match[1];
      if (src) images.push(src.startsWith('//') ? `https:${src}` : src);
      if (images.length > 50) break;
    }
    if (images.length > 0) {
      semantic['domImages'] = images;
    }

    if (Object.keys(semantic).length > 0) {
      sources.push({
        id: 'dom.semantic',
        type: SourceType.DOM_FALLBACK,
        data: semantic,
        url: context.url,
        timestamp: Date.now(),
        sizeBytes: JSON.stringify(semantic).length,
        collectorId: this.id,
      });
    }

    this.log.debug(`Collected ${sources.length} DOM fallback sources`);
    return sources;
  }
}