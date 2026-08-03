// 🟢 السطر الأول المعدل: شلنا كلمة type من قبل SourceType
import { SOURCE_CONFIDENCE_WEIGHTS, CONFIDENCE_ADJUSTMENTS, SourceType } from '../../../constants/ConfidenceWeights.js';
import { CROSS_PRODUCT_EXCLUSION_PATTERNS } from '../../../constants/SignalKeys.js';
import { clampConfidence } from '../../../types/common/Confidence.js';
import { logger } from '../../../utils/Logger.js';

import type { FoundEntry } from '../../../types/discovery/DiscoveryTypes.js';

export interface ConfidenceInput {
  readonly sourceType: SourceType;
  readonly path: string;
  readonly key: string;
  readonly matchedSignal: string;
  readonly value: unknown;
  readonly depth: number;
  readonly hasAlternatives: boolean;
  readonly validationPassed: boolean;
}

export interface MergableConfidenceItem {
  readonly score: number;
  readonly sourceType: SourceType;
}

export class ConfidenceCalculator {
  private readonly log = logger.child('ConfidenceCalculator');

  calculate(input: ConfidenceInput): { final: number; breakdown: { reason: string; delta: number }[] } {
    const isCrossProduct = CROSS_PRODUCT_EXCLUSION_PATTERNS.some(
      (pattern) => pattern.test(input.path) || pattern.test(input.key)
    );
    if (isCrossProduct) {
      this.log.debug('Entry excluded — belongs to a different product (recommendation/similar module)', {
        key: input.key,
        path: input.path.slice(0, 150),
      });
      return { final: 0, breakdown: [{ reason: 'CROSS_PRODUCT_EXCLUSION', delta: -1 }] };
    }

    const baseConfig = SOURCE_CONFIDENCE_WEIGHTS[input.sourceType];
    const base = baseConfig?.baseWeight ?? 0.5;

    const adjustments: { reason: string; delta: number }[] = [];

    if (input.key.toLowerCase() === input.matchedSignal.toLowerCase()) {
      adjustments.push({ reason: 'EXACT_KEY_MATCH', delta: CONFIDENCE_ADJUSTMENTS.EXACT_KEY_MATCH });
    }

    if (input.depth > 5) {
      const penalty = (input.depth - 5) * CONFIDENCE_ADJUSTMENTS.PATH_DEPTH_PENALTY_PER_LEVEL;
      adjustments.push({ reason: `DEPTH_PENALTY_${input.depth}`, delta: penalty });
    }

    if (input.validationPassed) {
      adjustments.push({ reason: 'VALUE_FORMAT_VALID', delta: CONFIDENCE_ADJUSTMENTS.VALUE_FORMAT_VALID });
    } else {
      adjustments.push({ reason: 'VALUE_FORMAT_INVALID', delta: CONFIDENCE_ADJUSTMENTS.VALUE_FORMAT_INVALID });
    }

    if (input.path.length > 150) {
      adjustments.push({ reason: 'LONG_TRAVERSAL', delta: CONFIDENCE_ADJUSTMENTS.LONG_TRAVERSAL });
    }

    const finalRaw = base + adjustments.reduce((acc, cur) => acc + cur.delta, 0);
    const final = clampConfidence(finalRaw);

    this.log.debug(`Confidence calc`, {
      source: input.sourceType,
      base,
      adjustments,
      final,
      path: input.path.slice(0, 100),
    });

    return { final, breakdown: adjustments };
  }

  calculateForEntry(entry: FoundEntry, matchedSignal: string, validationPassed: boolean): number {
    const input: ConfidenceInput = {
      sourceType: entry.source.type,
      path: entry.path,
      key: entry.key,
      matchedSignal,
      value: entry.value,
      depth: entry.depth,
      hasAlternatives: false,
      validationPassed,
    };

    return this.calculate(input).final;
  }

  // 🟢 FIX (Item 9): الـ Boost يمنح فقط إذا جاءت القيم المطابقة من مصادر مختلفة فعلياً (Distinct SourceTypes)
  mergeConfidences(confidences: readonly (number | MergableConfidenceItem)[]): number {
    if (confidences.length === 0) return 0;

    const items: MergableConfidenceItem[] = confidences.map(c => 
      typeof c === 'number' ? { score: c, sourceType: SourceType.HEURISTIC } : c
    );

    if (items.length === 1) return items[0]?.score ?? 0;

    const scores = items.map(i => i.score);
    const max = Math.max(...scores);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;

    // فحص الاستقلالية الفعليه للمصادر
    const uniqueSourceTypes = new Set(items.map(i => i.sourceType));
    const isTrulyIndependent = uniqueSourceTypes.size > 1;

    const boost = isTrulyIndependent ? CONFIDENCE_ADJUSTMENTS.MULTIPLE_SOURCES_AGREE : 0;

    return clampConfidence(max * 0.7 + avg * 0.3 + boost);
  }
}