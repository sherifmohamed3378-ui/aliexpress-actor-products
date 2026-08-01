/**
 * PlaywrightCrawler setup for AliExpress product pages & category crawlers with Anti-Bot bypass.
 */
import { normalizeAliExpressUrl } from '../utils/urlNormalizer.js';
import { PlaywrightCrawler } from 'crawlee';
import type { ProxyConfiguration } from 'crawlee';
import { chromium } from 'playwright';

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
  const match = url.match(/\/item\/(\d+)\.html/);
  return match && match[1] ? match[1] : null;
}

/** Human-like scroll + mouse movement. Runs BEFORE extraction. */
async function humanizePage(page: import('playwright').Page): Promise<void> {
  try {
    await page.mouse.move(100 + Math.random() * 300, 100 + Math.random() * 300, { steps: 10 });
    await randomDelay(150, 350);

    await page.evaluate(async () => {
      await new Promise((resolve) => {
        let totalHeight = 0;
        const distance = 300 + Math.random() * 200;
        const timer = setInterval(() => {
          const scrollHeight = document.body.scrollHeight;
          window.scrollBy(0, distance);
          totalHeight += distance;
          if (totalHeight >= 1200 || totalHeight >= scrollHeight) {
            clearInterval(timer);
            resolve(true);
          }
        }, 100 + Math.random() * 60);
      });
    });

    await page.mouse.move(400 + Math.random() * 300, 300 + Math.random() * 200, { steps: 12 });
  } catch {
    // best-effort — non-fatal
  }
}

export async function runProductCrawler(options: ProductCrawlerOptions): Promise<void> {
  const { engine, input, proxyConfiguration, pushData } = options;

  const maxItemsLimit = input.maxItems ?? 10;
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
    maxRequestRetries: 3,
    navigationTimeoutSecs: 60,
    requestHandlerTimeoutSecs: 120,

    useSessionPool: true,
    persistCookiesPerSession: true,
    browserPoolOptions: {
      useFingerprints: true,
    },

    launchContext: {
      launcher: chromium,
      launchOptions: {
        args: [
          '--disable-blink-features=AutomationControlled',
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--window-size=1920,1080',
          '--disable-dev-shm-usage',
          '--lang=en-US,en',
        ],
      },
    },

    preNavigationHooks: [
      async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });

        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'webdriver', { get: () => false });
          Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
          Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
          // @ts-expect-error - chrome runtime shim
          window.chrome = { runtime: {} };
        });

        const targetDomains = ['.aliexpress.com', 'www.aliexpress.com', 'ar.aliexpress.com', '.aliexpress.us'];
        const cookieValue = `site=glo&c_tp=${targetCurrency}&region=${targetCountry}&b_locale=en_US`;

        const cookiesToAdd = targetDomains.flatMap((domain) => [
          { name: 'aep_usuc_f', value: cookieValue, domain, path: '/' },
          { name: 'intl_locale', value: 'en_US', domain, path: '/' },
          { name: 'x_locale', value: 'en_US', domain, path: '/' },
        ]);

        await page.context().addCookies(cookiesToAdd);

        await page.route('**/*', (route) => {
          const resourceType = route.request().resourceType();
          if (['image', 'media', 'font'].includes(resourceType)) {
            return route.abort();
          }
          return route.continue();
        });

        page.removeAllListeners('response');

        const networkResponses: Array<{ url: string; body: string }> = [];
        (page as any)._networkResponses = networkResponses;
        (page as any)._hardBlocked = false;

        page.on('response', async (response) => {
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
            // تجاهل أخطاء الاستجابات العابرة
          }
        });
      },
    ],

    requestHandler: async ({ request, page, session, proxyInfo, log: requestLog, crawler: currentCrawler }) => {
      // إيقاف المعالجة فوراً إذا وصلنا للعدد المطلوب من المنتجات الناجحة
      if (successfulProductsCount >= maxItemsLimit) {
        requestLog.info(`Target maxItems (${maxItemsLimit}) reached. Skipping remaining requests.`);
        return;
      }

      const inputUrl = request.url;
      const extractedUrl = request.loadedUrl ?? request.url;

      if (proxyInfo?.username) {
        const countryMatch = proxyInfo.username.match(/country-([A-Za-z]{2})/);
        const proxyCountry = countryMatch?.[1]?.toUpperCase();
        if (proxyCountry && proxyCountry !== targetCountry) {
          requestLog.warning(
            `Proxy session is using country=${proxyCountry}, expected ${targetCountry}. Retiring session.`
          );
          session?.retire();
          throw new Error(`Proxy country mismatch (${proxyCountry} !== ${targetCountry}).`);
        }
      }

      if (extractedUrl.includes('_____tmd_____') || extractedUrl.includes('punish')) {
        session?.retire();
        throw new Error(`Blocked by Anti-Bot challenge (${extractedUrl}). Retrying session...`);
      }

      if ((page as any)._hardBlocked) {
        session?.retire();
        throw new Error(`Blocked by Anti-Bot challenge (HTTP status block on ${extractedUrl}). Retrying session...`);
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

          const isHydrated = await page
            .waitForFunction(
              () => {
                const anchors = document.querySelectorAll('a[href*="/item/"]');
                const cards = document.querySelectorAll('[class*="product-card"], [class*="item-card"], [class*="card"]');
                return anchors.length > 0 || cards.length > 3;
              },
              { timeout: 20000 }
            )
            .then(() => true)
            .catch(() => false);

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

          if (uniqueLinks.length === 0 || !isHydrated) {
            throw new Error('No product links found on category page or hydration failed.');
          }

          const cleanRequests = new Map<string, string>();
          for (const link of uniqueLinks) {
            const productId = extractProductIdFromUrl(link);
            if (!productId) {
              requestLog.debug(`Skipping link with no extractable productId: ${link}`);
              continue;
            }
            cleanRequests.set(productId, `https://www.aliexpress.com/item/${productId}.html`);
          }

          if (cleanRequests.size === 0) {
            throw new Error('No product links with an extractable productId found on category page.');
          }

          // إضافة الروابط مع مراعاة عدم تجاوز العدد المتبقي المطلوب
          const remainingSlots = maxItemsLimit - successfulProductsCount;
          const limitedUrls = Array.from(cleanRequests.values()).slice(0, remainingSlots);

          await currentCrawler.addRequests(limitedUrls.map((url) => ({ url })));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          requestLog.error(`[Stage 1: Discovery] Failed: ${message}`);

          try {
            const { Actor } = await import('apify');
            const screenshotBuffer = await page.screenshot({ fullPage: true });
            await Actor.setValue(`DEBUG-CATEGORY-SCREENSHOT-${Date.now()}`, screenshotBuffer, {
              contentType: 'image/png',
            });
            const debugHtml = await page.content();
            await Actor.setValue(`DEBUG-CATEGORY-HTML-${Date.now()}`, debugHtml, { contentType: 'text/html' });
          } catch {
            // تجاهل أخطاء الحفظ
          }

          session?.retire();
          throw err;
        }

        return;
      }

      // صفحة منتج فردي (Product Page)
      const finalUrl = page.url();
      requestLog.info(`[Product Page] Extracting: ${finalUrl}`);

      try {
        await page.waitForLoadState('domcontentloaded');
        await humanizePage(page);
        await randomDelay(300, 800);

        const isHydrated = await page
          .waitForFunction(
            () => {
              const w = window as any;
              const hasRealContent = (obj: unknown): boolean => {
                if (!obj || typeof obj !== 'object') return false;
                const anyObj = obj as Record<string, unknown>;
                return Boolean(
                  anyObj.data ||
                    anyObj.pageModule ||
                    anyObj.actionModule ||
                    (Array.isArray((anyObj as any).props) && (anyObj as any).props.length > 0) ||
                    Object.keys(anyObj).length > 5
                );
              };

              return (
                hasRealContent(w.runParams) ||
                hasRealContent(w.__AEP_DATA__) ||
                hasRealContent(w._init_data_) ||
                hasRealContent(w.__INITIAL_STATE__) ||
                hasRealContent(w.__NEXT_DATA__) ||
                hasRealContent(w._pdp_cache_)
              );
            },
            { timeout: 30000 }
          )
          .then(() => true)
          .catch(() => false);

        if (!isHydrated) {
          const hasRealData = await page.evaluate(() => {
            const ldJsonScripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
            const hasLdPrice = ldJsonScripts.some((s) => {
              try {
                const data = JSON.parse(s.textContent || '{}');
                return Boolean(data?.offers?.price || data?.price);
              } catch {
                return false;
              }
            });
            if (hasLdPrice) return true;

            const priceEl = document.querySelector('[class^="price-default"], [class*=" price-default"]');
            return Boolean(priceEl && priceEl.textContent && priceEl.textContent.trim().length > 0);
          });

          if (!hasRealData) {
            try {
              const { Actor } = await import('apify');
              const productId = extractProductIdFromUrl(finalUrl) || 'unknown';
              const screenshotBuffer = await page.screenshot({ fullPage: true });
              await Actor.setValue(`DEBUG-SCREENSHOT-${productId}-${Date.now()}`, screenshotBuffer, {
                contentType: 'image/png',
              });
              const debugHtml = await page.content();
              await Actor.setValue(`DEBUG-HTML-${productId}-${Date.now()}`, debugHtml, { contentType: 'text/html' });
            } catch {
              // تجاهل أخطاء التقاط الديباج
            }

            session?.retire();
            throw new Error('AliExpress returned a shell page (hydration timeout / anti-bot block). Retrying with a new session...');
          }
        }

        const windowObjects = await page.evaluate(() => {
          const res: Record<string, unknown> = {};
          const w = window as unknown as Record<string, unknown>;

          const keys = ['runParams', '__INITIAL_STATE__', '__NEXT_DATA__', '_dida_config_', '__AEP_DATA__', '_init_data_'];

          for (const k of keys) {
            if (w[k]) res[k] = w[k];
          }

          const scripts = Array.from(document.querySelectorAll('script'));
          for (const script of scripts) {
            const text = script.textContent || '';
            if (text.includes('window.runParams') || text.includes('runParams =')) {
              res['_raw_runparams_script'] = text;
            }
            if (text.includes('_init_data_') || text.includes('__AEP_DATA__')) {
              res['_raw_aep_script'] = text;
            }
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
        }) as Record<string, unknown>;

        if (!record.productId && derivedProductId) {
          record.productId = derivedProductId;
        }

        await pushData(record);
        successfulProductsCount++;

        requestLog.info('Product extracted successfully', {
          productId: record.productId,
          title: record.title,
          price: record.price || record.salePrice,
          totalSuccessful: successfulProductsCount,
        });

        // إذا وصلنا للعدد المطلوب، يمكننا طلب إيقاف الـ Crawler بلطف عن طريق إفراغ الـ RequestQueue أو تجاهل الباقي
        if (successfulProductsCount >= maxItemsLimit) {
          requestLog.info(`Reached target maxItems count (${maxItemsLimit}). Stopping further crawls.`);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        requestLog.error(`Extraction failed on ${inputUrl}`, { error: message });

        if (message.includes('shell page') || message.includes('Anti-Bot')) {
          session?.retire();
        }

        await pushData(
          formatActorErrorOutput({
            inputUrl,
            extractedUrl: finalUrl,
            error: message,
          }) as Record<string, unknown>
        );

        throw err;
      }
    },
  });

  await crawler.run(startUrls);
}