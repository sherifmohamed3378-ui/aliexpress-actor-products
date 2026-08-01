/**
 * WindowObjectCollector.ts
 * Collects data from window objects like runParams, _dida_config_, __AEP_DATA__, etc.
 * Enterprise-grade resilient extraction for modern AliExpress SSR/CSR layouts.
 */

import { SourceType } from '../../../constants/ConfidenceWeights.js';
import { KNOWN_WINDOW_PATHS } from '../../../constants/KnownPaths.js';
import { logger } from '../../../utils/Logger.js';
import { SafeJsonParser } from '../../../utils/SafeJsonParser.js';

import type { ICollector, ICollectionContext } from './ICollector.js';
import type { RawDataSource } from '../../../types/discovery/DiscoveryTypes.js';

export class WindowObjectCollector implements ICollector {
  readonly id = 'WindowObjectCollector';
  private readonly log = logger.child(this.id);

  /**
   * 🔑 يعمل لو فيه windowObjects أو لو توفر HTML للبحث بداخل السكريبتات
   */
  canCollect(context: ICollectionContext): boolean {
    const hasWindowObjs = !!(context.windowObjects && Object.keys(context.windowObjects).length > 0);
    const hasHtml = !!(context.html && context.html.trim().length > 0);
    return hasWindowObjs || hasHtml;
  }

  async collect(context: ICollectionContext): Promise<readonly RawDataSource[]> {
    const sources: RawDataSource[] = [];
    const windowObjects = context.windowObjects ?? {};

    // 1️⃣ سحب البيانات مباشرة من الـ Live Window عبر الـ Playwright Page مع بحث ديناميكي شامل
    const page = (context as { page?: { evaluate: (fn: () => unknown) => Promise<any> } }).page;
    if (page) {
      try {
        const liveWindowData = await page.evaluate(() => {
          const w = window as unknown as Record<string, unknown>;
          const result: Record<string, unknown> = {};

          // المفاتيح المشهورة المعروفة مسبقاً
          const knownKeys = ['runParams', '__AEP_DATA__', '_init_data_', '_d_data_', 'detailData', '__INITIAL_STATE__'];
          for (const key of knownKeys) {
            if (w[key]) {
              result[key] = w[key];
            }
          }

          // فحص ديناميكي لجميع خصائص الـ window للبحث عن هيكل بيانات المنتجات
          for (const key of Object.keys(w)) {
            try {
              const val = w[key];
              if (val && typeof val === 'object' && !result[key]) {
                const str = JSON.stringify(val);
                if (str.includes('skuModule') || str.includes('priceModule') || str.includes('productId')) {
                  result[key] = val;
                }
              }
            } catch {
              // تجاوز أي مشاكل تتعلق بالـ Circular references أو الصلاحيات
            }
          }

          return result;
        }) as Record<string, unknown>;

        for (const [k, val] of Object.entries(liveWindowData)) {
          if (val) {
            sources.push({
              id: `window.live.${k}`,
              type: SourceType.WINDOW_OBJECT,
              data: val,
              url: context.url,
              timestamp: Date.now(),
              sizeBytes: JSON.stringify(val).length,
              collectorId: this.id,
              metadata: { source: 'live_evaluate_deep_scan' },
            });
          }
        }
      } catch (err) {
        this.log.warn(`Live window evaluation failed: ${String(err)}`);
      }
    }

    // 2️⃣ Collect from explicitly provided window objects
    for (const [key, value] of Object.entries(windowObjects)) {
      if (value == null) continue;

      const data = typeof value === 'string' ? SafeJsonParser.parse(value) ?? value : value;

      sources.push({
        id: `window.${key}`,
        type: SourceType.WINDOW_OBJECT,
        data,
        url: context.url,
        timestamp: Date.now(),
        sizeBytes: JSON.stringify(data).length,
        collectorId: this.id,
        metadata: { windowKey: key },
      });
    }

    // 3️⃣ Parse HTML for window object assignments & JSON script tags
    if (context.html) {
      const embedded = this.extractFromHtml(context.html, context.url);
      sources.push(...embedded);
    }

    this.log.debug(`Collected ${sources.length} window sources`);

    return sources;
  }

  private extractFromHtml(html: string, url: string): RawDataSource[] {
    const sources: RawDataSource[] = [];

    const patterns: readonly RegExp[] = [
      /window\.runParams\s*=\s*(\{[\s\S]*?\});?\s*(?:<\/script>|$)/,
      /window\.__AEP_DATA__\s*=\s*(\{[\s\S]*?\});?\s*(?:<\/script>|$)/,
      /window\._init_data_\s*=\s*(\{[\s\S]*?\});?\s*(?:<\/script>|$)/,
      /runParams\s*[:=]\s*(\{[\s\S]*?\})\s*[,;](?:\s*window\.|\s*<\/script>|$)/,
      /data:\s*(\{[\s\S]*?})\s*,\s*pageModule/,
    ] as const;

    for (const pattern of patterns) {
      try {
        const matches = html.matchAll(new RegExp(pattern, 'g'));
        for (const match of matches) {
          const jsonStr = match[1];
          if (!jsonStr) continue;
          const parsed = SafeJsonParser.parse(jsonStr);
          if (parsed) {
            sources.push({
              id: `window.extracted.${sources.length}`,
              type: SourceType.WINDOW_OBJECT,
              data: parsed,
              url,
              timestamp: Date.now(),
              sizeBytes: jsonStr.length,
              collectorId: this.id,
              metadata: { pattern: pattern.source },
            });
          }
        }
      } catch (err) {
        this.log.warn(`Pattern extraction failed`, { pattern: pattern.source, error: String(err) });
      }
    }

    // 4️⃣ Extract structured JSON from <script> tags
    const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/gi;
    let scriptMatch: RegExpExecArray | null;

    while ((scriptMatch = scriptRegex.exec(html)) !== null) {
      const content = scriptMatch[1];
      if (!content || content.length < 50) continue;

      const containsKnown = (KNOWN_WINDOW_PATHS as readonly string[]).some((p) =>
        content.includes(p.replace('window.', '').replace('window', ''))
      );

      const hasKeywords =
        containsKnown ||
        content.includes('productId') ||
        content.includes('subject') ||
        content.includes('productInfo') ||
        content.includes('skuModule');

      if (!hasKeywords) continue;

      const extracted = SafeJsonParser.tryParseEmbeddedInScript(content);
      for (const parsed of extracted) {
        if (parsed && typeof parsed === 'object') {
          const jsonString = JSON.stringify(parsed);
          const hasProductIndicators =
            jsonString.includes('productId') ||
            jsonString.includes('subject') ||
            jsonString.includes('priceModule') ||
            jsonString.includes('skuModule');

          if (hasProductIndicators) {
            sources.push({
              id: `window.scriptTag.${sources.length}`,
              type: SourceType.EMBEDDED_JSON,
              data: parsed,
              url,
              timestamp: Date.now(),
              sizeBytes: jsonString.length,
              collectorId: this.id,
              metadata: { from: 'scriptTag' },
            });
          }
        }
      }
    }

    return sources;
  }
}