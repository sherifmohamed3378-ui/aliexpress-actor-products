import { SourceType } from '../../constants/ConfidenceWeights.js';
import { SIGNAL_DICTIONARY } from '../../constants/SignalKeys.js';
import { BaseExtractor } from '../../core/extraction/BaseExtractor.js';
import { TextNormalizer } from '../../normalizers/TextNormalizer.js';
import type { ExtractionContext } from '../../core/extraction/ExtractionContext.js';
import type { FoundEntry } from '../../types/discovery/DiscoveryTypes.js';
import type { Field } from '../../types/common/Field.js';
import type { SourceMetadata } from '../../types/common/Source.js';

// 🛑 BLOCKLIST: UI labels that contaminate title extraction
const TITLE_BLOCKLIST = new Set([
    'Shipping',
    'Contact',
    'Visit Store',
    'Visit store',
    'Add to Cart',
    'Add to cart',
    'Buy Now',
    'Buy now',
    'Chat',
    'Message',
    'Follow',
    'Share',
    'Report',
    'الشحن',
    'اتصل',
    'زيارة المتجر',
    'أضف إلى السلة',
    'اشترِ الآن',
    'محادثة',
    'مشاركة',
    'إبلاغ',
]);

function isBlockedTitle(value: string): boolean {
    if (!value || value.trim().length < 3) {
        return true;
    }

    const trimmed = value.trim();

    return (
        TITLE_BLOCKLIST.has(trimmed) ||
        TITLE_BLOCKLIST.has(trimmed.toLowerCase())
    );
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
    return typeof value === 'object' && value !== null;
}

interface DiscoverySource {
    id?: string;
    type?: string;
    data?: unknown;
}

interface DiscoveryLike {
    sources?: DiscoverySource[];
}

function getDiscovery(
    context: ExtractionContext,
): DiscoveryLike | undefined {
    const record = context as unknown as UnknownRecord;
    const discovery = record.discovery;

    if (!isRecord(discovery)) {
        return undefined;
    }

    const sources = discovery.sources;

    if (!Array.isArray(sources)) {
        return undefined;
    }

   const normalizedSources: DiscoverySource[] = sources
    .filter(isRecord)
    .map((source) => {
        const normalized: DiscoverySource = {};

        if (typeof source.id === 'string') {
            normalized.id = source.id;
        }

        if (typeof source.type === 'string') {
            normalized.type = source.type;
        }

        if ('data' in source) {
            normalized.data = source.data;
        }

        return normalized;
    });

    return {
        sources: normalizedSources,
    };
}

function getNestedRecord(
    value: unknown,
    key: string,
): UnknownRecord | undefined {
    if (!isRecord(value)) {
        return undefined;
    }

    const nested = value[key];

    return isRecord(nested)
        ? nested
        : undefined;
}

function getString(
    value: unknown,
    key: string,
): string | undefined {
    if (!isRecord(value)) {
        return undefined;
    }

    const result = value[key];

    return typeof result === 'string'
        ? result
        : undefined;
}

export class TitleExtractor extends BaseExtractor {
    readonly id: string = 'title';

    readonly signals =
        SIGNAL_DICTIONARY['productTitle'] ??
        ['subject', 'title', 'productTitle'];

    protected override parseEntry(
        entry: FoundEntry,
    ): string | null {
        if (typeof entry.value === 'string') {
            const value = entry.value.trim();

            if (value.length < 5) {
                return null;
            }

            if (value.length > 500) {
                return null;
            }

            if (value.startsWith('http')) {
                return null;
            }

            if (isBlockedTitle(value)) {
                return null;
            }

            return TextNormalizer.normalize(value);
        }

        const normalized =
            TextNormalizer.normalize(entry.value);

        if (
            normalized &&
            normalized.length >= 5 &&
            normalized.length <= 500
        ) {
            if (isBlockedTitle(normalized)) {
                return null;
            }

            return normalized;
        }

        return null;
    }

    public override validate(
        value: string,
    ): boolean {
        if (
            !value ||
            typeof value !== 'string'
        ) {
            return false;
        }

        if (
            value.length < 3 ||
            value.length > 500
        ) {
            return false;
        }

        if (isBlockedTitle(value)) {
            return false;
        }

        return true;
    }

    public override async extract(
        context: ExtractionContext,
    ): Promise<Field<string> | null> {
        /*
         * ============================================================
         * PRIORITY 1 — API Network Response
         * ============================================================
         */

        const discovery =
            getDiscovery(context);

        if (discovery?.sources) {
            for (const source of discovery.sources) {
                if (
                    source.type !==
                        'NETWORK_RESPONSE' ||
                    !source.data
                ) {
                    continue;
                }

                const data =
                    source.data;

                if (!isRecord(data)) {
                    continue;
                }

                const responseData =
                    getNestedRecord(
                        data,
                        'data',
                    );

                const result =
                    getNestedRecord(
                        responseData ??
                            data,
                        'result',
                    );

                if (!result) {
                    continue;
                }

                const productTitle =
                    getNestedRecord(
                        result,
                        'PRODUCT_TITLE',
                    );

                const apiTitle =
                    productTitle
                        ? getString(
                              productTitle,
                              'text',
                          )
                        : undefined;

                if (!apiTitle) {
                    continue;
                }

                const trimmedTitle =
                    apiTitle.trim();

                if (
                    trimmedTitle.length < 5 ||
                    isBlockedTitle(
                        trimmedTitle,
                    )
                ) {
                    continue;
                }

                const normalized =
                    TextNormalizer.normalize(
                        trimmedTitle,
                    );

                if (!normalized) {
                    continue;
                }

                const sourceMetadata: SourceMetadata =
                    {
                        sourceType:
                            SourceType.NETWORK_RESPONSE,
                        sourceKey:
                            'api.PRODUCT_TITLE.text',
                        path:
                            'network.mtop.aliexpress.pdp.pc.query',
                        collectorId:
                            source.id ??
                            'NetworkResponseCollector',
                        timestamp: Date.now(),
                        depth: 0,
                    };

                return {
                    value: normalized,
                    confidence: 1.0,
                    source: sourceMetadata,
                    sourceKey:
                        'api.PRODUCT_TITLE.text',
                    metadata: {
                        extractionTimeMs: 0,
                        traversalDepth: 0,
                        alternativesConsidered: 0,
                        normalizationApplied: [
                            'TextNormalizer',
                        ],
                        validationPassed: true,
                    },
                };
            }
        }

        /*
         * ============================================================
         * PRIORITY 2 — Standard extraction
         * ============================================================
         */

        const standardResult =
            await super.extract(context);

        if (
    standardResult &&
    typeof standardResult.value === 'string' &&
    !isBlockedTitle(standardResult.value)
) {
    return standardResult as Field<string>;
}

        /*
         * ============================================================
         * PRIORITY 3 — HTML fallback
         * ============================================================
         */

        const html =
            context.getHtml?.() ?? '';

        if (!html) {
            return null;
        }

        let extractedTitle:
            string | null = null;

        let fallbackSource =
            'unknown';

        /*
         * 3a: LD+JSON
         */

        const ldJsonMatches =
            html.match(
                /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
            );

        if (ldJsonMatches) {
            for (const scriptTag of ldJsonMatches) {
                try {
                    const jsonContent =
                        scriptTag.replace(
                            /<\/?script[^>]*>/gi,
                            '',
                        );

                    const parsed: unknown =
                        JSON.parse(
                            jsonContent,
                        );

                    if (!isRecord(parsed)) {
                        continue;
                    }

                    const name =
                        typeof parsed.name ===
                        'string'
                            ? parsed.name
                            : typeof parsed.headline ===
                                'string'
                              ? parsed.headline
                              : undefined;

                    if (
                        name &&
                        name.trim().length >= 5 &&
                        !isBlockedTitle(
                            name,
                        )
                    ) {
                        extractedTitle =
                            name.trim();

                        fallbackSource =
                            'ldjson.name';

                        break;
                    }
                } catch {
                    // Ignore malformed JSON.
                }
            }
        }

        /*
         * 3b: Meta tags
         */

        if (!extractedTitle) {
            const ogTitleMatch =
                html.match(
                    /<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i,
                ) ??
                html.match(
                    /<meta[^>]*name="twitter:title"[^>]*content="([^"]+)"/i,
                );

            if (
                ogTitleMatch?.[1]
            ) {
                const metaTitle =
                    ogTitleMatch[1].trim();

                if (
                    !isBlockedTitle(
                        metaTitle,
                    )
                ) {
                    extractedTitle =
                        metaTitle;

                    fallbackSource =
                        'meta.og:title';
                }
            }
        }

        /*
         * 3c: HTML title
         */

        if (!extractedTitle) {
            const titleMatch =
                html.match(
                    /<title>([^<]+)<\/title>/i,
                );

            if (titleMatch?.[1]) {
                const titleTag =
                    titleMatch[1]
                        .replace(
                            /\s*\|\s*AliExpress.*$/i,
                            '',
                        )
                        .trim();

                if (
                    titleTag.length >= 5 &&
                    !isBlockedTitle(
                        titleTag,
                    )
                ) {
                    extractedTitle =
                        titleTag;

                    fallbackSource =
                        'html.title';
                }
            }
        }

        if (!extractedTitle) {
            return null;
        }

        const normalized =
            TextNormalizer.normalize(
                extractedTitle,
            );

        if (
            !normalized ||
            normalized.length < 3 ||
            normalized.length > 500 ||
            isBlockedTitle(normalized)
        ) {
            return null;
        }

        const sourceType =
            fallbackSource ===
            'ldjson.name'
                ? SourceType.LD_JSON
                : fallbackSource ===
                    'meta.og:title'
                  ? SourceType.META_TAG
                  : SourceType.DOM_FALLBACK;

        const confidence =
            fallbackSource ===
            'ldjson.name'
                ? 0.80
                : fallbackSource ===
                    'meta.og:title'
                  ? 0.70
                  : 0.40;

        const sourceMetadata: SourceMetadata =
            {
                sourceType,
                sourceKey:
                    fallbackSource,
                path: 'html',
                collectorId:
                    'TitleExtractor',
                timestamp: Date.now(),
                depth: 0,
            };

        return {
            value: normalized,
            confidence,
            source: sourceMetadata,
            sourceKey:
                fallbackSource,
            metadata: {
                extractionTimeMs: 0,
                traversalDepth: 0,
                alternativesConsidered: 0,
                normalizationApplied: [
                    'TextNormalizer',
                ],
                validationPassed: true,
            },
        };
    }
}