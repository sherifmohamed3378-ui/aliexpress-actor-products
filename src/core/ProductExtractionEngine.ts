/**
 * ProductExtractionEngine.ts
 */

import { BrandExtractor, ModelExtractor } from '../extractors/product/BrandExtractor.js';
import { BreadcrumbExtractor } from '../extractors/product/BreadcrumbExtractor.js';
import { CategoryExtractor, CategoryIdsExtractor } from '../extractors/product/CategoryExtractor.js';
import { ProductIdExtractor } from '../extractors/product/ProductIdExtractor.js';
import { SubtitleExtractor } from '../extractors/product/SubtitleExtractor.js';
import { TitleExtractor } from '../extractors/product/TitleExtractor.js';
import { logger, type ILogger } from '../utils/Logger.js';
import { DEFAULT_ENGINE_CONFIG } from './config/EngineConfig.js';
import { CompositeCollector } from './discovery/collectors/CompositeCollector.js';
import { ExtractionContext } from './extraction/ExtractionContext.js';
import { ExtractorRegistry } from './extraction/ExtractorRegistry.js';
import { ResultMerger } from './merger/ResultMerger.js';
import { ProductValidator } from './validation/ProductValidator.js';
import { Pipeline } from './pipeline/Pipeline.js';
import { PipelineRunner } from './pipeline/PipelineRunner.js';
import { CollectionStage } from './pipeline/stages/CollectionStage.js';
import { IndexingStage } from './pipeline/stages/IndexingStage.js';
import { ExtractionStage } from './pipeline/stages/ExtractionStage.js';
import { MergingStage } from './pipeline/stages/MergingStage.js';
import { NormalizationStage } from './pipeline/stages/NormalizationStage.js';
import { ValidationStage } from './pipeline/stages/ValidationStage.js';
import type { PipelineContext } from './pipeline/PipelineStage.js';

// Imports
import { UrlExtractor, CanonicalUrlExtractor } from '../extractors/product/UrlExtractor.js';
import { DescriptionExtractor, HtmlDescriptionExtractor } from '../extractors/product/DescriptionExtractor.js';
import { OriginalPriceExtractor, SalePriceExtractor, PriceRangeExtractor } from '../extractors/price/OriginalPriceExtractor.js';
import { CurrencyExtractor, CurrencySymbolExtractor, DiscountExtractor } from '../extractors/price/CurrencyExtractor.js';
import { CouponExtractor, PromotionExtractor, FlashDealsExtractor } from '../extractors/price/CouponExtractor.js';
import { ChoiceBadgeExtractor, PlusBadgeExtractor, TopBrandBadgeExtractor } from '../extractors/badges/BadgeExtractor.js';
import { StockExtractor, InventoryExtractor, AvailabilityExtractor, WarehouseExtractor } from '../extractors/inventory/StockExtractor.js';
import { OrdersExtractor, SalesExtractor, WishlistExtractor, FavoriteCountExtractor } from '../extractors/orders/OrdersExtractor.js';
import {
  ShipFromExtractor,
  ShipsToExtractor,
  EstimatedDeliveryExtractor,
  DeliveryRangeExtractor,
  ShippingCompaniesExtractor,
  ShippingCostExtractor,
  ShippingCurrencyExtractor,
  ShippingMethodsExtractor,
} from '../extractors/shipping/ShippingExtractor.js';
import {
  SellerExtractor,
  StoreExtractor,
  StoreIdExtractor,
  StoreUrlExtractor,
  StoreLevelExtractor,
  FollowersExtractor,
  PositiveFeedbackExtractor,
} from '../extractors/seller/SellerExtractor.js';
import {
  ReviewCountExtractor,
  AverageRatingExtractor,
  RatingBreakdownExtractor,
  ReviewTagsExtractor,
} from '../extractors/rating/RatingExtractor.js';
import {
  ImagesExtractor,
  MainImageExtractor,
  GalleryExtractor,
  VariantImagesExtractor,
  SkuImagesExtractor,
  VideosExtractor,
  VideoThumbnailExtractor,
  VideoDurationExtractor,
} from '../extractors/media/MediaExtractor.js';
import {
  SpecificationsExtractor,
  AttributesExtractor,
  PackageContentsExtractor,
  DimensionsExtractor,
  WeightExtractor,
} from '../extractors/specifications/SpecificationExtractor.js';
import {
  SkuPropertiesExtractor,
  SkuMappingExtractor,
  SkuInventoryExtractor,
  SkuPricesExtractor,
  SkuIdsExtractor,
  SkuPromotionsExtractor,
} from '../extractors/sku/SkuExtractor.js';

import type { EngineConfig } from './config/EngineConfig.js';
import type { DiscoveryContext } from '../types/discovery/DiscoveryTypes.js';
import type { AliExpressProduct } from '../types/product/Product.js';
import type { IExtractor } from './extraction/IExtractor.js';

export interface ExtractionInput {
  readonly url: string;
  readonly html?: string;
  readonly windowObjects?: Record<string, unknown>;
  readonly networkResponses?: readonly { url: string; body: unknown }[];
}

export interface ExtractionResult {
  readonly product: AliExpressProduct;
  readonly discovery: DiscoveryContext;
  readonly errors: readonly Error[];
  readonly warnings: readonly string[];
  readonly performance: {
    readonly totalTimeMs: number;
    readonly collectionTimeMs: number;
    readonly indexingTimeMs: number;
    readonly extractionTimeMs: number;
    readonly mergingTimeMs: number;
    readonly validationTimeMs: number;
    readonly sources: number;
    readonly fields: number;
    readonly averageConfidence: number;
  };
}

export class ProductExtractionEngine {
  private readonly config: EngineConfig;
  private readonly registry: ExtractorRegistry;
  private readonly collector: CompositeCollector;
  private readonly merger: ResultMerger;
  private readonly validator: ProductValidator;
  private readonly logger: ILogger;

  constructor(config?: Partial<EngineConfig>, customRegistry?: ExtractorRegistry) {
    this.config = { ...DEFAULT_ENGINE_CONFIG, ...config };
    this.logger = logger.child('ProductExtractionEngine');
    this.collector = new CompositeCollector();
    this.merger = new ResultMerger();
    this.validator = new ProductValidator();
    this.registry = customRegistry ?? this.createDefaultRegistry();
  }

  private createDefaultRegistry(): ExtractorRegistry {
    const registry = new ExtractorRegistry();
    const rawExtractors = [
      TitleExtractor, SubtitleExtractor, ProductIdExtractor, UrlExtractor, CanonicalUrlExtractor,
      CategoryExtractor, CategoryIdsExtractor, BreadcrumbExtractor, BrandExtractor, ModelExtractor,
      DescriptionExtractor, HtmlDescriptionExtractor, OriginalPriceExtractor,
      SalePriceExtractor, PriceRangeExtractor, CurrencyExtractor, CurrencySymbolExtractor,
      DiscountExtractor, CouponExtractor, PromotionExtractor, FlashDealsExtractor,
      ChoiceBadgeExtractor, PlusBadgeExtractor, TopBrandBadgeExtractor, StockExtractor,
      InventoryExtractor, AvailabilityExtractor, WarehouseExtractor, OrdersExtractor, SalesExtractor,
      WishlistExtractor, FavoriteCountExtractor, ShipFromExtractor, ShipsToExtractor,
      EstimatedDeliveryExtractor, DeliveryRangeExtractor, ShippingCompaniesExtractor, ShippingCostExtractor,
      ShippingCurrencyExtractor, ShippingMethodsExtractor, SellerExtractor, StoreExtractor,
      StoreIdExtractor, StoreUrlExtractor, StoreLevelExtractor, FollowersExtractor,
      PositiveFeedbackExtractor, ReviewCountExtractor, AverageRatingExtractor, RatingBreakdownExtractor,
      ReviewTagsExtractor, ImagesExtractor, MainImageExtractor, GalleryExtractor, VariantImagesExtractor,
      SkuImagesExtractor, VideosExtractor, VideoThumbnailExtractor, VideoDurationExtractor,
      SpecificationsExtractor, AttributesExtractor, PackageContentsExtractor, DimensionsExtractor,
      WeightExtractor, SkuPropertiesExtractor, SkuMappingExtractor, SkuInventoryExtractor,
      SkuPricesExtractor, SkuIdsExtractor, SkuPromotionsExtractor,
    ];

    const instances: IExtractor<unknown>[] = [];

    for (const Ext of rawExtractors) {
      if (!Ext) continue;

      try {
        let instance: IExtractor<unknown> | null = null;

        if (typeof Ext === 'function') {
          instance = new (Ext as unknown as new () => IExtractor<unknown>)();
        } else if (typeof Ext === 'object' && Ext !== null) {
          instance = Ext as IExtractor<unknown>;
        }

        if (!instance) continue;

        // ✅ FIX: Inject canExtract if missing (safety net for all extractors)
        if (typeof (instance as any).canExtract !== 'function') {
          (instance as any).canExtract = () => true;
        }

        // ✅ FIX: Also ensure extract exists
        if (typeof (instance as any).extract !== 'function') {
          this.logger.error(`Extractor ${Ext.name || 'unknown'} missing extract method. Skipping.`);
          continue;
        }

        instances.push(instance);
      } catch (err) {
        console.error(`[DEBUG] Failed to instantiate ${Ext.name}:`, err);
        this.logger.error(`Failed to instantiate extractor: ${Ext.name}`, { error: String(err) });
      }
    }

    registry.registerMany(instances);
    this.logger.info(`Registered ${instances.length} extractors out of ${rawExtractors.length}`);
    return registry;
  }

  async extract(input: ExtractionInput): Promise<ExtractionResult> {
    const overallStart = Date.now();
    const pipelineContext: PipelineContext = {
      url: input.url,
      ...(input.html !== undefined ? { html: input.html } : {}),
      ...(input.windowObjects !== undefined ? { windowObjects: input.windowObjects } : {}),
      ...(input.networkResponses !== undefined ? { networkResponses: input.networkResponses } : {}),
      config: this.config,
      startTime: overallStart,
      metadata: new Map(),
    };

    const pipeline = new Pipeline<void, AliExpressProduct>('aliexpress-extraction')
      .addStage(new CollectionStage(this.collector))
      .addStage(new IndexingStage())
      .addStage(new ExtractionStage(this.registry))
      .addStage(new MergingStage(this.merger))
      .addStage(new NormalizationStage())
      .addStage(new ValidationStage(this.validator));

    const runner = new PipelineRunner({ timeoutMs: this.config.timeoutMs, retries: 0 });
    const pipelineResult = await runner.run(pipeline, pipelineContext, undefined);

    const findDuration = (stageId: string): number => {
      const stage = pipelineResult.stageResults.find(r => r.stageId === stageId);
      return stage?.durationMs ?? 0;
    };

    const finalProduct = pipelineResult.finalOutput as AliExpressProduct | undefined;

    if (!finalProduct) {
      throw new Error(`Extraction pipeline failed: ${pipelineResult.errors.map(e => e.message).join(', ')}`);
    }

    const collectionStage = pipelineResult.stageResults.find(r => r.stageId === 'collection');
    const discovery = (collectionStage?.data as DiscoveryContext) ?? {
      sources: [],
      url: input.url,
      timestamp: Date.now(),
    };

    const fieldsCount = Object.values(finalProduct).filter(v => v !== null && typeof v === 'object' && 'value' in (v as object)).length;

    const performance = {
      totalTimeMs: Date.now() - overallStart,
      collectionTimeMs: findDuration('collection'),
      indexingTimeMs: findDuration('indexing'),
      extractionTimeMs: findDuration('extraction'),
      mergingTimeMs: findDuration('merging'),
      validationTimeMs: findDuration('validation'),
      sources: discovery.sources.length,
      fields: fieldsCount,
      averageConfidence: finalProduct._extractionMeta?.averageConfidence ?? 0,
    };

    return {
      product: {
        ...finalProduct,
        _extractionMeta: {
          totalSources: discovery.sources.length,
          totalFields: fieldsCount,
          averageConfidence: performance.averageConfidence,
          extractionTimeMs: performance.totalTimeMs,
        },
        ...(this.config.includeRawData ? { _raw: discovery } : {}),
      },
      discovery,
      errors: pipelineResult.errors,
      warnings: pipelineResult.warnings,
      performance,
    };
  }

  getRegistry(): ExtractorRegistry {
    return this.registry;
  }

  getConfig(): EngineConfig {
    return this.config;
  }
}

let defaultEngine: ProductExtractionEngine | undefined;

export function getDefaultEngine(config?: Partial<EngineConfig>): ProductExtractionEngine {
  if (!defaultEngine || config) {
    defaultEngine = new ProductExtractionEngine(config);
  }
  return defaultEngine;
}