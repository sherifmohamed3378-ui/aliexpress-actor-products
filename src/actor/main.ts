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

// FIX: keep the default on Apify Residential, but do NOT pin the proxy IP
// country to SA. The previous configuration forced every session through the
// SA residential pool while the crawler was already setting the target market
// through ar_SA cookies/locale. Your latest runs show that SA residential IPs
// are being challenged immediately at both category and product pages.
//
// We now use the global RESIDENTIAL pool and let the session pool rotate IPs,
// while the AliExpress target region remains controlled by the input.country,
// cookies and currency. This avoids over-concentrating requests in the SA pool.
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

    // FIX: use global residential routing by default. An explicitly supplied
    // proxyConfiguration still overrides these defaults field-by-field.
    // We intentionally do not inject `countryCode: input.country` here:
    // the previous SA-pinned residential pool was the first thing challenged
    // in the latest production run.
    const proxyOptions: ProxyConfigurationOptions = {
      ...DEFAULT_PROXY_OPTIONS,
      ...input.proxyConfiguration,
    };

    if (!proxyOptions.groups?.includes('RESIDENTIAL')) {
      log.warn(
        'Running without the RESIDENTIAL proxy group — AliExpress WAF blocks datacenter IP ranges quickly, so this is likely to increase block rates.'
      );
    }

    if (proxyOptions.countryCode) {
      log.info(
        `Proxy countryCode is explicitly pinned to ${proxyOptions.countryCode}. ` +
          'This is an intentional override of the global residential default.'
      );
    } else {
      log.info('Proxy routing: Apify RESIDENTIAL global pool (country not pinned).');
    }

    const proxyConfiguration = await Actor.createProxyConfiguration(proxyOptions);

    await runProductCrawler({
      engine,
      input,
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
    await Actor.exit({ exitCode: 1, statusMessage: message });
    return;
  }
}

await main();