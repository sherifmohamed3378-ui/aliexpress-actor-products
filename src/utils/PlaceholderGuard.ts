/**
 * PlaceholderGuard.ts
 * Rejects junk values that AliExpress's own page data can legitimately contain in fields
 * that end up mapped to the wrong meaning — skeleton/placeholder text (e.g. "Name",
 * "Store info"), internal tracking-parameter fragments from nearby links (e.g.
 * "gps-id=pcDetailTopMoreOtherSeller&scm=..."), and bare numeric IDs belonging to a
 * DIFFERENT product (e.g. from a "recommended items" module) that leak into descriptive
 * text fields like description/dimensions/weight.
 *
 * This is intentionally NOT tied to one collector — the same junk can arrive from DOM
 * microdata, window objects, or hydration state, so filtering happens at the value level
 * and is reused across extractors.
 */

// Exact-match known skeleton/placeholder labels observed in real output.
const KNOWN_PLACEHOLDER_VALUES = new Set<string>(
  [
    'name',
    'store no.',
    'store no',
    'store info',
    'business info',
    'n/a',
    '-',
    'size chart',
    'shipping',
    'certified original',
    'value',
    'label',
    '1.0',
    '1.00',
    '0.0',
    '0.00',
  ].map(v => v.toLowerCase())
);

// Internal AliExpress tracking/analytics parameter fragments that sometimes get picked up
// from a nearby link's query string instead of the actual field value.
const TRACKING_PARAM_PATTERN = /gps-id=|(?:^|[?&])scm(?:_id)?=|pvid=|algo_pvid|utparam-url|aem_p4p_detail/i;

// A bare numeric string of 6+ digits is almost always a productId/skuId/storeId belonging
// to something else on the page (often a recommendation widget), not real descriptive
// content — real dimensions/weights/descriptions always include units or words.
const BARE_NUMERIC_ID_PATTERN = /^\d{6,}$/;

export class PlaceholderGuard {
  static isKnownPlaceholder(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    return KNOWN_PLACEHOLDER_VALUES.has(value.trim().toLowerCase());
  }

  static isTrackingParamFragment(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    return TRACKING_PARAM_PATTERN.test(value);
  }

  static isBareNumericId(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    return BARE_NUMERIC_ID_PATTERN.test(value.trim());
  }

  /** Combined check — true if the value is junk for ANY of the reasons above. */
  static isJunkValue(value: unknown): boolean {
    return (
      this.isKnownPlaceholder(value) ||
      this.isTrackingParamFragment(value) ||
      this.isBareNumericId(value)
    );
  }
}
