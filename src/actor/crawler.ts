/**
 * PlaywrightCrawler setup for AliExpress product pages & category crawlers with Anti-Bot bypass.
 */
import { Actor } from 'apify';
import { normalizeAliExpressUrl } from '../utils/urlNormalizer.js';
import { PlaywrightCrawler } from 'crawlee';
import type { ProxyConfiguration } from 'crawlee';
import { chromium as patchrightChromium } from 'patchright';
// FIX: migrated the browser launcher from 'playwright' to 'patchright' — a
// drop-in fork that patches the Chromium binary at build time to remove the
// CDP leak (Runtime.enable) and internal headless/automation markers that
// Crawlee's useFingerprints (JS-layer patching) doesn't touch.
//
// FIX (TS2322 round 2): patchright and playwright are runtime-compatible
// (same API surface) but TypeScript treats their exported types as two
// distinct, structurally-incompatible types — especially under
// exactOptionalPropertyTypes, which turns even minor optional-property
// differences into hard errors. Crawlee's PlaywrightCrawler is itself typed
// against 'playwright' (it depends on playwright-core internally), so every
// Page/Response/ElementHandle Crawlee hands to preNavigationHooks/
// requestHandler is a playwright-core type at the type level — those
// annotations elsewhere in this file correctly stay `import('playwright').Page`
// etc. The ONLY place patchright's own type actually needs to appear is the
// `launcher` field passed into Crawlee's launchContext below, since that's
// the literal value patchright supplies. Cast it there — and only there —
// rather than trying to make the two packages' types agree everywhere,
// since they really are two different (if behaviorally-identical) type
// definitions.
const chromium = patchrightChromium as unknown as typeof import('playwright').chromium;
import type { ProductExtractionEngine } from '../core/ProductExtractionEngine.js';
import { logger } from '../utils/Logger.js';
import type { ActorInput } from './input.js';
import { formatActorErrorOutput, formatActorOutput } from './output.js';

const log = logger.child('actor.crawler');

export interface ProductCrawlerOptions {
  readonly engine: ProductExtractionEngine;
  readonly input: ActorInput;
  readonly proxyConfiguration?: ProxyConfiguration;
  readonly pushData: (record: Record<string, unknown>) => Promise<void>;
}

const randomDelay = (min: number, max: number) =>
  new Promise((resolve) => setTimeout(resolve, Math.floor(Math.random() * (max - min + 1)) + min));

function extractProductIdFromUrl(url: string): string | null {
  const match = url.match(/\/item\/(\d+)(?:\.html)?/);
  return match?.[1] ?? null;
}

// H6: parse a numeric amount out of a value that may be a number, a string with
// Arabic-Indic digits (common on ar_SA/SAR pages), thousands/decimal separators,
// or arbitrary currency text. Returns null when nothing parseable is found.
function parseNumericAmount(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string') return null;
  let s = value.trim();
  if (!s) return null;

  // Arabic-Indic digits (U+0660–U+0669) and Extended Arabic-Indic (U+06F0–U+06F9)
  s = s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));

  // Arabic decimal separator '٫' (U+066B) -> '.', Arabic thousands '٬' (U+066C) -> ','
  s = s.replace(/\u066B/g, '.').replace(/\u066C/g, ',');

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  if (hasDot && hasComma) {
    // The last separator is the decimal one (e.g. "1,299.00" or "1.299,00").
    if (s.lastIndexOf('.') > s.lastIndexOf(',')) {
      s = s.replace(/,/g, '');
    } else {
      s = s.replace(/\./g, '').replace(/,/g, '.');
    }
  } else if (hasComma) {
    // Only commas present: treat as thousands separators (US style).
    s = s.replace(/,/g, '');
  }

  const match = s.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

// FIX: MTOP responses come back as JSONP when the request URL includes
// type=originaljsonp&callback=mtopjsonpN (visible in the captured network
// request URL). A raw JSONP body looks like `mtopjsonp1({...});` — calling
// JSON.parse() directly on that throws immediately, because of the callback
// wrapper and trailing semicolon. That parse failure was being swallowed by
// an empty `catch {}` block, which is why store name / shipping data parsed
// from these responses silently fell back to placeholder values even though
// the real data (e.g. SHOP_CARD_PC.storeName) was present in the response
// body the whole time. This strips the callback wrapper when present and
// falls back to parsing the body as-is when it's already plain JSON.
function parseJsonpOrJson(body: string): unknown {
  const jsonpMatch = body.match(/^\s*[\w$]+\((.*)\)\s*;?\s*$/s);
  const jsonText = jsonpMatch?.[1] ?? body;
  return JSON.parse(jsonText);
}

// FIX: removed VIEWPORT_SIZES and USER_AGENTS pools. browserPoolOptions.useFingerprints
// (below) already generates a single, internally-consistent fingerprint per browser
// context — User-Agent, viewport, WebGL vendor/renderer, canvas noise, fonts, and
// navigator.platform are all derived together so they agree with each other. Picking
// a viewport from one random list and a User-Agent from a separate, unrelated list
// on every navigation produced fingerprints that contradicted themselves (e.g. a
// Windows Chrome 126 UA paired with a viewport/GPU signature the fingerprint
// generator associated with a different browser/OS). Advanced anti-bot systems —
// including AliExpress's own ("baxia"/"_____tmd_____", visible in your run logs) —
// specifically check for this kind of internal inconsistency as a bot signal.
// Removing the manual overrides lets the single fingerprint source of truth stand,
// and — since it's generated once per browser context / session rather than
// re-randomized on every navigation — it also fixes a second problem: session
// cookies (persisted via persistCookiesPerSession) staying tied to one identity
// across retries instead of the identity randomly changing underneath them.

async function humanizePage(page: import('playwright').Page): Promise<void> {
  try {
    const startX = 200 + Math.random() * 400;
    const startY = 150 + Math.random() * 300;
    await page.mouse.move(startX, startY, { steps: 15 });
    await randomDelay(2000, 4000);

    const scrollSegments = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < scrollSegments; i++) {
      const scrollDistance = 400 + Math.random() * 400;
      const scrollDuration = 800 + Math.random() * 600;

      await page.evaluate(
        ({ distance, duration }) => {
          return new Promise((resolve) => {
            const start = performance.now();
            const startY = window.scrollY;
            const animate = (currentTime: number) => {
              const elapsed = currentTime - start;
              const progress = Math.min(elapsed / duration, 1);
              const ease = progress < 0.5
                ? 2 * progress * progress
                : 1 - Math.pow(-2 * progress + 2, 2) / 2;
              window.scrollTo(0, startY + distance * ease);
              if (progress < 1) {
                requestAnimationFrame(animate);
              } else {
                resolve(true);
              }
            };
            requestAnimationFrame(animate);
          });
        },
        { distance: scrollDistance, duration: scrollDuration }
      );

      await randomDelay(1500, 3000);
      const moveX = 300 + Math.random() * 500;
      const moveY = 200 + Math.random() * 400;
      await page.mouse.move(moveX, moveY, { steps: 20 });
    }

    if (Math.random() > 0.5) {
      await page.evaluate(() => window.scrollBy(0, -300));
      await randomDelay(1000, 2000);
    }

    await page.mouse.move(500 + Math.random() * 300, 400 + Math.random() * 200, { steps: 10 });
  } catch {
    // best-effort
  }
}

async function simulateReading(page: import('playwright').Page): Promise<void> {
  try {
    const clickableSelectors = [
      'button[aria-label*="image"]',
      '[class*="gallery"] img',
    ];

    for (const selector of clickableSelectors) {
      const elements = await page.$$(selector);
      if (elements.length > 0 && Math.random() > 0.6) {
        const randomEl = elements[Math.floor(Math.random() * elements.length)];
        if (!randomEl) continue;
        const box = await randomEl.boundingBox();
        if (box) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
          await randomDelay(500, 1000);
          await randomEl.click();
          await randomDelay(1500, 2500);
        }
      }
    }
  } catch {
    // ignore
  }
}

// FIX: reviewTags (and reviewCount/averageRating for products where they
// weren't already in the initial pdp.pc.query payload) never appeared
// because the reviews section on AliExpress is lazy-loaded — its own MTOP
// API call only fires once the browser actually scrolls to that part of the
// page. humanizePage()'s 3-5 short scroll segments (roughly 1500-3000px
// total) don't reach it; the reviews block typically sits well below the
// gallery/description/specs, often 5000px+ down. Confirmed by inspecting
// captured network responses on successful runs: only pdp.pc.query and
// relationrecommend ever showed up — no reviews/feedback/evaluation
// endpoint was ever called, meaning the data never reached the browser at
// all (not a signal-matching problem in the extractor).
//
// FIX (round 2): scrolling alone turned out not to be enough either —
// confirmed by widening network-response capture to log EVERY
// aliexpress/acs response URL across 5 separate products (710 responses
// total) and finding zero containing "review"/"feedback"/"comment"/
// "evaluat" in any of them, regardless of review count (tested from 1 up to
// 72 reviews). The reviews component apparently only mounts — and only then
// fires its own data request — once a real click lands on the reviews
// tab/link, not just when it scrolls into view. This now (a) scrolls toward
// a reviews-section element if one is found, (b) searches for a clickable
// tab/link whose VISIBLE TEXT matches "تقييم"/"مراجع"/"review" (class/id
// names aren't stable across AliExpress's experiments, but the Arabic label
// text should be far more consistent) and clicks it, and (c) falls back to
// walking toward the bottom of the page if neither is found.
async function scrollToReviews(page: import('playwright').Page): Promise<void> {
  try {
    const reviewSelectors = [
      '[id*="review" i]',
      '[class*="review" i]',
      '[id*="feedback" i]',
      '[class*="feedback" i]',
      '[id*="evaluation" i]',
      '[class*="evaluation" i]',
      '[data-pl*="review" i]',
    ];

    let target: import('playwright').ElementHandle | null = null;
    for (const selector of reviewSelectors) {
      const el = await page.$(selector).catch(() => null);
      if (el) {
        target = el;
        break;
      }
    }

    if (target) {
      await target.scrollIntoViewIfNeeded().catch(() => {});
      await randomDelay(1200, 2000);
    } else {
      // No reviews element found yet (page may render it only once nearby
      // content has scrolled into view) — walk down toward the bottom of
      // the page in a few human-like steps instead of jumping straight there.
      const pageHeight = await page.evaluate(() => document.body.scrollHeight);
      const steps = 4;
      for (let i = 1; i <= steps; i++) {
        const targetY = Math.floor((pageHeight * i) / steps);
        await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'smooth' }), targetY);
        await randomDelay(1000, 1600);
      }
    }

    // FIX: the actual click step. Search clickable-looking elements
    // (tabs/links/buttons — AliExpress uses different tags across page
    // variants) by their VISIBLE TEXT rather than class/id, since those
    // change between experiments but the label a human reads doesn't.
    const clickTextPattern = /تقييم|مراجع|التعليقات|review/i;
    const candidateTags = ['a', 'button', 'div[role="tab"]', 'span[role="tab"]', 'li'];
    let clicked = false;

    for (const tag of candidateTags) {
      if (clicked) break;
      const elements = await page.$$(tag).catch(() => []);
      for (const el of elements) {
        const text = await el.innerText().catch(() => '');
        if (text && clickTextPattern.test(text) && text.trim().length < 40) {
          const box = await el.boundingBox().catch(() => null);
          if (!box) continue; // not visible/rendered — skip rather than force-click
          try {
            await el.scrollIntoViewIfNeeded();
            await randomDelay(400, 800);
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
            await randomDelay(300, 600);
            await el.click({ timeout: 5000 });
            clicked = true;
            break;
          } catch {
            // element became stale or unclickable — try the next candidate
            continue;
          }
        }
      }
    }

    // Give the lazy-loaded reviews API call time to fire and complete —
    // this is a fixed pause rather than networkidle because AliExpress pages
    // keep background polling/analytics traffic going that never truly idles.
    await randomDelay(clicked ? 3000 : 2000, clicked ? 5000 : 3000);
  } catch {
    // best-effort — extraction should still proceed even if this fails
  }
}

export async function runProductCrawler(options: ProductCrawlerOptions): Promise<void> {
  const { engine, input, proxyConfiguration, pushData } = options;
  const maxItemsLimit = input.maxItems ?? 10;
  const maxRequestRetries = 3;
  let successfulProductsCount = 0;

  const startUrls = input.startUrls
    .map((s) => {
      const rawUrl = s.url;
      if (rawUrl.includes('aliexpress.com')) {
        return { url: rawUrl };
      }
      return { url: normalizeAliExpressUrl(rawUrl) };
    })
    .slice(0, maxItemsLimit);

  const targetCountry = (input.country || 'SA').toUpperCase();
  const targetCurrency = (input.currency || 'SAR').toUpperCase();

  // FIX: discovery previously had no memory across runs — the same
  // category/search page kept surfacing the same top-ranked products, and
  // every run re-added and re-scored them from scratch, wasting AI analysis
  // calls on items already evaluated and shrinking the effective diversity
  // of the sample. Persisted in Apify's default key-value store so it
  // survives between separate actor runs, not just within one run.
  const SEEN_PRODUCT_IDS_KEY = 'SEEN_PRODUCT_IDS';
  const seenProductIds = new Set<string>(
    (await Actor.getValue<string[]>(SEEN_PRODUCT_IDS_KEY).catch(() => null)) ?? []
  );
  log.info(`Loaded ${seenProductIds.size} previously-seen product IDs for cross-run de-duplication.`);

  log.info('Starting product crawler with category & anti-bot architecture', {
    urlCount: startUrls.length,
    maxItems: maxItemsLimit,
    country: targetCountry,
    currency: targetCurrency,
  });

  const crawler = new PlaywrightCrawler({
    ...(proxyConfiguration ? { proxyConfiguration } : {}),
    maxConcurrency: 1,
    maxRequestsPerCrawl: maxItemsLimit * 5,
    // FIX: was 5 — a single hard-blocked product link retried 5 times before
    // failing permanently cost ~4.5 minutes on its own in one run (08:42:37
    // to 08:47:02) while contributing zero successful extractions. Lowering
    // to 3 cuts that dead time by ~40% for links that are going to fail
    // anyway, leaving more of the run's time budget for other candidates.
    maxRequestRetries,
    navigationTimeoutSecs: 90,
    requestHandlerTimeoutSecs: 180,
    useSessionPool: true,
    persistCookiesPerSession: true,
    browserPoolOptions: {
      useFingerprints: true,
      // FIX: pin the fingerprint's locale/language to match the locale-driven
      // cookies and Accept-Language header set below, instead of leaving it
      // fully random. A fingerprint claiming en-US/America alongside ar_SA
      // cookies and an Arabic Accept-Language header is exactly the kind of
      // cross-signal mismatch anti-bot systems key on. The locales list covers
      // the two common targets (ar_SA and en_US).
      //
      // FIX (TS2561): this option is nested one level deeper than I first
      // wrote it — Crawlee's BrowserPoolOptions takes `fingerprintOptions`,
      // and `fingerprintGeneratorOptions` lives inside THAT, not as a
      // sibling of `useFingerprints` directly.
      fingerprintOptions: {
        fingerprintGeneratorOptions: {
          locales: ['ar-SA', 'ar', 'en-US'],
          operatingSystems: ['windows', 'macos'],
        },
      },
    },
    launchContext: {
      launcher: chromium,
      launchOptions: {
        // FIX: use real Google Chrome (downloaded via `npx patchright
        // install chrome`) instead of bundled Chromium. Patchright's own
        // documentation specifically recommends this -- Chromium's bundled
        // build carries fingerprint-injection vectors a real Chrome binary
        // doesn't have. Requires running `npx patchright install chrome`
        // once (separate from `npm install patchright`, which only installs
        // the library, not the browser binary itself).
        channel: 'chrome',
        // FIX: was `headless: true`. The container launches via
        // `xvfb-run -a -s "-ac -screen 0 1920x1080x24+32 ..."` specifically
        // to provide a virtual display so Chromium can run in genuine
        // "headed" mode — but launchOptions still told Chromium to run
        // headless internally, which discards that entirely. Headless
        // Chromium still exposes internal markers (navigator.webdriver,
        // headless-specific rendering/GPU signatures) regardless of Xvfb;
        // running headed inside the virtual display removes those markers
        // at the source instead of trying to patch them after the fact.
        headless: false,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--lang=en-US,en',
        ],
      },
    },
    preNavigationHooks: [
      async ({ page, request }) => {
        // H4: keep the original input URL available to the request handler —
        // request.url is rewritten below and would otherwise be reported as
        // the "input" even though it never matched what the user provided.
        if (!request.userData.originalUrl) {
          request.userData.originalUrl = request.url;
        }
        const originalUrl = request.url;
        let lockedUrl = originalUrl;

        if (lockedUrl.includes('?')) {
          if (!lockedUrl.includes('gatewayAdapt=')) {
            lockedUrl += '&gatewayAdapt=glo2ara';
          }
        } else {
          lockedUrl += '?gatewayAdapt=glo2ara';
        }

        // C2: drive the page variant from input.locale instead of hardcoding
        // the Arabic site. Only force the ar. subdomain for Arabic locales;
        // for any other locale keep (or restore) the global www domain.
        const isArabicLocale = input.locale.toLowerCase().startsWith('ar');
        if (isArabicLocale) {
          if (!lockedUrl.includes('ar.aliexpress.com')) {
            lockedUrl = lockedUrl.replace(/(www\.)?aliexpress\.com/, 'ar.aliexpress.com');
          }
        } else if (lockedUrl.includes('ar.aliexpress.com')) {
          lockedUrl = lockedUrl.replace('ar.aliexpress.com', 'www.aliexpress.com');
        }

        // FIX: without this, every run's discovery stage hit the same
        // category/search URL, scrolled the same fixed distance, and took
        // the first N links in DOM order — which is AliExpress's own
        // relevance/orders ranking. That ranking barely changes hour to
        // hour, so every run kept surfacing near-identical top products —
        // exactly the ones already saturated by other dropshippers, which is
        // the opposite of what discovery should be optimizing for. Rotating
        // sortType per request means each run samples a structurally
        // different slice of the category instead of the same "winners".
        // Applied only to listing/category/search pages — a sortType param
        // on a single /item/ product URL does nothing and could look like
        // unexplained parameter noise to anti-bot heuristics.
        const isListingUrl = !lockedUrl.includes('/item/');
        if (isListingUrl) {
          const SORT_ROTATION = [
            null, // default relevance — AliExpress's own mixed ranking
            'total_tranpro_desc', // top orders — useful as a validation signal later, not as the only lens
            'price_asc',
            'price_desc',
          ] as const;
          const chosenSort = SORT_ROTATION[Math.floor(Math.random() * SORT_ROTATION.length)];
          if (chosenSort && !lockedUrl.includes('SortType=') && !lockedUrl.includes('sortType=')) {
            lockedUrl += `&SortType=${chosenSort}`;
          }
        }

        request.url = lockedUrl;

        // FIX: removed the manual setViewportSize + setExtraHTTPHeaders({'User-Agent': ...})
        // override that picked from VIEWPORT_SIZES / USER_AGENTS independently of the
        // fingerprint useFingerprints already generated for this browser context. The
        // fingerprint's own UA/viewport/platform now flow through untouched and stay
        // consistent with each other and with the session across retries.
        //
        // Non-fingerprint request headers (language/encoding/caching preferences) are
        // NOT part of the browser fingerprint surface and are safe to set explicitly —
        // they just describe what content/encoding you accept, not who you claim to be.
        // C2: Accept-Language follows input.locale so every language signal
        // (domain, cookies, headers) agrees instead of mixing ar_SA cookies
        // with a random locale. For ar_SA this produces the exact same header
        // that was hardcoded before.
        const localeHttp = input.locale.replace('_', '-');
        const localeLang = localeHttp.split('-')[0];
        await page.setExtraHTTPHeaders({
          'Accept-Language': `${localeHttp},${localeLang};q=0.9,en-US;q=0.8,en;q=0.7`,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
          'DNT': '1',
          'Connection': 'keep-alive',
          'Upgrade-Insecure-Requests': '1',
          'Cache-Control': 'max-age=0',
        });

        // FIX: removed the manual `navigator.webdriver` override
        // (`Object.defineProperty(navigator, 'webdriver', ...)` +
        // `delete navigator.__proto__.webdriver`). This exact snippet is a
        // widely-published, widely-copied "stealth" recipe — advanced anti-bot
        // systems (AliExpress's own baxia/tmd challenge among them) fingerprint
        // for the *presence of this specific patch* as a bot signal, since a
        // genuine browser never needs to run it. useFingerprints already
        // handles webdriver-detection evasion correctly and consistently as
        // part of the full fingerprint, making this redundant at best and
        // counter-productive at worst.

        // C2: locale cookies now derive from input.locale (default en_US).
        const targetDomains = ['.aliexpress.com', 'www.aliexpress.com', 'ar.aliexpress.com', '.aliexpress.us'];
        const targetLocale = input.locale;
        const cookieValue = `site=glo&c_tp=${targetCurrency}&region=${targetCountry}&b_locale=${targetLocale}`;
        const cookiesToAdd = targetDomains.flatMap((domain) => [
          { name: 'aep_usuc_f', value: cookieValue, domain, path: '/' },
          { name: 'intl_locale', value: targetLocale, domain, path: '/' },
          { name: 'x_locale', value: targetLocale, domain, path: '/' },
        ]);
        await page.context().addCookies(cookiesToAdd);

        // C1: apply user-supplied cookies on top of the defaults so they win.
        // Only present fields are carried over (exactOptionalPropertyTypes).
        if (input.cookies && input.cookies.length > 0) {
          await page.context().addCookies(
            input.cookies.map((cookie) => ({
              name: cookie.name,
              value: cookie.value,
              domain: cookie.domain,
              path: cookie.path,
              ...(cookie.expires !== undefined ? { expires: cookie.expires } : {}),
              ...(cookie.httpOnly !== undefined ? { httpOnly: cookie.httpOnly } : {}),
              ...(cookie.secure !== undefined ? { secure: cookie.secure } : {}),
              ...(cookie.sameSite !== undefined ? { sameSite: cookie.sameSite } : {}),
            }))
          );
        }

        if (!(page as any).__routesSet) {
          await page.route('**/*', (route) => {
            const resourceType = route.request().resourceType();
            const url = route.request().url();
            if (['image', 'media', 'font'].includes(resourceType)) {
              return route.abort();
            }
            if (url.includes('google-analytics') || url.includes('facebook') || url.includes('doubleclick') || url.includes('tracking')) {
              return route.abort();
            }
            return route.continue();
          });
          (page as any).__routesSet = true;
        }

        const existingHandler = (page as any).__aliResponseHandler;
        if (existingHandler) {
          page.off('response', existingHandler);
        }

        const networkResponses: Array<{ url: string; body: string }> = [];
        (page as any)._networkResponses = networkResponses;
        (page as any)._hardBlocked = false;

        const handler = async (response: import('playwright').Response) => {
          try {
            const status = response.status();
            if ([403, 429, 503].includes(status) && response.url().includes('aliexpress')) {
              (page as any)._hardBlocked = true;
            }
            const url = response.url();
            const contentType = response.headers()['content-type'] || '';

            if (contentType.includes('application/json') || url.includes('mtop') || url.includes('pdp') || url.includes('getItem')) {
              const body = await response.text();
              if (body) {
                networkResponses.push({ url, body });
              }
            }
          } catch {
            // ignore
          }
        };

        (page as any).__aliResponseHandler = handler;
        page.on('response', handler);
      },
    ],
    requestHandler: async ({ request, page, session, proxyInfo, log: requestLog, crawler: currentCrawler }) => {
      if (successfulProductsCount >= maxItemsLimit) {
        requestLog.info(`Target maxItems (${maxItemsLimit}) reached. Stopping queue processing.`);
        return;
      }

      // H4: report the URL the user actually provided (snapshotted in
      // preNavigationHooks) instead of the gatewayAdapt/domain-rewritten one.
      const inputUrl = (request.userData.originalUrl as string | undefined) ?? request.url;
      const extractedUrl = request.loadedUrl ?? request.url;

      // 🛑 فحص حظر الـ Anti-Bot وحجب الـ Captcha / Punish فوراً
      const isPunished = await page.$('iframe[src*="punish"], iframe[src*="_____tmd_____"], .baxia-dialog').catch(() => null);
      if (
        extractedUrl.includes('_____tmd_____') || 
        extractedUrl.includes('punish') || 
        (page as any)._hardBlocked ||
        isPunished
      ) {
        const retryCount = request.retryCount ?? 0;
        const backoffMs = Math.min(20000, 5000 * (2 ** retryCount)) + Math.floor(Math.random() * 1500);
        requestLog.warning(`Anti-Bot Captcha / Punish detected on ${extractedUrl}. Retiring session and backing off ${backoffMs}ms before retry ${retryCount + 1}...`);
        session?.retire();
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        throw new Error(`Blocked by AliExpress Anti-Bot challenge (${extractedUrl}). Retrying session...`);
      }

      const requestUrl = request.url;
      if (!requestUrl.includes('aliexpress.com')) {
        throw new Error(`Invalid domain: The provided URL does not belong to AliExpress.`);
      }

      const isProductPage = requestUrl.includes('/item/');
      const isListingPage = !isProductPage;

      if (isListingPage) {
        requestLog.info(`[Stage 1: Discovery] Processing category/search page: ${requestUrl}`);
        try {
          await page.waitForLoadState('domcontentloaded', { timeout: 30000 });
          await humanizePage(page);

          for (let i = 0; i < 4; i++) {
            await page.evaluate(() => window.scrollBy(0, 1000));
            await randomDelay(1200, 1800);
          }
          await page.waitForTimeout(1000);

          const productLinks = await page.$$eval('a', (elements) => {
            return Array.from(elements)
              .map((el) => (el as HTMLAnchorElement).href)
              .filter((href) => href && (href.includes('/item/') || href.includes('item.html') || href.includes('/p/item/')));
          });

          const uniqueLinks = Array.from(new Set(productLinks));
          requestLog.info(`[Stage 1: Discovery] Successfully found ${uniqueLinks.length} product links.`);

          if (uniqueLinks.length === 0) {
            throw new Error('No product links found on category page.');
          }

          const cleanRequests = new Map<string, string>();
          for (const link of uniqueLinks) {
            const productId = extractProductIdFromUrl(link);
            if (!productId) continue;
            // FIX: skip product IDs already scraped and scored in a previous
            // run — re-scraping them just re-derives a score we already
            // have and eats into the sample budget that could go toward
            // genuinely new candidates.
            if (seenProductIds.has(productId)) continue;
            cleanRequests.set(productId, `https://www.aliexpress.com/item/${productId}.html`);
          }

          const remainingSlots = maxItemsLimit - successfulProductsCount;

          // FIX: was `.slice(0, remainingSlots)` — always the first N links in
          // DOM order, which is AliExpress's own relevance/orders ranking.
          // For dropshipping discovery specifically, the products already
          // dominating that ranking are the ones other dropshippers have
          // already found and saturated with ads — not the candidates worth
          // surfacing early. Shuffling means the AI scoring stage downstream
          // sees a representative slice of the whole category (top, middle,
          // and tail), and lets IT decide what's actually promising instead
          // of that decision being made implicitly by AliExpress's own
          // ranking before scoring ever happens.
          const allCandidateIds = Array.from(cleanRequests.keys());
          for (let i = allCandidateIds.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            // FIX (TS2322): destructuring assignment into indexed array
            // elements fails under noUncheckedIndexedAccess, since
            // allCandidateIds[i] is typed `string | undefined` (even though
            // it's always defined here — i/j are always in-bounds). A plain
            // temp-variable swap with non-null assertions sidesteps the
            // destructuring-target type mismatch entirely.
            const temp = allCandidateIds[i]!;
            allCandidateIds[i] = allCandidateIds[j]!;
            allCandidateIds[j] = temp;
          }
          const selectedIds = allCandidateIds.slice(0, remainingSlots);
          const limitedUrls = selectedIds.map((id) => cleanRequests.get(id)!);

          for (const id of selectedIds) {
            seenProductIds.add(id);
          }
          await Actor.setValue(SEEN_PRODUCT_IDS_KEY, Array.from(seenProductIds)).catch((err) => {
            requestLog.warning('Failed to persist seen-product-ids to key-value store', {
              error: err instanceof Error ? err.message : String(err),
            });
          });

          await currentCrawler.addRequests(limitedUrls.map((url) => ({ url })));
        } catch (err) {
          session?.retire();
          throw err;
        }
        return;
      }

      // صفحة منتج فردي
      const finalUrl = page.url();
      requestLog.info(`[Product Page] Extracting: ${finalUrl}`);

      try {
        await page.waitForLoadState('domcontentloaded');
        await humanizePage(page);
        await simulateReading(page);
        // FIX: added — triggers the lazy-loaded reviews API call so
        // reviewTags/reviewCount/averageRating have real data to extract
        // instead of the reviews section never having been requested at all.
        await scrollToReviews(page);
        await randomDelay(3000, 6000);

        const windowObjects = await page.evaluate(() => {
          const res: Record<string, unknown> = {};
          const w = window as unknown as Record<string, unknown>;
          const keys = ['runParams', '__INITIAL_STATE__', '__NEXT_DATA__', '_dida_config_', '__AEP_DATA__', '_init_data_'];
          for (const k of keys) {
            if (w[k]) res[k] = w[k];
          }
          return res;
        });

        const html = await page.content();
        const networkResponses = (page as any)._networkResponses || [];

        const extractionResult = await engine.extract({
          url: finalUrl,
          html,
          windowObjects,
          networkResponses,
        });

        const derivedProductId = extractProductIdFromUrl(finalUrl) || extractProductIdFromUrl(inputUrl);
        const record = formatActorOutput({
          inputUrl,
          extractedUrl: finalUrl,
          extractionResult,
          includeRawData: input.includeRawData ?? false,
        }) as Record<string, unknown>;

        if (!record.productId && derivedProductId) {
          record.productId = derivedProductId;
        }

        // 🟢 1. استخراج دقيق للسعر الحالي (Sale Price)
        if (record.skuPrices && typeof record.skuPrices === 'object') {
          const firstSkuPrice = Object.values(record.skuPrices)[0] as any;
          if (firstSkuPrice) {
            const amountStr = firstSkuPrice.salePriceString || firstSkuPrice.salePriceLocal || firstSkuPrice.salePrice;
            if (amountStr) {
              const numericAmount = parseNumericAmount(amountStr);
              if (numericAmount !== null && numericAmount > 0) {
                record.salePrice = { amount: numericAmount, raw: String(amountStr), formatted: numericAmount.toFixed(2) };
              }
            }
          }
        }

        if (!record.salePrice && extractionResult.discovery?.sources) {
          for (const source of extractionResult.discovery.sources) {
            if (source.type === 'LD_JSON' && source.data && typeof source.data === 'object') {
              const ldData = source.data as any;
              const ldPrice = ldData?.offers?.price || ldData?.price;
              if (ldPrice) {
                const numericAmount = parseNumericAmount(ldPrice);
                if (numericAmount !== null && numericAmount > 0) {
                  record.salePrice = { amount: numericAmount, raw: String(ldPrice), formatted: numericAmount.toFixed(2) };
                }
              }
            }
          }
        }

        if (!record.price && record.salePrice) {
          record.price = record.salePrice;
        }

        // 🟢 2. استخراج السعر الأصلي (Original Price)
        if (record.skuPrices && typeof record.skuPrices === 'object') {
          const firstSkuPrice = Object.values(record.skuPrices)[0] as any;
          if (firstSkuPrice && firstSkuPrice.originalPrice) {
            // H7: probe the common sub-key shapes ({value}, {amount}, {price})
            // instead of assuming {value} only.
            const rawOrig = typeof firstSkuPrice.originalPrice === 'object'
              ? (firstSkuPrice.originalPrice.value ?? firstSkuPrice.originalPrice.amount ?? firstSkuPrice.originalPrice.price)
              : firstSkuPrice.originalPrice;
            const origAmount = parseNumericAmount(rawOrig);
            if (origAmount !== null && origAmount > 0) {
              record.originalPrice = { amount: origAmount, raw: String(rawOrig), formatted: origAmount.toFixed(2) };
            }
          }
        }

        // 🟢 3. استخراج الشحن واسم المتجر الحقيقي من Network Responses (MTOP)
        if (networkResponses.length > 0) {
          for (const resp of networkResponses) {
            try {
              // FIX: was `JSON.parse(resp.body)` directly — MTOP responses
              // captured here are JSONP (see parseJsonpOrJson comment above),
              // so this always threw and was silently swallowed, leaving
              // store/shipping fields on their placeholder values.
              const bodyObj = typeof resp.body === 'string' ? parseJsonpOrJson(resp.body) : resp.body;
              const resultData = (bodyObj as any)?.data?.result;
              if (resultData) {
                const deliveryLayout = resultData?.SHIPPING?.deliveryLayoutInfo;
                if (Array.isArray(deliveryLayout) && deliveryLayout.length > 0) {
                  const bizData = deliveryLayout[0]?.bizData;
                  if (bizData) {
                    if (bizData.displayAmount != null) {
                      const amount = Number(bizData.displayAmount);
                      if (!Number.isNaN(amount)) {
                        record.shippingCost = { amount, raw: `${amount}`, formatted: amount.toFixed(2) };
                      }
                    }
                    if (bizData.displayEtaMinDate && bizData.displayEtaMaxDate) {
                      record.estimatedDelivery = `${bizData.displayEtaMinDate} - ${bizData.displayEtaMaxDate}`;
                    }
                    if (bizData.company) {
                      record.shippingCompanies = [bizData.company];
                    }
                  }
                }

                const storeName = resultData?.SHOP_CARD_PC?.storeName || resultData?.GLOBAL_DATA?.storeName;
                if (storeName && typeof storeName === 'string') {
                  const cleanStoreName = storeName.trim();
                  const storeIdFromNetwork = String(resultData?.SHOP_CARD_PC?.sellerInfo?.storeNum || '');
                  const sellerIdFromNetwork = String(resultData?.SHOP_CARD_PC?.sellerInfo?.companyId || '');

                  // FIX: previously, when record.store/record.seller already
                  // existed as objects (populated by the base extractor with
                  // a placeholder name and an empty id), only `.name` was
                  // overwritten here — `.id` was never touched, so it stayed
                  // "" forever even after the real id was available from this
                  // same network response. Now `.id` is backfilled too
                  // whenever it's currently empty.
                  if (record.store && typeof record.store === 'object') {
                    (record.store as any).name = cleanStoreName;
                    if (!(record.store as any).id) {
                      (record.store as any).id = storeIdFromNetwork;
                    }
                  } else {
                    record.store = { name: cleanStoreName, id: storeIdFromNetwork };
                  }

                  if (record.seller && typeof record.seller === 'object') {
                    (record.seller as any).name = cleanStoreName;
                    if (!(record.seller as any).id) {
                      (record.seller as any).id = sellerIdFromNetwork;
                    }
                  } else {
                    record.seller = { name: cleanStoreName, id: sellerIdFromNetwork };
                  }
                }
              }
            } catch (err) {
              // FIX: was a silent `catch {}` before — now logs why parsing
              // failed (JSONP body, malformed JSON, missing path, etc.) so a
              // future store/price gap is diagnosable from the log instead
              // of invisible.
              requestLog.debug('Store/shipping network fallback failed', {
                error: err instanceof Error ? err.message : String(err),
                url: resp.url,
              });
            }
          }
        }

        // FIX: added a delivery-time filter. For COD-heavy markets (Egypt,
        // Saudi), a long delivery window is a strong predictor of returns
        // and complaints regardless of how good the product itself looks —
        // filtering it out here means the AI scoring stage never wastes a
        // call evaluating a candidate that's disqualified before scoring
        // even starts. Threshold is configurable via input.maxDeliveryDays
        // (default 18 days); parses record.deliveryRange.max, since that's
        // already a clean numeric field (unlike estimatedDelivery, which is
        // a locale-formatted date range string).
        const maxDeliveryDays = input.maxDeliveryDays ?? 18;
        const deliveryMaxRaw = (record.deliveryRange as { max?: string } | undefined)?.max;
        const deliveryMaxDays = deliveryMaxRaw != null ? parseInt(String(deliveryMaxRaw), 10) : NaN;
        if (!Number.isNaN(deliveryMaxDays) && deliveryMaxDays > maxDeliveryDays) {
          requestLog.info('Skipping product — delivery window exceeds threshold', {
            productId: record.productId,
            deliveryMaxDays,
            maxDeliveryDays,
          });
          // Not counted toward successfulProductsCount and not pushed — the
          // discovery stage will need to surface a replacement candidate to
          // reach maxItems, same as any other disqualified product.
          return;
        }

        await pushData(record);
        successfulProductsCount++;

        requestLog.info('Product extracted successfully', {
          productId: record.productId,
          title: record.title,
          price: record.price || record.salePrice,
          shippingCost: record.shippingCost,
          delivery: record.estimatedDelivery,
          store: record.store,
          totalSuccessful: successfulProductsCount,
        });

        if (successfulProductsCount >= maxItemsLimit) {
          requestLog.info(`Reached target maxItems count (${maxItemsLimit}). Stopping queue processing.`);
          return;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        requestLog.error(`Extraction failed on ${inputUrl}`, { error: message });
        if (message.includes('shell page') || message.includes('Anti-Bot') || message.includes('challenge')) {
          session?.retire();
        }
        // H3: only write the error record on the final retry attempt so a
        // failing URL produces one dataset record instead of one per attempt.
        if (request.retryCount >= maxRequestRetries) {
          await pushData(
            formatActorErrorOutput({
              inputUrl,
              extractedUrl: finalUrl,
              error: message,
            }) as Record<string, unknown>
          );
        }
        throw err;
      }
    },
  });

  await crawler.run(startUrls);
}