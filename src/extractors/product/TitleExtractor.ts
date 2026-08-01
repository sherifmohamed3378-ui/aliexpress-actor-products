import { SIGNAL_DICTIONARY } from '../../constants/SignalKeys.js';
import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { TextNormalizer } from '../../normalizers/TextNormalizer.js';

import type { ExtractionContext } from '../../core/extraction/ExtractionContext.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';

export class TitleExtractor extends BaseExtractor<string> {
  override readonly id: string = 'title';
  override readonly signals = SIGNAL_DICTIONARY['productTitle'] ?? ['subject', 'title', 'productTitle'];

  protected override parseEntry(entry: FoundEntry, _context: ExtractionContext): string | null {
    if (typeof entry.value === 'string') {
      const v = entry.value.trim();
      if (v.length < 5) return null;
      if (v.length > 300) return null; 
      if (v.startsWith('http')) return null;
      return TextNormalizer.normalize(v);
    }
    
    const normalized = TextNormalizer.normalize(entry.value);
    if (normalized && normalized.length >= 5 && normalized.length <= 500) return normalized;
    return null;
  }

  /**
   * تجاوز دالة الاستخراج الرئيسية لإضافة Fallback مباشر من الـ HTML (JSON-LD أو Meta Tags)
   */
  public override async extract(context: ExtractionContext): Promise<any | null> {
    // 1. محاولة الاستخراج العادية عبر الـ Pipeline والـ Entries
    const standardResult = await super.extract(context);
    if (standardResult && standardResult.value) {
      return standardResult;
    }

    // 2. Fallback مباشر من الـ HTML (JSON-LD أو Meta Tags) إذا فشلت الطريقة التقليدية
    const html = context.getHtml?.() || '';
    if (html) {
      let extractedTitle: string | null = null;

      // أ. البحث في JSON-LD (قراءة حقل name)
      const ldJsonMatches = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi);
      if (ldJsonMatches) {
        for (const scriptTag of ldJsonMatches) {
          try {
            const jsonContent = scriptTag.replace(/<\/?script[^>]*>/gi, '');
            const data = JSON.parse(jsonContent);
            const name = data?.name || data?.headline;
            if (name && typeof name === 'string' && name.trim().length >= 5) {
              extractedTitle = name.trim();
              break;
            }
          } catch {
            // تجاهل أخطاء الـ JSON parse العابرة
          }
        }
      }

      // ب. البحث في Meta Tags (og:title أو twitter:title) إذا لم يتم العثور عليه في JSON-LD
      if (!extractedTitle) {
        const ogTitleMatch = html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i) ||
                             html.match(/<meta[^>]*name="twitter:title"[^>]*content="([^"]+)"/i) ||
                             html.match(/<title>([^<]+)<\/title>/i);
        if (ogTitleMatch && ogTitleMatch[1]) {
          extractedTitle = ogTitleMatch[1].trim();
        }
      }

      if (extractedTitle) {
        const normalized = TextNormalizer.normalize(extractedTitle);
        if (normalized && normalized.length >= 3 && normalized.length <= 500) {
          return {
            name: this.id,
            value: normalized,
            confidence: 0.9,
            source: {
              name: 'TitleExtractor_HTML_Fallback',
              type: 'extractor',
            },
            sourceKey: 'html_meta_or_jsonld',
            metadata: {},
          };
        }
      }
    }

    return standardResult;
  }

  protected override validate(value: string): { isValid: boolean; notes?: string[] } {
    if (value.length < 3) return { isValid: false, notes: ['too short'] };
    if (value.length > 500) return { isValid: false, notes: ['too long'] };
    return { isValid: true };
  }
}