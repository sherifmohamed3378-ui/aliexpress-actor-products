/**
 * AliExpress Price Extractor
 * Fully compliant with IExtractor async interface and SourceMetadata structure.
 */

import { SourceType } from '../../constants/ConfidenceWeights.js';
import type { ExtractionContext } from '../../core/extraction/ExtractionContext.js';
import type { Field } from '../../types/common/Field.js';

export interface PriceExtractorResult {
    amount: number | null;
    originalAmount: number | null;
    currency: string | null;
}

interface NetworkResponse {
    url: string;
    body: string;
}

interface PriceValue {
    value?: string | number;
    currency?: string;
}

interface SkuPriceInfo {
    salePrice?: PriceValue;
    salePriceString?: string;
    originalPrice?: PriceValue;
    originalPriceStr?: string;
}

interface PriceModule {
    minActivityAmount?: PriceValue;
    minAmount?: PriceValue;
    maxAmount?: PriceValue;
    origPrice?: PriceValue;
    currencyCode?: string;
    skuPriceList?: Array<{
        skuVal?: {
            actSkuPrice?: PriceValue;
            skuPrice?: PriceValue;
        };
    }>;
}

interface AepPriceComponent {
    discountPrice?: PriceValue;
    minAmount?: PriceValue;
    price?: PriceValue;
    origPrice?: PriceValue;
    maxAmount?: PriceValue;
    currencyCode?: string;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
    return typeof value === 'object' && value !== null;
}

function getRecordValue(
    object: UnknownRecord,
    key: string,
): unknown {
    return object[key];
}

function getString(
    object: UnknownRecord,
    key: string,
): string | undefined {
    const value = object[key];
    return typeof value === 'string' ? value : undefined;
}

function getNumberOrString(
    object: UnknownRecord,
    key: string,
): number | string | undefined {
    const value = object[key];

    if (typeof value === 'number' || typeof value === 'string') {
        return value;
    }

    return undefined;
}

export class PriceExtractor {
    public readonly id = 'price';
    public readonly name = 'price';

    public readonly signals = [
        'price',
        'priceModule',
        'runParams',
        '**AEP_DATA**',
        'salePrice',
    ];

    public async extractMany(
        context: ExtractionContext,
    ): Promise<Field<PriceExtractorResult>[]> {
        const single = await this.extract(context);
        return single ? [single] : [];
    }

    public canExtract(_context: ExtractionContext): boolean {
        return true;
    }

    public async extract(
        context: ExtractionContext,
    ): Promise<Field<PriceExtractorResult> | null> {
        let windowObjects: Record<string, unknown> = {};
        let html = '';
        let networkResponses: NetworkResponse[] = [];
        let detectedSourceKey: string | null = null;
        let detectedSourceType: SourceType = SourceType.HEURISTIC;

        /*
         * ============================================================
         * Normalize ExtractionContext
         * ============================================================
         */

        const contextRecord = context as unknown as UnknownRecord;

        const discovery = getRecordValue(contextRecord, 'discovery');

        if (isRecord(discovery)) {
            const sources = getRecordValue(discovery, 'sources');

            if (Array.isArray(sources)) {
                for (const source of sources) {
                    if (!isRecord(source)) {
                        continue;
                    }

                    const data = getRecordValue(source, 'data');

                    if (isRecord(data)) {
                        Object.assign(windowObjects, data);
                    }
                }
            }

           const getHtml = getRecordValue(contextRecord, 'getHtml');

if (typeof getHtml === 'function') {
    const result = getHtml.call(context);

    if (typeof result === 'string') {
        html = result;
    }
}

            const responses = getRecordValue(
                contextRecord,
                'networkResponses',
            );

            if (Array.isArray(responses)) {
                networkResponses = responses.filter(
                    (response): response is NetworkResponse =>
                        isRecord(response) &&
                        typeof response.url === 'string' &&
                        typeof response.body === 'string',
                );
            }
        } else {
            const contextWindowObjects = getRecordValue(
                contextRecord,
                'windowObjects',
            );

            if (isRecord(contextWindowObjects)) {
                windowObjects = contextWindowObjects;
            }

            const contextHtml = getRecordValue(contextRecord, 'html');

            if (typeof contextHtml === 'string') {
                html = contextHtml;
            }

            const responses = getRecordValue(
                contextRecord,
                'networkResponses',
            );

            if (Array.isArray(responses)) {
                networkResponses = responses.filter(
                    (response): response is NetworkResponse =>
                        isRecord(response) &&
                        typeof response.url === 'string' &&
                        typeof response.body === 'string',
                );
            }
        }

        let amount: number | null = null;
        let originalAmount: number | null = null;
        let currency: string | null = null;

        /*
         * ============================================================
         * 1. HIGHEST PRIORITY
         * AliExpress PDP API
         * ============================================================
         */

        if (amount === null) {
            for (const response of networkResponses) {
                try {
                    const parsedBody: unknown = JSON.parse(response.body);

                    if (!isRecord(parsedBody)) {
                        continue;
                    }

                    const data = getRecordValue(parsedBody, 'data');

                    const result =
                        isRecord(data)
                            ? getRecordValue(data, 'result')
                            : getRecordValue(parsedBody, 'result');

                    if (!isRecord(result)) {
                        continue;
                    }

                    const price = getRecordValue(result, 'PRICE');

                    if (!isRecord(price)) {
                        continue;
                    }

                    const skuMap = getRecordValue(
                        price,
                        'skuIdStrPriceInfoMap',
                    );

                    if (!isRecord(skuMap)) {
                        continue;
                    }

                    const sku = getRecordValue(result, 'SKU');

                    const selectedSkuId =
                        isRecord(sku)
                            ? getString(sku, 'selectedSkuIdStr')
                            : undefined;

                    const firstSkuId = Object.keys(skuMap)[0];

                    const skuId = selectedSkuId ?? firstSkuId;

                    if (!skuId) {
                        continue;
                    }

                    const skuPrice = getRecordValue(skuMap, skuId);

                    if (!isRecord(skuPrice)) {
                        continue;
                    }

                    detectedSourceKey =
                        'api.PRICE.skuIdStrPriceInfoMap';

                    detectedSourceType =
                        SourceType.NETWORK_RESPONSE;

                    /*
                     * Sale price
                     */

                    const salePrice = getRecordValue(
                        skuPrice,
                        'salePrice',
                    );

                    if (isRecord(salePrice)) {
                        const value = getNumberOrString(
                            salePrice,
                            'value',
                        );

                        amount = this.parsePositiveNumber(value);
                    }

                    if (amount === null) {
                        const salePriceString = getString(
                            skuPrice,
                            'salePriceString',
                        );

                        if (salePriceString) {
                            amount =
                                this.cleanPriceString(
                                    salePriceString,
                                );
                        }
                    }

                    /*
                     * Original price
                     */

                    const originalPrice = getRecordValue(
                        skuPrice,
                        'originalPrice',
                    );

                    if (isRecord(originalPrice)) {
                        const value = getNumberOrString(
                            originalPrice,
                            'value',
                        );

                        originalAmount =
                            this.parsePositiveNumber(value);

                        currency =
                            getString(
                                originalPrice,
                                'currency',
                            ) ?? null;
                    }

                    if (originalAmount === null) {
                        const originalPriceString =
                            getString(
                                skuPrice,
                                'originalPriceStr',
                            );

                        if (originalPriceString) {
                            originalAmount =
                                this.cleanPriceString(
                                    originalPriceString,
                                );
                        }
                    }

                    /*
                     * Currency fallback
                     */

                    if (!currency) {
                        const salePriceString =
                            getString(
                                skuPrice,
                                'salePriceString',
                            );

                        if (salePriceString) {
                            currency =
                                this.detectCurrency(
                                    salePriceString,
                                );
                        }
                    }

                    if (amount !== null && amount > 0) {
                        break;
                    }
                } catch {
                    // Ignore malformed network responses.
                }
            }
        }

        /*
         * ============================================================
         * 2. Direct salePrice
         * ============================================================
         */

        if (amount === null) {
            const salePrice = windowObjects.salePrice;

            if (salePrice !== undefined) {
                const parsed =
                    this.parsePositiveNumber(salePrice);

                if (parsed !== null) {
                    amount = parsed;
                    detectedSourceKey = 'salePrice';
                    detectedSourceType =
                        SourceType.WINDOW_OBJECT;
                }
            }
        }

        /*
         * ============================================================
         * 3. Direct price
         * ============================================================
         */

        if (amount === null) {
            const price = windowObjects.price;

            if (price !== undefined) {
                const rawPrice = String(price);
                const numericMatch =
                    rawPrice.match(/-?\d+(?:\.\d+)?/);

                if (numericMatch?.[0]) {
                    const parsed =
                        this.parsePositiveNumber(
                            numericMatch[0],
                        );

                    if (parsed !== null) {
                        amount = parsed;
                        detectedSourceKey = 'price';
                        detectedSourceType =
                            SourceType.WINDOW_OBJECT;
                    }
                }
            }
        }

        /*
         * ============================================================
         * 4. window.runParams
         * ============================================================
         */

        if (amount === null) {
            const runParams = windowObjects.runParams;

            if (isRecord(runParams)) {
                const data = getRecordValue(
                    runParams,
                    'data',
                );

                if (isRecord(data)) {
                    const priceModule =
                        getRecordValue(
                            data,
                            'priceModule',
                        );

                    if (isRecord(priceModule)) {
                        detectedSourceKey =
                            'runParams.data.priceModule';

                        detectedSourceType =
                            SourceType.WINDOW_OBJECT;

                        const minActivityAmount =
                            getRecordValue(
                                priceModule,
                                'minActivityAmount',
                            );

                        const minAmount =
                            getRecordValue(
                                priceModule,
                                'minAmount',
                            );

                        const skuPriceList =
                            getRecordValue(
                                priceModule,
                                'skuPriceList',
                            );

                        const maxAmount =
                            getRecordValue(
                                priceModule,
                                'maxAmount',
                            );

                        const currentCandidates: unknown[] = [
                            this.getValue(
                                minActivityAmount,
                            ),
                            this.getValue(
                                minAmount,
                            ),
                        ];

                        if (Array.isArray(skuPriceList)) {
                            const firstSku =
                                skuPriceList[0];

                            if (isRecord(firstSku)) {
                                const skuVal =
                                    getRecordValue(
                                        firstSku,
                                        'skuVal',
                                    );

                                if (isRecord(skuVal)) {
                                    currentCandidates.push(
                                        this.getValue(
                                            getRecordValue(
                                                skuVal,
                                                'actSkuPrice',
                                            ),
                                        ),
                                    );

                                    currentCandidates.push(
                                        this.getValue(
                                            getRecordValue(
                                                skuVal,
                                                'skuPrice',
                                            ),
                                        ),
                                    );
                                }
                            }
                        }

                        currentCandidates.push(
                            this.getValue(maxAmount),
                        );

                        for (const candidate of currentCandidates) {
                            const parsed =
                                this.parsePositiveNumber(
                                    candidate,
                                );

                            if (parsed !== null) {
                                amount = parsed;
                                break;
                            }
                        }

                        const originalCandidates: unknown[] = [
                            this.getValue(maxAmount),
                            this.getValue(
                                getRecordValue(
                                    priceModule,
                                    'origPrice',
                                ),
                            ),
                        ];

                        for (const candidate of originalCandidates) {
                            const parsed =
                                this.parsePositiveNumber(
                                    candidate,
                                );

                            if (parsed !== null) {
                                originalAmount = parsed;
                                break;
                            }
                        }

                        const minAmountRecord =
                            isRecord(minAmount)
                                ? minAmount
                                : null;

                        currency =
                            (minAmountRecord
                                ? getString(
                                      minAmountRecord,
                                      'currency',
                                  )
                                : undefined) ??
                            getString(
                                priceModule,
                                'currencyCode',
                            ) ??
                            null;
                    }
                }
            }
        }

        /*
         * ============================================================
         * 5. window.__AEP_DATA__
         * ============================================================
         */

        if (amount === null) {
            const aep =
                windowObjects.__AEP_DATA__;

            if (isRecord(aep)) {
                const productInfoComponent =
                    getRecordValue(
                        aep,
                        'productInfoComponent',
                    );

                let priceComponent: unknown;

                if (isRecord(productInfoComponent)) {
                    priceComponent =
                        getRecordValue(
                            productInfoComponent,
                            'priceComponent',
                        );
                }

                priceComponent ??=
                    getRecordValue(
                        aep,
                        'priceComponent',
                    );

                priceComponent ??=
                    getRecordValue(
                        aep,
                        'priceModule',
                    );

                if (isRecord(priceComponent)) {
                    detectedSourceKey =
                        'window.__AEP_DATA__.priceComponent';

                    detectedSourceType =
                        SourceType.WINDOW_OBJECT;

                    const currentCandidates = [
                        getRecordValue(
                            priceComponent,
                            'discountPrice',
                        ),
                        getRecordValue(
                            priceComponent,
                            'minAmount',
                        ),
                        getRecordValue(
                            priceComponent,
                            'price',
                        ),
                    ];

                    for (const candidate of currentCandidates) {
                        const parsed =
                            this.parsePositiveNumber(
                                this.getValue(candidate),
                            );

                        if (parsed !== null) {
                            amount = parsed;
                            break;
                        }
                    }

                    const originalCandidates = [
                        getRecordValue(
                            priceComponent,
                            'origPrice',
                        ),
                        getRecordValue(
                            priceComponent,
                            'maxAmount',
                        ),
                    ];

                    for (const candidate of originalCandidates) {
                        const parsed =
                            this.parsePositiveNumber(
                                this.getValue(candidate),
                            );

                        if (parsed !== null) {
                            originalAmount = parsed;
                            break;
                        }
                    }

                    const minAmount =
                        getRecordValue(
                            priceComponent,
                            'minAmount',
                        );

                    currency =
                        currency ??
                        (
                            isRecord(minAmount)
                                ? getString(
                                      minAmount,
                                      'currency',
                                  )
                                : undefined
                        ) ??
                        getString(
                            priceComponent,
                            'currencyCode',
                        ) ??
                        null;
                }
            }
        }

        /*
         * ============================================================
         * 6. HTML / Script regex fallback
         * ============================================================
         */

        if (amount === null && html.length > 0) {
            detectedSourceKey = 'raw_script_regex';
            detectedSourceType =
                SourceType.EMBEDDED_JSON;

            const minAmountMatch =
                html.match(
                    /"minAmount":\s*\{\s*"currency":\s*"([^"]+)",\s*"value":\s*([\d.]+)/,
                );

            if (
                minAmountMatch?.[1] &&
                minAmountMatch?.[2]
            ) {
                currency =
                    currency ??
                    minAmountMatch[1];

                const parsed =
                    this.parsePositiveNumber(
                        minAmountMatch[2],
                    );

                if (parsed !== null) {
                    amount = parsed;
                }
            } else {
                const formattedAmountMatch =
                    html.match(
                        /"formatedAmount":\s*"([^"]+)"/,
                    );

                if (formattedAmountMatch?.[1]) {
                    const cleaned =
                        formattedAmountMatch[1]
                            .replace(
                                /[^0-9.]/g,
                                '',
                            );

                    const parsed =
                        this.parsePositiveNumber(
                            cleaned,
                        );

                    if (parsed !== null) {
                        amount = parsed;
                    }
                }
            }
        }

        /*
         * ============================================================
         * Final validation
         * ============================================================
         */

        if (amount !== null && amount <= 0) {
            amount = null;
        }

        if (
            originalAmount !== null &&
            originalAmount <= 0
        ) {
            originalAmount = null;
        }

        if (
            amount === null &&
            originalAmount === null
        ) {
            return null;
        }

        const sourceKey =
            detectedSourceKey ?? 'unknown';

        const source = {
            sourceType: detectedSourceType,
            sourceKey,
            path: sourceKey,
            collectorId: 'PriceExtractor',
            timestamp: Date.now(),
            depth: 0,
        };

        return {
            value: {
                amount,
                originalAmount,
                currency,
            },
            confidence:
                detectedSourceType ===
                SourceType.NETWORK_RESPONSE
                    ? 1.0
                    : 0.95,
            source,
            sourceKey,
            metadata: {
                extractionTimeMs: 0,
                traversalDepth: 0,
                alternativesConsidered: 0,
                normalizationApplied: [],
                validationPassed: true,
            },
        };
    }

    private getValue(
        value: unknown,
    ): unknown {
        if (!isRecord(value)) {
            return value;
        }

        return getRecordValue(
            value,
            'value',
        );
    }

    private parsePositiveNumber(
        value: unknown,
    ): number | null {
        if (
            typeof value !== 'number' &&
            typeof value !== 'string'
        ) {
            return null;
        }

        const parsed =
            typeof value === 'number'
                ? value
                : parseFloat(value);

        if (
            Number.isNaN(parsed) ||
            parsed <= 0
        ) {
            return null;
        }

        return parsed;
    }

    private cleanPriceString(
        value: string,
    ): number | null {
        if (!value) {
            return null;
        }

        const cleaned =
            value.replace(/[^\d.]/g, '');

        return this.parsePositiveNumber(
            cleaned,
        );
    }

    private detectCurrency(
        value: string,
    ): string | null {
        if (!value) {
            return null;
        }

        if (
            value.includes('ر.س') ||
            value.includes('SAR')
        ) {
            return 'SAR';
        }

        if (
            value.includes('$') ||
            value.includes('USD')
        ) {
            return 'USD';
        }

        if (value.includes('€')) {
            return 'EUR';
        }

        if (value.includes('£')) {
            return 'GBP';
        }

        if (
            value.includes('د.إ') ||
            value.includes('AED')
        ) {
            return 'AED';
        }

        return null;
    }
}