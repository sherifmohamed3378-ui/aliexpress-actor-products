/**
 * Apify Actor entry point.
 *
 * Flow:
 * Actor.init → read input → ProductExtractionEngine → PlaywrightCrawler → pushData → Actor.exit
 */
import 'dotenv/config';
import { Actor } from 'apify';
import type { ProxyConfigurationOptions } from 'apify';

import { ProductExtractionEngine } from '../core/ProductExtractionEngine.js';
import { EngineConfigFactory } from '../core/config/EngineConfig.js';
import { logger } from '../utils/Logger.js';

import { runProductCrawler } from './crawler.js';
import { parseActorInput } from './input.js';

const log = logger.child('actor.main');

// FIX: proxy is no longer optional. Previously, if the input had no
// `proxyConfiguration` field at all (a very common case on a first test
// run), the Actor ran with NO proxy whatsoever — every bit of anti-bot work
// in crawler.ts (fingerprinting, cookies, session pool) was pointless
// because AliExpress just sees your Apify Actor's raw IP directly.
const DEFAULT_PROXY_OPTIONS: ProxyConfigurationOptions = {
  groups: ['RESIDENTIAL'],
};

async function main(): Promise<void> {
  await Actor.init();

  try {
    const rawInput = await Actor.getInput();
    const input = parseActorInput(rawInput);

    log.info('Actor started', {
      startUrlCount: input.startUrls.length,
      maxItems: input.maxItems,
      confidenceThreshold: input.confidenceThreshold,
      includeRawData: input.includeRawData,
      country: input.country,
    });

    const engine = new ProductExtractionEngine({
      ...EngineConfigFactory.forApify(),
      confidenceThreshold: input.confidenceThreshold,
      includeRawData: input.includeRawData,
    });

    // FIX: build proxy options with a mandatory default (RESIDENTIAL group)
    // and tie countryCode to input.country by default, so the region used
    // for cookies/locale in crawler.ts and the region of the actual proxy
    // IP can never silently drift apart. Any explicit proxyConfiguration
    // the user supplied still overrides these defaults field-by-field.
    const proxyOptions: ProxyConfigurationOptions = {
      ...DEFAULT_PROXY_OPTIONS,
      countryCode: input.country,
      ...input.proxyConfiguration,
    };

    if (!proxyOptions.groups?.includes('RESIDENTIAL')) {
      log.warn(
        'Running without the RESIDENTIAL proxy group — AliExpress\'s WAF blocks datacenter IP ranges quickly, so this is likely to increase block rates.'
      );
    }

    if (proxyOptions.countryCode !== input.country) {
      log.warn(
        `Proxy countryCode (${proxyOptions.countryCode}) differs from input.country (${input.country}). ` +
          'This is expected only if you deliberately overrode it — otherwise cookies/locale and the actual proxy IP region will mismatch.'
      );
    }

    const proxyConfiguration = await Actor.createProxyConfiguration(proxyOptions);

    await runProductCrawler({
      engine,
      input,
      // FIX (TS2379): exactOptionalPropertyTypes treats `proxyConfiguration: undefined`
      // as different from the key being absent. Actor.createProxyConfiguration can
      // resolve to undefined, so spread it in only when it actually has a value.
      ...(proxyConfiguration ? { proxyConfiguration } : {}),
      pushData: async (record) => {
        await Actor.pushData(record);
      },
    });

    log.info('Actor run completed successfully');
    await Actor.exit();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error('Actor run failed', { error: message });
    // FIX: previously this threw after `finally` called a bare Actor.exit(),
    // which marks the run as SUCCEEDED (exit code 0) on the Apify platform
    // regardless of the failure — the subsequent throw only became an
    // unhandled rejection at the top-level `await main()` and never reached
    // the platform's run status. Now the failure is reported explicitly
    // before exiting, and we return instead of throwing again after exit.
    await Actor.exit({ exitCode: 1, statusMessage: message });
    return;
  }
}

await main();