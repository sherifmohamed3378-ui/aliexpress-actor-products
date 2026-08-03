/**
 * BaseExtractor.ts
 * Base class for all domain extractors with built-in signal matching,
 * scoping, and data validation rules.
 */

import { logger } from '../../utils/Logger.js';
import type { ExtractionContext } from './ExtractionContext.js';
import type { Field } from '../../types/common/Field.js';
import type { FoundEntry, RawDataSource } from '../../types/discovery/DiscoveryTypes.js';
import type { IExtractor } from './IExtractor.js';

// FIX: AliExpress nests real product data inside arrays at several points —
// most importantly SHIPPING.deliveryLayoutInfo[0].bizData, which holds the
// actual shipping cost, delivery-day range, and ETA dates. flattenObject
// previously refused to recurse into ANY array (`!Array.isArray(value)`
// guard), so anything living inside an array element — bizData and all of
// its children — could never appear as a FoundEntry at all. No signal name,
// however correct, could ever match data the flattener never visited.
//
// Recursing into every array unconditionally risks exploding entry counts on
// large lists (e.g. RECOMMEND_PC-style widgets with dozens of recommended
// items, each carrying a full nested product payload). Cap how many elements
// of any one array get traversed — real per-product structures like
// deliveryLayoutInfo or ratingBreakdown lists are tiny (a handful of items),
// so a small cap costs nothing there while bounding worst-case blowup on
// large recommendation arrays.
const MAX_ARRAY_ELEMENTS_TO_TRAVERSE = 10;

export abstract class BaseExtractor<T = unknown> implements IExtractor<T> {
  abstract readonly id: string;
  abstract readonly signals: readonly string[];
  readonly pathPrefix?: string;

  private readonly extractorLog = logger.child(`BaseExtractor:${this.constructor.name}`);

  // ✅ ADD: extractMany required by IExtractor
  public async extractMany(context: ExtractionContext): Promise<Field<T>[]> {
    const single = await this.extract(context);
    return single ? [single] : [];
  }

  // ✅ FIX: Recursive signal checking for nested data (now array-aware — see
  // hasSignalInData below)
  public canExtract(context: ExtractionContext): boolean {
    const sources = context.discovery?.sources ?? [];
    for (const source of sources) {
      if (source.data && typeof source.data === 'object') {
        for (const signal of this.signals) {
          if (this.hasSignalInData(source.data, signal)) return true;
        }
      }
    }
    return false;
  }

  // ✅ ADD: Recursive helper to find signals in nested objects
  // FIX: this already recursed into arrays correctly (the `Array.isArray`
  // branch below existed here all along) — canExtract() was never the
  // problem. The bug was specifically in flattenObject(), which is what
  // extract() actually uses to build the candidate list. canExtract() and
  // extract() were inconsistent with each other: canExtract() could
  // correctly report "yes, this signal exists somewhere, including inside
  // arrays" while extract() itself was structurally unable to ever reach
  // that same data. Fixing flattenObject() below brings the two back in
  // sync.
  private hasSignalInData(data: unknown, signal: string): boolean {
    if (data === null || typeof data !== 'object') return false;
    const record = data as Record<string, unknown>;
    if (signal in record) return true;
    for (const value of Object.values(record)) {
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        if (this.hasSignalInData(value, signal)) return true;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          if (this.hasSignalInData(item, signal)) return true;
        }
      }
    }
    return false;
  }

  public validate(value: T): boolean {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (typeof value === 'number') return !Number.isNaN(value) && Number.isFinite(value) && value > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0;
    return true;
  }

  public findMatchedSignal(key: string): string | null {
    if (!key) return null;
    const cleanKey = key.trim().toLowerCase();

    for (const signal of this.signals) {
      const cleanSignal = signal.trim().toLowerCase();
      if (cleanKey === cleanSignal) return signal;

      const pattern = new RegExp(`(?:^|_|\\b)${this.escapeRegex(cleanSignal)}(?:$|_|\\b)`, 'i');
      if (pattern.test(cleanKey)) return signal;
    }
    return null;
  }

  public isInScope(entryPath: string): boolean {
    if (!this.pathPrefix) return true;
    return entryPath.startsWith(this.pathPrefix) || entryPath.includes(`.${this.pathPrefix}`);
  }

  // ✅ FIX: async to match IExtractor
  public async extract(context: ExtractionContext): Promise<Field<T> | null> {
    const sources = context.discovery?.sources ?? [];

    for (const source of sources) {
      if (!source.data || typeof source.data !== 'object') continue;

      const entries = this.flattenObject(source.data as Record<string, unknown>, '', source, 0);

      for (const entry of entries) {
        if (!this.isInScope(entry.path)) continue;

        const matchedSignal = this.findMatchedSignal(entry.key);
        if (!matchedSignal) continue;

        try {
          const parsedValue = this.parseEntry(entry);
          if (parsedValue === null || parsedValue === undefined) continue;

          const isValid = this.validate(parsedValue);
          if (!isValid) continue;

          return this.buildField(parsedValue, matchedSignal, entry, source);
        } catch (error) {
          this.extractorLog.error(`Failed during parsing in ${this.id}`, { error, key: entry.key, path: entry.path });
          continue;
        }
      }
    }

    return null;
  }

  // ✅ FIX: Added depth parameter
  // FIX: now recurses into arrays too (each element gets its own indexed
  // path segment, e.g. "SHIPPING.deliveryLayoutInfo.0.bizData"), capped at
  // MAX_ARRAY_ELEMENTS_TO_TRAVERSE per array to bound cost on large lists.
  // Previously any array value was recorded as a single leaf entry and never
  // opened — data nested inside array elements (deliveryLayoutInfo[0].bizData
  // and everything under it: displayAmount, deliveryDayMin/Max,
  // displayEtaMinDate/MaxDate, shippingFee, company...) was structurally
  // invisible to every extractor regardless of its signal list.
  private flattenObject(obj: Record<string, unknown>, prefix: string, source: RawDataSource, depth: number): FoundEntry[] {
    const entries: FoundEntry[] = [];

    for (const [key, value] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${key}` : key;

      entries.push({
        key,
        path,
        value,
        source,
        depth,
      });

      if (value !== null && typeof value === 'object') {
        if (Array.isArray(value)) {
          const limit = Math.min(value.length, MAX_ARRAY_ELEMENTS_TO_TRAVERSE);
          for (let i = 0; i < limit; i++) {
            const item = value[i];
            if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
              entries.push(...this.flattenObject(item as Record<string, unknown>, `${path}.${i}`, source, depth + 1));
            }
            // Arrays-of-arrays (e.g. [[...]]) are rare in this data and are
            // intentionally not unwrapped further to avoid unbounded depth.
          }
        } else {
          entries.push(...this.flattenObject(value as Record<string, unknown>, path, source, depth + 1));
        }
      }
    }

    return entries;
  }

  // ✅ FIX: Proper SourceMetadata + ExtractionMetadata
  private buildField(value: T, matchedSignal: string, entry: FoundEntry, source: RawDataSource): Field<T> {
    return {
      name: this.id,
      value,
      confidence: 0.8,
      source: {
        name: this.constructor.name,
        sourceType: source.type,
        sourceKey: `${source.id}:${entry.path}`,
        path: entry.path,
        collectorId: source.collectorId ?? 'unknown',
        timestamp: source.timestamp ?? Date.now(),
        confidence: 0.8,
      } as any,
      sourceKey: `${source.id}:${entry.path}`,
      metadata: {
        extractionTimeMs: 0,
        traversalDepth: entry.depth,
        alternativesConsidered: 0,
        normalizationApplied: false,
        validationPassed: true,
        matchedSignal,
        path: entry.path,
      } as any,
    } as Field<T>;
  }

  protected abstract parseEntry(entry: FoundEntry): T | null;

  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}