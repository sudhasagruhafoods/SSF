// ============================================================
// Memoized Popularity & Rating Hook
// Computes real-time popularity metrics & dynamic ratings from
// real orders & approved reviews without hardcoded product IDs.
// ============================================================
import { useMemo } from 'react';
import { useProductStore } from '@/hooks/useProductStore';
import { useOrderStore } from '@/hooks/useOrderStore';
import { useReviewStore } from '@/hooks/useReviewStore';
import {
  computeAllProductPopularity,
  type ProductPopularityMetrics,
} from '@/services/popularityService';
import { calculateProductRatingSummary, type ProductRatingSummary } from '@/services/reviewService';

export function useAllProductsPopularity(): Record<string, ProductPopularityMetrics> {
  const products = useProductStore((s) => s.products);
  const orders = useOrderStore((s) => s.orders);
  const reviews = useReviewStore((s) => s.reviews);
  const popularityConfig = useReviewStore((s) => s.popularityConfig);
  const popularityOverrides = useReviewStore((s) => s.popularityOverrides);

  return useMemo(
    () =>
      computeAllProductPopularity(
        products,
        orders,
        reviews,
        popularityConfig,
        popularityOverrides
      ),
    [products, orders, reviews, popularityConfig, popularityOverrides]
  );
}

export function useProductLiveMetrics(
  productId: string,
  productSlug?: string,
  productName?: string
): {
  popularity: ProductPopularityMetrics | undefined;
  ratingSummary: ProductRatingSummary;
} {
  const allPopularity = useAllProductsPopularity();
  const reviews = useReviewStore((s) => s.reviews);

  const ratingSummary = useMemo(
    () => calculateProductRatingSummary(reviews, productId, productSlug, productName),
    [reviews, productId, productSlug, productName]
  );

  return {
    popularity: allPopularity[productId],
    ratingSummary,
  };
}
