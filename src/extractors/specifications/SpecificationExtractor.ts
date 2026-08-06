/**
 * SpecificationExtractor.ts
 * Extracts product specifications, attributes, dimensions, etc.
 * Enterprise-grade with strict UI-label and placeholder denylisting.
 *
 * @module extractors/specifications
 */

import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { TextNormalizer } from '../../normalizers/TextNormalizer.js';
import { isArray, isObject } from '../../utils/TypeGuards.js';

import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { SpecificationValue } from '../../types/product/Product.js';

// 🛑 قائمة التسميات والقيم الوهمية الممنوعة للـ Specifications / Dimensions / Weight
const SPEC_PLACEHOLDERS = new Set([
  'size chart',
  'shipping',
  'certified original',
  'certified',
  'size',
  'weight',
  'dimensions',
  'n/a',
  'none',
  'null',
  'undefined',
  '1.0',
  '1.00',
  '0.0',
  '0.00',
  'name',
  'value',
]);

function isPlaceholderValue(val: string): boolean {
  return SPEC_PLACEHOLDERS.has(val.trim().toLowerCase());
}

// FIX: dimensions/weight extractors previously only rejected an exact-match
// denylist (e.g. literal "weight", "n/a"), which let through anything that
// simply wasn't one of those exact strings — including a raw product/SKU id
// like "1005012655644517" (14 digits, no unit) or a tracking query string
// like "gps-id=pcDetailTopMoreOtherSeller&scm=...". Neither of those is a
// plausible dimension or weight value, so validate the *shape* of the content
// instead of only denylisting known-bad strings.

// A query-string / URL-fragment leaked from a nearby link.
function looksLikeQueryString(val: string): boolean {
  return val.includes('=') && (val.includes('&') || val.includes('%'));
}

// A bare long digit string (product id, sku id, timestamp) with no unit —
// real dimensions/weights always carry a unit or an "x" separator.
function looksLikeBareId(val: string): boolean {
  return /^\d{6,}$/.test(val.trim());
}

// FIX: the unit regex previously matched a bare "m" with only a trailing \b,
// which also matches the LAST LETTER of any word ending in "m" — e.g.
// "Custom Size" was wrongly accepted because "Custom" ends in "m" followed by
// a space (a valid \b). Require a digit immediately preceding the unit so it
// can only match an actual measurement like "10cm" or "5 m", never a
// coincidental word ending.
const DIMENSION_UNIT_RE = /\d\s*(cm|mm|inch|inches|in|m)\b|\d\s*["']/i;
const DIMENSION_SEPARATOR_RE = /\d+(\.\d+)?\s*[x×*]\s*\d+(\.\d+)?/i;

// FIX: "Custom Size" is a known AliExpress UI placeholder (shown when the
// product has no fixed dimensions), not an actual measurement. Guard against
// it explicitly as a recurring, named value.
const DIMENSION_PLACEHOLDER_PHRASES = new Set(['custom size', 'custom', 'various sizes', 'see size chart']);

function isPlausibleDimensions(val: string): boolean {
  if (looksLikeQueryString(val) || looksLikeBareId(val)) return false;
  if (DIMENSION_PLACEHOLDER_PHRASES.has(val.trim().toLowerCase())) return false;
  // Real dimensions are either "L x W x H unit" or contain a recognizable unit.
  return DIMENSION_SEPARATOR_RE.test(val) || DIMENSION_UNIT_RE.test(val);
}

// FIX: same bare-letter-unit bug as dimensions — a lone "g" matches the tail
// of unrelated words like "long" or "packaging". Require the digit to
// directly precede the unit.
const WEIGHT_UNIT_RE = /\d\s*(kg|g|gram|grams|lb|lbs|oz|ounce|ounces)\b/i;

function isPlausibleWeight(val: string): boolean {
  if (looksLikeQueryString(val) || looksLikeBareId(val)) return false;
  return WEIGHT_UNIT_RE.test(val);
}

function parseSpecArray(value: unknown): SpecificationValue[] | null {
  let arr: unknown[] = [];
  if (isArray(value)) arr = value as unknown[];
  else if (isObject(value)) {
    const o = value as Record<string, unknown>;
    if (isArray(o['specs'])) arr = o['specs'] as unknown[];
    else if (isArray(o['attributes'])) arr = o['attributes'] as unknown[];
    else if (isArray(o['list'])) arr = o['list'] as unknown[];
    else if (isArray(o['properties'])) arr = o['properties'] as unknown[];
    // FIX: AliExpress's real product-property module (PRODUCT_PROP_PC) holds
    // its array under 'outerProps' or 'showedProps' — neither was checked
    // here, so a PRODUCT_PROP_PC-shaped object (which doesn't have .specs/
    // .attributes/.list/.properties) fell straight through to `return null`
    // even when the signal itself matched correctly.
    // FIX: AliExpress's PRODUCT_PROP_PC typically carries BOTH 'outerProps'
    // (a short highlight subset shown by default) AND 'showedProps' (the
    // full table, including rows only visible behind "show more") at the
    // same time. The previous if/else-if chain always took 'outerProps'
    // first and never even looked at 'showedProps' once outerProps matched
    // isArray() — silently dropping every row that only exists behind
    // "show more" (e.g. model number, power source, package contents).
    // Take whichever of the two is longer instead of hard-coding a
    // preference, since "more complete" is what actually matters here, not
    // which key happened to be checked first.
    else if (isArray(o['outerProps']) || isArray(o['showedProps'])) {
      const outer = isArray(o['outerProps']) ? (o['outerProps'] as unknown[]) : [];
      const showed = isArray(o['showedProps']) ? (o['showedProps'] as unknown[]) : [];
      arr = showed.length >= outer.length ? showed : outer;
    }
    else return null;
  } else return null;

  const result: SpecificationValue[] = arr
    .map(item => {
      if (isObject(item)) {
        const o = item as Record<string, unknown>;
        // FIX: AliExpress's actual per-item field names are attrName/
        // attrValue (e.g. {"attrName": "المادة الرئيسية", "attrValue":
        // "plastic"}) — not name/key/title/propName or value/val/propValue.
        // None of the previous candidates ever matched a real AliExpress
        // product, so every item silently resolved to null and the whole
        // array came back empty.
        const name = TextNormalizer.normalize(o['name'] ?? o['key'] ?? o['title'] ?? o['propName'] ?? o['attrName']);
        const val = TextNormalizer.normalize(o['value'] ?? o['val'] ?? o['propValue'] ?? o['attrValue']);
        if (!name || !val) return null;
        if (isPlaceholderValue(name) || isPlaceholderValue(val)) return null;
        return { name, value: val };
      }
      return null;
    })
    .filter(Boolean) as SpecificationValue[];

  return result.length > 0 ? result : null;
}

// FIX: strip HTML tags (and their attributes) BEFORE splitting on commas/semicolons.
function stripHtmlTags(value: string): string {
  return value.replace(/<[^>]*>/g, ' ');
}

export class SpecificationsExtractor extends BaseExtractor<readonly SpecificationValue[]> {
  override readonly id: string = 'specifications';
  // FIX: added 'outerProps' / 'showedProps' / 'PRODUCT_PROP_PC' — the actual
  // container keys AliExpress uses. None of the previous signals
  // ('specifications', 'specs', 'productSpecs', 'propertyList') ever appear
  // on a real AliExpress page, so this extractor never matched anything.
  override readonly signals = [
    'specifications',
    'specs',
    'productSpecs',
    'propertyList',
    'outerProps',
    'showedProps',
    'PRODUCT_PROP_PC',
  ] as const;

  protected override parseEntry(entry: FoundEntry): readonly SpecificationValue[] | null {
    return parseSpecArray(entry.value);
  }
}

export class AttributesExtractor extends BaseExtractor<readonly SpecificationValue[]> {
  override readonly id: string = 'attributes';
  // FIX: same signal gap as SpecificationsExtractor above. Note that on
  // AliExpress, "specifications" and "attributes" are NOT distinct data
  // sources — both come from PRODUCT_PROP_PC. If you need these two output
  // fields to actually differ, split by attrName content (e.g. Origin/Brand
  // vs. Material/Feature) rather than by source, since the source is shared.
  override readonly signals = [
    'attributes',
    'attrs',
    'productAttributes',
    'propertyList',
    'outerProps',
    'showedProps',
    'PRODUCT_PROP_PC',
  ] as const;

  protected override parseEntry(entry: FoundEntry): readonly SpecificationValue[] | null {
    return parseSpecArray(entry.value);
  }
}

export class PackageContentsExtractor extends BaseExtractor<readonly string[]> {
  override readonly id: string = 'packageContents';
  override readonly signals = ['packageContents', 'packageList', 'included', 'boxContents'] as const;

  protected override parseEntry(entry: FoundEntry): readonly string[] | null {
    if (isArray(entry.value)) {
      return (entry.value as unknown[])
        .map(v => stripHtmlTags(String(v)).trim())
        .filter(v => Boolean(v) && !isPlaceholderValue(v));
    }
    if (typeof entry.value === 'string') {
      const cleaned = stripHtmlTags(entry.value);
      return cleaned
        .split(/[,;]\s*/)
        .map(s => s.trim())
        .filter(s => Boolean(s) && !isPlaceholderValue(s));
    }
    return null;
  }
}

export class DimensionsExtractor extends BaseExtractor<string> {
  override readonly id: string = 'dimensions';
  override readonly signals = ['dimensions', 'size', 'productDimensions', 'packageDimensions'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    const norm = TextNormalizer.normalize(entry.value);
    if (!norm || isPlaceholderValue(norm)) return null;
    if (!isPlausibleDimensions(norm)) return null;
    return norm;
  }
}

export class WeightExtractor extends BaseExtractor<string> {
  override readonly id: string = 'weight';
  override readonly signals = ['weight', 'productWeight', 'packageWeight', 'shippingWeight'] as const;

  protected override parseEntry(entry: FoundEntry): string | null {
    const norm = TextNormalizer.normalize(entry.value);
    if (!norm || isPlaceholderValue(norm)) return null;
    if (!isPlausibleWeight(norm)) return null;
    return norm;
  }
}