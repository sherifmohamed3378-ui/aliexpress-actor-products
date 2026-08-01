/**
 * HttpCollector.ts
 * Captures and parses dynamic Network XHR/Fetch responses (MTOP APIs, SKU details, Shipping).
 */

import { SourceType } from '../../../constants/ConfidenceWeights.js';
import { logger } from '../../../utils/Logger.js';
import { SafeJsonParser } from '../../../utils/SafeJsonParser.js';

import type { ICollector, ICollectionContext } from './ICollector.js';
import type { RawDataSource } from '../../../types/discovery/DiscoveryTypes.js';

export class HttpCollector implements ICollector {
  readonly id = 'HttpCollector';
  private readonly log = logger.child(this.id);

  canCollect(context: ICollectionContext): boolean {
    return !!(context.networkResponses && context.networkResponses.length > 0);
  }

  async collect(context: ICollectionContext): Promise<readonly RawDataSource[]> {
    const sources: RawDataSource[] = [];
    const responses = context.networkResponses ?? [];

    for (let i = 0; i < responses.length; i++) {
      const res = responses[i];
      if (!res || !res.body) continue;

      let parsedData: unknown = res.body;

      if (typeof res.body === 'string') {
        parsedData = SafeJsonParser.parse(res.body) ?? res.body;
      }

      // تصفية الاستجابات المهمة فقط الخاصة بالأسعار والـ SKUs والشحن
      const isRelevantApi =
        res.url.includes('mtop.aliexpress') ||
        res.url.includes('pdp') ||
        res.url.includes('price') ||
        res.url.includes('shipping') ||
        JSON.stringify(parsedData).includes('skuModule') ||
        JSON.stringify(parsedData).includes('priceModule');

      if (isRelevantApi && typeof parsedData === 'object' && parsedData !== null) {
        sources.push({
          id: `http.response.${i}`,
          type: SourceType.NETWORK_RESPONSE,
          data: parsedData,
          url: res.url,
          timestamp: Date.now(),
          sizeBytes: JSON.stringify(parsedData).length,
          collectorId: this.id,
          metadata: { apiUrl: res.url },
        });
      }
    }

    this.log.debug(`Collected ${sources.length} network response sources`);
    return sources;
  }
}