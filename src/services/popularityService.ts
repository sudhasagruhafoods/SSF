// ============================================================
// Automated Product Popularity & Badge Classification Engine
// Dynamically computes:
// - Highly Ordered (based on real order units, unique orders, unique customers)
// - Best Seller (highest sales volume within category)
// - Top Rated (high approved customer star rating + minimum review count)
// - New Arrival (recently added product within configurable window)
// Supports Admin Console thresholds, automatic removal when criteria lapse,
// and manual badge overrides with full audit trail.
// ============================================================
import type { Product } from '@/data/products';
import type { DbOrder } from '@/services/supabase';
import { calculateProductRatingSummary, type ProductReview } from '@/services/reviewService';

export type PopularityBadgeType =
  | 'highly_ordered'
  | 'best_seller'
  | 'top_rated'
  | 'new_arrival';

export type ManualBadgeOverrideValue = PopularityBadgeType | 'none';

export interface PopularityConfig {
  autoClassificationEnabled: boolean;
  lookbackDays: number; // e.g., last 30 days
  highlyOrderedMinUnits: number;
  highlyOrderedMinUniqueOrders: number;
  highlyOrderedMinUniqueCustomers: number;
  topRatedMinRating: number;
  topRatedMinReviews: number;
  newArrivalDays: number;
  eligibleOrderStatuses: Array<DbOrder['order_status']>;
}

export const DEFAULT_POPULARITY_CONFIG: PopularityConfig = {
  autoClassificationEnabled: true,
  lookbackDays: 30,
  highlyOrderedMinUnits: 10,
  highlyOrderedMinUniqueOrders: 5,
  highlyOrderedMinUniqueCustomers: 3,
  topRatedMinRating: 4.5,
  topRatedMinReviews: 3,
  newArrivalDays: 30,
  eligibleOrderStatuses: ['delivered'],
};

export interface PopularityOverrideAuditItem {
  timestamp: string;
  actor: string;
  action: 'SET_OVERRIDE' | 'CLEAR_OVERRIDE';
  previousBadge: ManualBadgeOverrideValue | null;
  newBadge: ManualBadgeOverrideValue | null;
  reason: string;
}

export interface ProductPopularityOverride {
  productId: string;
  manualBadge: ManualBadgeOverrideValue;
  reason: string;
  overriddenBy: string;
  overriddenAt: string;
  auditTrail: PopularityOverrideAuditItem[];
}

export interface ProductPopularityMetrics {
  productId: string;
  productSlug: string;
  productName: string;
  category: string;
  totalUnitsOrdered: number;
  uniqueOrdersCount: number;
  uniqueCustomersCount: number;
  totalRevenue: number;
  averageRating: number;
  totalApprovedReviews: number;
  isHighlyOrdered: boolean;
  isBestSeller: boolean;
  isTopRated: boolean;
  isNewArrival: boolean;
  autoBadges: PopularityBadgeType[];
  activeBadges: PopularityBadgeType[];
  primaryBadge: PopularityBadgeType | null;
  classificationSource: 'automatic' | 'manual_override' | 'disabled';
  manualOverride?: ProductPopularityOverride;
  popularityScore: number;
}

export const BADGE_METADATA: Record<
  PopularityBadgeType,
  {
    label: string;
    shortLabel: string;
    customerClass: string;
    adminClass: string;
    description: string;
  }
> = {
  highly_ordered: {
    label: 'Highly Ordered',
    shortLabel: 'Highly Ordered',
    customerClass: 'bg-gradient-to-r from-orange-500 to-red-600 text-white shadow-sm',
    adminClass: 'bg-orange-500/20 text-orange-300 border border-orange-500/40',
    description: 'Meets high-order units, unique orders & customer thresholds',
  },
  best_seller: {
    label: 'Best Seller',
    shortLabel: 'Best Seller',
    customerClass: 'bg-gradient-to-r from-amber-500 to-yellow-600 text-white shadow-sm',
    adminClass: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
    description: 'Highest order volume within its product category',
  },
  top_rated: {
    label: 'Top Rated',
    shortLabel: 'Top Rated',
    customerClass: 'bg-gradient-to-r from-emerald-600 to-green-700 text-white shadow-sm',
    adminClass: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40',
    description: 'High average customer rating from approved reviews',
  },
  new_arrival: {
    label: 'New Arrival',
    shortLabel: 'New Arrival',
    customerClass: 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm',
    adminClass: 'bg-blue-500/20 text-blue-300 border border-blue-500/40',
    description: 'Newly added product in catalog',
  },
};

/**
 * Checks whether an order is eligible for popularity statistics.
 * STRICT RULE: Never include cancelled orders or failed/refunded payments.
 */
export function isOrderEligibleForPopularity(
  order: DbOrder,
  config: PopularityConfig,
  now: Date = new Date()
): boolean {
  if (!order) return false;
  if (order.order_status === 'cancelled') return false;
  if (order.payment_status === 'failed' || order.payment_status === 'refunded') return false;

  const allowedStatuses =
    Array.isArray(config.eligibleOrderStatuses) && config.eligibleOrderStatuses.length > 0
      ? config.eligibleOrderStatuses.filter((s) => s !== 'cancelled')
      : (['delivered'] as Array<DbOrder['order_status']>);

  if (!allowedStatuses.includes(order.order_status)) {
    return false;
  }

  // Enforce configurable lookback window (e.g. last 30 days)
  const lookbackDays = Math.max(1, Number(config.lookbackDays || 30));
  const orderTime = new Date(order.created_at).getTime();
  if (isNaN(orderTime)) return false;

  const cutoffMs = now.getTime() - lookbackDays * 24 * 60 * 60 * 1000;
  return orderTime >= cutoffMs;
}

/**
 * Extracts a unique customer identifier from an order for unique customer counting.
 */
function getOrderCustomerKey(order: DbOrder): string {
  if (order.customer_id) return `id:${order.customer_id}`;
  const digits = (order.customer_mobile || order.customer_phone || '').replace(/\D/g, '').slice(-10);
  if (digits.length === 10) return `mob:${digits}`;
  if (order.customer_email) return `mail:${order.customer_email.trim().toLowerCase()}`;
  return `name:${(order.customer_name || order.order_number).trim().toLowerCase()}`;
}

/**
 * Computes live popularity metrics & badges for every product in the catalog
 * strictly from actual order transactions and approved customer reviews.
 * Zero hardcoded product IDs. Automatically removes badges when thresholds are no longer met.
 */
export function computeAllProductPopularity(
  products: Product[],
  orders: DbOrder[],
  reviews: ProductReview[],
  config: PopularityConfig = DEFAULT_POPULARITY_CONFIG,
  overrides: Record<string, ProductPopularityOverride> = {},
  now: Date = new Date()
): Record<string, ProductPopularityMetrics> {
  // 1. Filter eligible completed/delivered orders within lookback period
  const eligibleOrders = orders.filter((o) => isOrderEligibleForPopularity(o, config, now));

  // Build quick lookup from product id/slug -> canonical product id
  const productKeyToId = new Map<string, string>();
  for (const p of products) {
    productKeyToId.set(p.id, p.id);
    if (p.slug) productKeyToId.set(p.slug, p.id);
  }

  // 2. Aggregate real order stats per product
  const statsMap = new Map<
    string,
    {
      totalUnits: number;
      orderNumbers: Set<string>;
      customers: Set<string>;
      totalRevenue: number;
    }
  >();

  for (const p of products) {
    statsMap.set(p.id, {
      totalUnits: 0,
      orderNumbers: new Set<string>(),
      customers: new Set<string>(),
      totalRevenue: 0,
    });
  }

  for (const order of eligibleOrders) {
    const items = Array.isArray(order.items) ? order.items : [];
    const customerKey = getOrderCustomerKey(order);

    for (const item of items) {
      // Skip cancelled/removed items within an order
      if (item.status === 'cancelled' || item.status === 'removed') continue;

      const canonicalId = productKeyToId.get(item.product_id);
      if (!canonicalId) continue;

      const bucket = statsMap.get(canonicalId);
      if (!bucket) continue;

      const activeQty = Math.max(0, Number(item.quantity || 0) - Number(item.cancelled_quantity || 0));
      if (activeQty <= 0) continue;

      bucket.totalUnits += activeQty;
      bucket.orderNumbers.add(order.order_number || order.id);
      bucket.customers.add(customerKey);
      const unitPrice = Number(item.unit_price || (item.total_price / (item.quantity || 1)) || 0);
      bucket.totalRevenue += Math.round(unitPrice * activeQty * 100) / 100;
    }
  }

  // 3. Identify Best Seller per category (highest actual units ordered > 0)
  const bestSellerByCategory = new Map<string, { productId: string; units: number }>();
  for (const p of products) {
    if (!p.is_active) continue;
    const bucket = statsMap.get(p.id);
    const units = bucket?.totalUnits || 0;
    if (units <= 0) continue;

    const catKey = (p.category || 'uncategorized').toLowerCase();
    const currentBest = bestSellerByCategory.get(catKey);
    if (!currentBest || units > currentBest.units) {
      bestSellerByCategory.set(catKey, { productId: p.id, units });
    }
  }

  // 4. Assemble final metrics & badges for each product
  const result: Record<string, ProductPopularityMetrics> = {};
  const newArrivalCutoff = now.getTime() - Math.max(1, Number(config.newArrivalDays || 30)) * 24 * 60 * 60 * 1000;

  for (const p of products) {
    const bucket = statsMap.get(p.id)!;
    const totalUnitsOrdered = bucket.totalUnits;
    const uniqueOrdersCount = bucket.orderNumbers.size;
    const uniqueCustomersCount = bucket.customers.size;
    const totalRevenue = Math.round(bucket.totalRevenue * 100) / 100;

    const ratingSummary = calculateProductRatingSummary(reviews, p.id, p.slug, p.name_en);
    const averageRating = ratingSummary.averageRating;
    const totalApprovedReviews = ratingSummary.totalApprovedReviews;

    // Evaluate automatic badge criteria strictly from order data & approved reviews
    const isHighlyOrdered =
      totalUnitsOrdered >= Math.max(1, config.highlyOrderedMinUnits) &&
      uniqueOrdersCount >= Math.max(1, config.highlyOrderedMinUniqueOrders) &&
      uniqueCustomersCount >= Math.max(1, config.highlyOrderedMinUniqueCustomers);

    const catKey = (p.category || 'uncategorized').toLowerCase();
    const isBestSeller = bestSellerByCategory.get(catKey)?.productId === p.id;

    const isTopRated =
      totalApprovedReviews >= Math.max(1, config.topRatedMinReviews) &&
      averageRating >= config.topRatedMinRating;

    const createdMs = new Date(p.created_at).getTime();
    const isNewArrival = !isNaN(createdMs) && createdMs >= newArrivalCutoff;

    const autoBadges: PopularityBadgeType[] = [];
    if (config.autoClassificationEnabled) {
      if (isHighlyOrdered) autoBadges.push('highly_ordered');
      if (isBestSeller) autoBadges.push('best_seller');
      if (isTopRated) autoBadges.push('top_rated');
      if (isNewArrival) autoBadges.push('new_arrival');
    }

    const override = overrides[p.id];
    let activeBadges: PopularityBadgeType[];
    let classificationSource: 'automatic' | 'manual_override' | 'disabled';

    if (override) {
      classificationSource = 'manual_override';
      if (override.manualBadge === 'none') {
        activeBadges = [];
      } else {
        // Put manual override badge first, optionally preserve non-conflicting secondary badges
        activeBadges = [override.manualBadge];
      }
    } else if (!config.autoClassificationEnabled) {
      classificationSource = 'disabled';
      activeBadges = [];
    } else {
      classificationSource = 'automatic';
      activeBadges = autoBadges;
    }

    const primaryBadge = activeBadges.length > 0 ? activeBadges[0] : null;

    // Composite popularity score driven by real order transactions
    const popularityScore =
      Math.round((totalUnitsOrdered * 3 + uniqueOrdersCount * 5 + uniqueCustomersCount * 7) * 100) / 100;

    result[p.id] = {
      productId: p.id,
      productSlug: p.slug,
      productName: p.name_en,
      category: p.category,
      totalUnitsOrdered,
      uniqueOrdersCount,
      uniqueCustomersCount,
      totalRevenue,
      averageRating,
      totalApprovedReviews,
      isHighlyOrdered,
      isBestSeller,
      isTopRated,
      isNewArrival,
      autoBadges,
      activeBadges,
      primaryBadge,
      classificationSource,
      manualOverride: override,
      popularityScore,
    };
  }

  return result;
}
