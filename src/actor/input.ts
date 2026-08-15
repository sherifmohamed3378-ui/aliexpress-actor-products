/**
 * Actor input parsing and validation.
 */

import type { ProxyConfigurationOptions } from 'apify';

export interface StartUrl {
  readonly url: string;
}

export interface Cookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly expires?: number | undefined;
  readonly httpOnly?: boolean | undefined;
  readonly secure?: boolean | undefined;
  readonly sameSite?: 'Strict' | 'Lax' | 'None' | undefined;
}

export interface ActorInput {
  readonly startUrls: readonly StartUrl[];
  readonly cookies?: readonly Cookie[] | undefined;
  readonly country: string;
  readonly currency: string;
  readonly locale: string;
  readonly maxItems: number;
  readonly maxDeliveryDays?: number | undefined;
  readonly confidenceThreshold: number;
  readonly includeRawData: boolean;
  readonly proxyConfiguration?: ProxyConfigurationOptions | undefined;
}

const DEFAULT_MAX_ITEMS = 100;
const DEFAULT_CONFIDENCE_THRESHOLD = 0.3;
// FIX: was 'US'. Every other part of this project (cookies, proxy country
// check in crawler.ts, warehouse selection) assumes a Gulf target. A silent
// 'US' default meant any run missing `country` in its input would set up
// region cookies and proxy targeting inconsistent with the rest of the stack.
const DEFAULT_COUNTRY = 'SA';
const DEFAULT_CURRENCY = 'SAR';
const DEFAULT_LOCALE = 'en_US';

// FIX: strict ISO shape checks. Without these, a value like "Saudi Arabia" or
// "sa " passed uppercase-trimmed straight through, which then silently broke
// the proxyInfo.username country match in crawler.ts (every session looked
// like a mismatch and got retired for no real reason).
const ISO_COUNTRY_RE = /^[A-Z]{2}$/;
const ISO_CURRENCY_RE = /^[A-Z]{3}$/;

const DEFAULT_START_URLS: readonly StartUrl[] = [
  { url: 'https://www.aliexpress.com/item/1005006000000000.html' },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseStartUrls(raw: unknown): readonly StartUrl[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_START_URLS;
  }

  const urls: StartUrl[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim().length > 0) {
      urls.push({ url: item.trim() });
      continue;
    }
    if (isRecord(item) && typeof item.url === 'string' && item.url.trim().length > 0) {
      urls.push({ url: item.url.trim() });
    }
  }

  return urls.length > 0 ? urls : DEFAULT_START_URLS;
}

function parseCookies(raw: unknown): readonly Cookie[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined;
  }

  const cookies: Cookie[] = [];
  for (const item of raw) {
    if (
      isRecord(item) &&
      typeof item.name === 'string' &&
      typeof item.value === 'string' &&
      typeof item.domain === 'string' &&
      typeof item.path === 'string'
    ) {
     const cookie: Cookie = {
  name: item.name,
  value: item.value,
  domain: item.domain,
  path: item.path,
  ...(typeof item.expires === 'number' ? { expires: item.expires } : {}),
  ...(typeof item.httpOnly === 'boolean' ? { httpOnly: item.httpOnly } : {}),
  ...(typeof item.secure === 'boolean' ? { secure: item.secure } : {}),
  ...(item.sameSite === 'Strict' ||
  item.sameSite === 'Lax' ||
  item.sameSite === 'None'
    ? { sameSite: item.sameSite }
    : {}),
};
      cookies.push(cookie);
    }
  }

  return cookies.length > 0 ? cookies : undefined;
}

// FIX: reject anything that isn't a real 2-letter ISO country code instead of
// accepting any non-empty string uppercased.
function parseCountry(raw: unknown): string {
  if (typeof raw === 'string') {
    const v = raw.trim().toUpperCase();
    if (ISO_COUNTRY_RE.test(v)) {
      return v;
    }
  }
  return DEFAULT_COUNTRY;
}

// FIX: reject anything that isn't a real 3-letter ISO currency code instead
// of accepting any non-empty string uppercased.
function parseCurrency(raw: unknown): string {
  if (typeof raw === 'string') {
    const v = raw.trim().toUpperCase();
    if (ISO_CURRENCY_RE.test(v)) {
      return v;
    }
  }
  return DEFAULT_CURRENCY;
}

function parseLocale(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return DEFAULT_LOCALE;
}

function parseMaxItems(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_MAX_ITEMS;
  }
  return Math.min(10000, Math.max(1, Math.floor(raw)));
}

function parseMaxDeliveryDays(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return undefined;
  }
  return Math.max(1, Math.floor(raw));
}

function parseConfidenceThreshold(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_CONFIDENCE_THRESHOLD;
  }
  return Math.min(1, Math.max(0, raw));
}

function parseIncludeRawData(raw: unknown): boolean {
  return raw === true;
}

// FIX: previously accepted ANY object as-is and cast it to
// ProxyConfigurationOptions with no shape validation — a typo'd field like
// `{ foo: 'bar' }` would pass parsing silently and only blow up later at
// Actor.createProxyConfiguration() runtime, far from where the mistake was
// made. Now only known, correctly-typed fields are carried through.
function parseProxyConfiguration(raw: unknown): ProxyConfigurationOptions | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }

  const result: Record<string, unknown> = {};

  // FIX: accept both the current SDK field names (groups/countryCode) and
  // the legacy v1 names (apifyProxyGroups/apifyProxyCountry). Old input
  // JSON silently dropped these fields entirely instead of erroring, which
  // meant proxy targeting quietly fell back to platform defaults with zero
  // indication anything was wrong. Legacy names now win only if the current
  // name isn't present, and a warning is logged either way.
  const rawGroups = raw.groups ?? raw.apifyProxyGroups;
  if (Array.isArray(rawGroups) && rawGroups.every((g) => typeof g === 'string')) {
    result.groups = rawGroups;
    if (raw.groups === undefined && raw.apifyProxyGroups !== undefined) {
      console.warn('[input] proxyConfiguration.apifyProxyGroups is deprecated — use "groups" instead.');
    }
  }

  const rawCountry = raw.countryCode ?? raw.apifyProxyCountry;
  if (typeof rawCountry === 'string' && ISO_COUNTRY_RE.test(rawCountry.trim().toUpperCase())) {
    result.countryCode = rawCountry.trim().toUpperCase();
    if (raw.countryCode === undefined && raw.apifyProxyCountry !== undefined) {
      console.warn('[input] proxyConfiguration.apifyProxyCountry is deprecated — use "countryCode" instead.');
    }
  }

  if (typeof raw.useApifyProxy === 'boolean') {
    result.useApifyProxy = raw.useApifyProxy;
  }

  if (Array.isArray(raw.proxyUrls) && raw.proxyUrls.every((u) => typeof u === 'string')) {
    result.proxyUrls = raw.proxyUrls;
  }

  // Warn on any leftover keys that match neither current nor legacy names —
  // catches genuine typos instead of silently dropping them.
  const knownKeys = ['groups', 'countryCode', 'useApifyProxy', 'proxyUrls', 'apifyProxyGroups', 'apifyProxyCountry'];
  const unknownKeys = Object.keys(raw).filter((k) => !knownKeys.includes(k));
  if (unknownKeys.length > 0) {
    console.warn(`[input] Ignoring unrecognized proxyConfiguration keys: ${unknownKeys.join(', ')}`);
  }

  return Object.keys(result).length > 0 ? (result as ProxyConfigurationOptions) : undefined;
}

/**
 * Parses and validates Actor input from Apify platform or local runs.
 */
export function parseActorInput(raw: unknown): ActorInput {
  const input = isRecord(raw) ? raw : {};

  const cookies = parseCookies(input.cookies);

  const base: ActorInput = {
    startUrls: parseStartUrls(input.startUrls),
    country: parseCountry(input.country),
    currency: parseCurrency(input.currency),
    locale: parseLocale(input.locale),
    maxItems: parseMaxItems(input.maxItems),
    maxDeliveryDays: parseMaxDeliveryDays(input.maxDeliveryDays),
    confidenceThreshold: parseConfidenceThreshold(input.confidenceThreshold),
    includeRawData: parseIncludeRawData(input.includeRawData),
  };

 const proxyConfiguration = parseProxyConfiguration(input.proxyConfiguration);

const result: ActorInput = {
  ...base,
  ...(cookies !== undefined ? { cookies } : {}),
  ...(proxyConfiguration !== undefined ? { proxyConfiguration } : {}),
};

return result;
}