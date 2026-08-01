/**
 * AliExpress Price Extractor
 * Fully compliant with IExtractor async interface and SourceMetadata structure.
 */

export interface PriceExtractorResult {
  price: number | null;
  originalPrice: number | null;
  currency: string | null;
}

export class PriceExtractor {
  // 🔑 الخصائص والـ Signals المطلوبة من IExtractor
  public readonly id = 'price';
  public readonly name = 'price';
  public readonly signals = ['price', 'priceModule', 'runParams', '__AEP_DATA__'];

  public canExtract(_context?: any): boolean {
    return true;
  }

  /**
   * استخراج متعدد كـ Promise
   */
  public async extractMany(context?: any): Promise<any[]> {
    const single = await this.extract(context);
    return single ? [single] : [];
  }

  /**
   * دالة الاستخراج الرئيسية (ترجع Field كامل المطابقة)
   */
  public async extract(
    contextOrWindowObjects: any = {},
    htmlContent: string = ''
  ): Promise<any | null> {
    let windowObjects: Record<string, any> = {};
    let html = '';
    let detectedSourceKey: string | null = null;

    // مرونة في قراءة الـ Context
    if (
      contextOrWindowObjects &&
      typeof contextOrWindowObjects === 'object' &&
      ('windowObjects' in contextOrWindowObjects || 'html' in contextOrWindowObjects)
    ) {
      windowObjects = contextOrWindowObjects.windowObjects || {};
      html = contextOrWindowObjects.html || '';
    } else {
      windowObjects = contextOrWindowObjects || {};
      html = htmlContent || '';
    }

    let price: number | null = null;
    let originalPrice: number | null = null;
    let currency: string | null = null;

    // 1️⃣ الاستخراج من window.runParams
    const runParams = windowObjects?.runParams;
    if (runParams?.data?.priceModule) {
      const pm = runParams.data.priceModule;
      detectedSourceKey = 'runParams.data.priceModule';

      const currentVal =
        pm.minActivityAmount?.value ??
        pm.minAmount?.value ??
        pm.skuPriceList?.[0]?.skuVal?.actSkuPrice?.value ??
        pm.skuPriceList?.[0]?.skuVal?.skuPrice?.value ??
        pm.maxAmount?.value;

      if (currentVal !== undefined && currentVal !== null) {
        const parsed = parseFloat(String(currentVal));
        if (!isNaN(parsed) && parsed > 0) {
          price = parsed;
        }
      }

      const origVal = pm.maxAmount?.value ?? pm.origPrice?.value;
      if (origVal !== undefined && origVal !== null) {
        const parsedOrig = parseFloat(String(origVal));
        if (!isNaN(parsedOrig) && parsedOrig > 0) {
          originalPrice = parsedOrig;
        }
      }

      currency = pm.minAmount?.currency ?? pm.currencyCode ?? null;
    }

    // 2️⃣ الاستخراج من window.__AEP_DATA__
    if (!price && windowObjects?.__AEP_DATA__) {
      const aep = windowObjects.__AEP_DATA__;
      const priceComp =
        aep?.productInfoComponent?.priceComponent ||
        aep?.priceComponent ||
        aep?.priceModule;

      if (priceComp) {
        detectedSourceKey = 'window.__AEP_DATA__.priceComponent';

        const currentVal =
          priceComp.discountPrice?.value ??
          priceComp.minAmount?.value ??
          priceComp.price?.value;

        if (currentVal !== undefined && currentVal !== null) {
          const parsed = parseFloat(String(currentVal));
          if (!isNaN(parsed) && parsed > 0) {
            price = parsed;
          }
        }

        const origVal = priceComp.origPrice?.value ?? priceComp.maxAmount?.value;
        if (origVal !== undefined && origVal !== null) {
          const parsedOrig = parseFloat(String(origVal));
          if (!isNaN(parsedOrig) && parsedOrig > 0) {
            originalPrice = parsedOrig;
          }
        }

        currency = currency ?? priceComp.minAmount?.currency ?? priceComp.currencyCode ?? null;
      }
    }

    // 3️⃣ الاستخراج عبر Regex من نصوص الـ Scripts
    if (!price) {
      const rawRunParams: string =
        typeof windowObjects?._raw_runparams_script === 'string'
          ? windowObjects._raw_runparams_script
          : '';
      const rawAep: string =
        typeof windowObjects?._raw_aep_script === 'string'
          ? windowObjects._raw_aep_script
          : '';

      const rawScripts: string = rawRunParams || rawAep || html || '';

      if (rawScripts.length > 0) {
        detectedSourceKey = 'raw_script_regex';
        const minAmountMatch = rawScripts.match(
          /"minAmount":\s*\{\s*"currency":\s*"([^"]+)",\s*"value":\s*([\d.]+)/
        );
        if (minAmountMatch && minAmountMatch[1] && minAmountMatch[2]) {
          currency = currency ?? minAmountMatch[1];
          const parsed = parseFloat(minAmountMatch[2]);
          if (!isNaN(parsed) && parsed > 0) {
            price = parsed;
          }
        } else {
          const formatedAmountMatch = rawScripts.match(/"formatedAmount":\s*"([^"]+)"/);
          if (formatedAmountMatch && formatedAmountMatch[1]) {
            const cleanPrice = formatedAmountMatch[1].replace(/[^0-9.]/g, '');
            if (cleanPrice) {
              const parsed = parseFloat(cleanPrice);
              if (!isNaN(parsed) && parsed > 0) {
                price = parsed;
              }
            }
          }
        }
      }
    }

    const finalPrice = price !== null && !isNaN(price) ? price : null;
    const finalOriginalPrice =
      originalPrice !== null && !isNaN(originalPrice) ? originalPrice : null;
    const finalCurrency = currency ?? null;

    if (finalPrice === null && finalOriginalPrice === null) {
      return null;
    }

    // 🎯 تم تحويل source إلى نوع متوافق مع SourceMetadata لمنع الخطأ
    return {
      name: 'price',
      value: {
        price: finalPrice,
        originalPrice: finalOriginalPrice,
        currency: finalCurrency,
      },
      confidence: 1.0,
      source: {
        name: 'PriceExtractor',
        type: 'extractor',
      } as any,
      sourceKey: detectedSourceKey,
      metadata: {},
    };
  }
}