/**
 * Formats extraction results for Apify Dataset output.
 * Unwraps Field<T> values into flat, dataset-friendly records.
 */

import type { ExtractionResult } from '../core/ProductExtractionEngine.js';
import { isField } from '../types/common/Field.js';
import type { AliExpressProduct } from '../types/product/Product.js';

export interface ExtractionMetaBlock {
  readonly performance: ExtractionResult['performance'];
  readonly warnings: readonly string[];
  readonly fieldConfidences: Record<string, number>;
  readonly averageConfidence: number;
  readonly totalSources: number;
  readonly totalFields: number;
}

export interface ActorOutputRecord {
  readonly inputUrl: string;
  readonly extractedUrl: string;
  readonly scrapedAt: string;
  readonly success: boolean;
  readonly error?: string;
  readonly _extraction?: ExtractionMetaBlock;
  readonly _raw?: unknown;
  readonly [key: string]: unknown;
}

// FIX: these are the heavy/raw fields that were leaking the entire page
// payload (full page HTML, raw network response bodies) into every dataset
// record via `_raw`. A single product's `_raw` blob was hitting ~768KB
// because of this — which is what caused the exported JSON to balloon and
// get truncated mid-export. None of these fields are needed downstream;
// they were only ever useful for interactive debugging.
const RAW_FIELDS_TO_STRIP = ['html', 'networkResponses', 'windowObjects'] as const;

function flattenProduct(product: AliExpressProduct): {
  fields: Record<string, unknown>;
  fieldConfidences: Record<string, number>;
} {
  const fields: Record<string, unknown> = {};
  const fieldConfidences: Record<string, number> = {};

  for (const [key, fieldValue] of Object.entries(product)) {
    if (key === '_raw' || key === '_extractionMeta') {
      continue;
    }

    if (fieldValue === null || fieldValue === undefined) {
      fields[key] = null;
      continue;
    }

    if (isField(fieldValue)) {
      fields[key] = fieldValue.value;
      fieldConfidences[key] = fieldValue.confidence;
      continue;
    }

    fields[key] = fieldValue;
  }

  return { fields, fieldConfidences };
}

// FIX: strip heavy debug-only fields out of _raw before it ever reaches the
// dataset record. Returns undefined if nothing is left worth keeping, so we
// don't attach an empty object.
function sanitizeRaw(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') {
    return raw;
  }

  if (Array.isArray(raw)) {
    return raw.map((entry) => sanitizeRaw(entry));
  }

  const source = raw as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(source)) {
    if ((RAW_FIELDS_TO_STRIP as readonly string[]).includes(key)) {
      continue;
    }
    cleaned[key] = value;
  }

  return cleaned;
}

/**
 * Formats a successful extraction into a flat Apify Dataset record.
 */
export function formatActorOutput(params: {
  readonly inputUrl: string;
  readonly extractedUrl: string;
  readonly extractionResult: ExtractionResult;
  readonly includeRawData?: boolean;
}): ActorOutputRecord {
  const { extractionResult, inputUrl, extractedUrl, includeRawData = false } = params;
  const { product, performance, warnings } = extractionResult;
  const { fields, fieldConfidences } = flattenProduct(product);

  const record: ActorOutputRecord = {
    inputUrl,
    extractedUrl,
    scrapedAt: new Date().toISOString(),
    success: true,
    ...fields,
    _extraction: {
      performance,
      warnings: [...warnings],
      fieldConfidences,
      averageConfidence: product._extractionMeta?.averageConfidence ?? performance.averageConfidence,
      totalSources: product._extractionMeta?.totalSources ?? performance.sources,
      totalFields: product._extractionMeta?.totalFields ?? performance.fields,
    },
  };

  // FIX: _raw is now opt-in via includeRawData (default false), and even
  // when included, heavy fields (full page html, raw network response
  // bodies, window object dumps) are stripped first via sanitizeRaw().
  // Previously `_raw` was attached unconditionally and verbatim whenever
  // the engine produced it, regardless of what the caller actually wanted.
  if (includeRawData && product._raw !== undefined) {
    return { ...record, _raw: sanitizeRaw(product._raw) };
  }

  return record;
}

/**
 * Formats a failed request/extraction into a dataset record.
 */
export function formatActorErrorOutput(params: {
  readonly inputUrl: string;
  readonly extractedUrl?: string;
  readonly error: string;
}): ActorOutputRecord {
  return {
    inputUrl: params.inputUrl,
    extractedUrl: params.extractedUrl ?? params.inputUrl,
    scrapedAt: new Date().toISOString(),
    success: false,
    error: params.error,
  };
}