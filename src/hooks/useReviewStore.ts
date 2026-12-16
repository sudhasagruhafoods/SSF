// ============================================================
// Product Reviews, Feedback Requests & Popularity Store
// Zustand + LocalStorage Persistence + Two-Way Supabase Sync + Realtime
// Zero hardcoded/dummy reviews: 100% real database-backed records.
// ============================================================
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { supabase, isSupabaseConfigured, type DbOrder } from '@/services/supabase';
import { useProductStore } from '@/hooks/useProductStore';
import { useOrderStore } from '@/hooks/useOrderStore';
import { useSettingsStore } from '@/hooks/useSettingsStore';
import { NotificationService } from '@/services/notificationService';
import { logAdminAction } from '@/services/auditLogger';
import {
  calculateProductRatingSummary,
  checkReviewRateLimit,
  detectPotentialSpam,
  generateSecureFeedbackToken,
  buildFeedbackUrl,
  validateFeedbackToken,
  validateReviewSubmission,
  verifyOrderOwnershipAndEligibility,
  type ProductFeedbackRequest,
  type ProductRatingSummary,
  type ProductReview,
  type ReviewStatus,
} from '@/services/reviewService';
import {
  DEFAULT_POPULARITY_CONFIG,
  type ManualBadgeOverrideValue,
  type PopularityConfig,
  type ProductPopularityOverride,
} from '@/services/popularityService';

export interface FeedbackWorkflowConfig {
  autoSendFeedbackOnDelivery: boolean;
  feedbackWindowDays: number;
}

const DEFAULT_FEEDBACK_WORKFLOW_CONFIG: FeedbackWorkflowConfig = {
  autoSendFeedbackOnDelivery: true,
  feedbackWindowDays: 30,
};

// Map DB snake_case row -> ProductReview
function mapDbReview(row: any): ProductReview {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    productSlug: row.product_slug || undefined,
    productName: row.product_name || 'Product',
    customerId: row.customer_id || null,
    customerName: row.customer_name || 'Customer',
    customerEmail: row.customer_email || null,
    customerMobile: row.customer_mobile || null,
    orderId: row.order_id || null,
    orderNumber: row.order_number || null,
    rating: Number(row.rating || 5),
    reviewTitle: row.review_title || '',
    reviewDescription: row.review_description || row.review || '',
    reviewImages: Array.isArray(row.review_images)
      ? row.review_images
      : row.image_url
      ? [row.image_url]
      : [],
    isVerifiedPurchase: Boolean(row.is_verified_purchase),
    reviewStatus: (row.review_status || 'pending') as ReviewStatus,
    helpfulCount: Number(row.helpful_count || 0),
    helpfulVoters: Array.isArray(row.helpful_voters) ? row.helpful_voters : [],
    isFlaggedSpam: Boolean(row.is_flagged_spam),
    moderationNote: row.moderation_note || null,
    moderatedBy: row.moderated_by || null,
    moderatedAt: row.moderated_at || null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

// Map DB snake_case row -> ProductFeedbackRequest
function mapDbFeedbackRequest(row: any): ProductFeedbackRequest {
  return {
    id: String(row.id),
    customerId: row.customer_id || null,
    customerName: row.customer_name || 'Customer',
    customerEmail: row.customer_email || null,
    customerMobile: row.customer_mobile || null,
    customerWhatsapp: row.customer_whatsapp || null,
    orderId: String(row.order_id),
    orderNumber: String(row.order_number),
    productId: String(row.product_id),
    productSlug: row.product_slug || undefined,
    productName: row.product_name || 'Product',
    productImage: row.product_image || null,
    uniqueToken: String(row.unique_token),
    requestStatus: (row.request_status || 'sent') as ProductFeedbackRequest['requestStatus'],
    channelsSent: Array.isArray(row.channels_sent) ? row.channels_sent : [],
    sentAt: row.sent_at || row.created_at || new Date().toISOString(),
    submittedAt: row.submitted_at || null,
    expiryDate: row.expiry_date || new Date(Date.now() + 30 * 86400000).toISOString(),
    reviewId: row.review_id || null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || row.created_at || new Date().toISOString(),
  };
}

interface ReviewStore {
  reviews: ProductReview[];
  feedbackRequests: ProductFeedbackRequest[];
  popularityConfig: PopularityConfig;
  popularityOverrides: Record<string, ProductPopularityOverride>;
  feedbackWorkflowConfig: FeedbackWorkflowConfig;
  isLoading: boolean;

  // Cloud Sync
  fetchReviewsAndFeedback: () => Promise<void>;
  subscribeToReviewsRealtime: () => () => void;
  syncProductRatingSummary: (productId: string, productSlug?: string) => ProductRatingSummary;

  // Customer Review Submission
  submitProductReview: (params: {
    productId: string;
    productSlug?: string;
    productName: string;
    customerId?: string | null;
    customerName: string;
    customerEmail?: string | null;
    customerMobile?: string | null;
    orderNumber?: string | null;
    rating: number;
    reviewTitle: string;
    reviewDescription: string;
    reviewImages?: string[];
    feedbackToken?: string;
    bypassOrderRequirement?: boolean;
  }) => Promise<{ success: boolean; review?: ProductReview; error?: string }>;

  submitFeedbackByToken: (params: {
    token: string;
    rating: number;
    reviewTitle: string;
    reviewDescription: string;
    reviewImages?: string[];
  }) => Promise<{ success: boolean; review?: ProductReview; error?: string }>;

  markReviewHelpful: (reviewId: string, voterKey: string) => Promise<void>;

  // Automated Post-Order Feedback Workflow
  triggerOrderFeedbackRequests: (
    order: DbOrder,
    options?: { forceResend?: boolean }
  ) => Promise<{
    generated: ProductFeedbackRequest[];
    skippedDuplicates: number;
    error?: string;
  }>;

  getFeedbackRequestByToken: (token: string) => Promise<ProductFeedbackRequest | null>;

  // Admin Review Moderation
  moderateReview: (
    reviewId: string,
    status: ReviewStatus,
    adminActor: { email: string; role: string; name?: string },
    moderationNote?: string
  ) => Promise<{ success: boolean; error?: string }>;

  updateReviewByAdmin: (
    reviewId: string,
    updates: Partial<Pick<ProductReview, 'reviewTitle' | 'reviewDescription' | 'rating' | 'reviewStatus' | 'moderationNote' | 'isFlaggedSpam'>>,
    adminActor: { email: string; role: string; name?: string }
  ) => Promise<{ success: boolean; error?: string }>;

  deleteReview: (
    reviewId: string,
    adminActor: { email: string; role: string; name?: string }
  ) => Promise<{ success: boolean; error?: string }>;

  toggleSpamFlag: (
    reviewId: string,
    adminActor: { email: string; role: string; name?: string }
  ) => Promise<void>;

  // Admin Popularity & Feedback Workflow Configuration
  updatePopularityConfig: (
    updates: Partial<PopularityConfig>,
    adminActor: { email: string; role: string; name?: string }
  ) => Promise<void>;

  updateFeedbackWorkflowConfig: (
    updates: Partial<FeedbackWorkflowConfig>,
    adminActor: { email: string; role: string; name?: string }
  ) => Promise<void>;

  setManualBadgeOverride: (
    productId: string,
    badge: ManualBadgeOverrideValue,
    reason: string,
    adminActor: { email: string; role: string; name?: string }
  ) => Promise<{ success: boolean; error?: string }>;

  clearManualBadgeOverride: (
    productId: string,
    reason: string,
    adminActor: { email: string; role: string; name?: string }
  ) => Promise<void>;
}

export const useReviewStore = create<ReviewStore>()(
  persist(
    (set, get) => ({
      reviews: [],
      feedbackRequests: [],
      popularityConfig: DEFAULT_POPULARITY_CONFIG,
      popularityOverrides: {},
      feedbackWorkflowConfig: DEFAULT_FEEDBACK_WORKFLOW_CONFIG,
      isLoading: false,

      // ─── Fetch Reviews, Feedback Requests & Popularity Config from Supabase ───
      fetchReviewsAndFeedback: async () => {
        if (!isSupabaseConfigured()) return;
        set({ isLoading: true });
        try {
          const [reviewsRes, requestsRes, overridesRes, settingsRes] = await Promise.all([
            supabase
              .from('product_reviews')
              .select('*')
              .order('created_at', { ascending: false }),
            supabase
              .from('product_feedback_requests')
              .select('*')
              .order('created_at', { ascending: false }),
            supabase.from('product_popularity_overrides').select('*'),
            supabase
              .from('store_settings')
              .select('key, value')
              .in('key', ['popularity_config', 'popularity_overrides', 'feedback_workflow_config']),
          ]);

          const updates: Partial<ReviewStore> = {};

          if (!reviewsRes.error && Array.isArray(reviewsRes.data)) {
            const remoteReviews = reviewsRes.data.map(mapDbReview);
            const remoteIds = new Set(remoteReviews.map((r) => r.id));
            const localUnsynced = get().reviews.filter((r) => !remoteIds.has(r.id));
            updates.reviews = [...remoteReviews, ...localUnsynced];
          }

          if (!requestsRes.error && Array.isArray(requestsRes.data)) {
            const remoteReqs = requestsRes.data.map(mapDbFeedbackRequest);
            const remoteTokens = new Set(remoteReqs.map((r) => r.uniqueToken));
            const localOnly = get().feedbackRequests.filter((r) => !remoteTokens.has(r.uniqueToken));
            updates.feedbackRequests = [...remoteReqs, ...localOnly];
          }

          if (!overridesRes.error && Array.isArray(overridesRes.data) && overridesRes.data.length > 0) {
            const map: Record<string, ProductPopularityOverride> = {};
            for (const row of overridesRes.data) {
              map[row.product_id] = {
                productId: row.product_id,
                manualBadge: row.manual_badge,
                reason: row.reason,
                overriddenBy: row.overridden_by,
                overriddenAt: row.overridden_at,
                auditTrail: Array.isArray(row.audit_trail) ? row.audit_trail : [],
              };
            }
            updates.popularityOverrides = map;
          }

          if (!settingsRes.error && Array.isArray(settingsRes.data)) {
            for (const row of settingsRes.data) {
              if (row.key === 'popularity_config' && row.value) {
                updates.popularityConfig = {
                  ...DEFAULT_POPULARITY_CONFIG,
                  ...(row.value as Partial<PopularityConfig>),
                };
              } else if (row.key === 'feedback_workflow_config' && row.value) {
                updates.feedbackWorkflowConfig = {
                  ...DEFAULT_FEEDBACK_WORKFLOW_CONFIG,
                  ...(row.value as Partial<FeedbackWorkflowConfig>),
                };
              } else if (
                row.key === 'popularity_overrides' &&
                row.value &&
                !updates.popularityOverrides
              ) {
                updates.popularityOverrides = row.value as Record<string, ProductPopularityOverride>;
              }
            }
          }

          set(updates);
        } catch (err) {
          console.warn('Reviews & popularity sync notice:', err);
        } finally {
          set({ isLoading: false });
        }
      },

      // ─── Realtime Subscription ─────────────────────────────────────────
      subscribeToReviewsRealtime: () => {
        if (!isSupabaseConfigured()) return () => {};
        try {
          const channel = supabase
            .channel('product_reviews_and_feedback_realtime')
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'product_reviews' },
              (payload) => {
                if (payload.eventType === 'INSERT' && payload.new) {
                  const mapped = mapDbReview(payload.new);
                  set((state) => ({
                    reviews: [mapped, ...state.reviews.filter((r) => r.id !== mapped.id)],
                  }));
                  get().syncProductRatingSummary(mapped.productId, mapped.productSlug);
                } else if (payload.eventType === 'UPDATE' && payload.new) {
                  const mapped = mapDbReview(payload.new);
                  set((state) => ({
                    reviews: state.reviews.map((r) => (r.id === mapped.id ? mapped : r)),
                  }));
                  get().syncProductRatingSummary(mapped.productId, mapped.productSlug);
                } else if (payload.eventType === 'DELETE' && payload.old) {
                  const oldId = String((payload.old as any).id);
                  const oldProdId = String((payload.old as any).product_id || '');
                  set((state) => ({
                    reviews: state.reviews.filter((r) => r.id !== oldId),
                  }));
                  if (oldProdId) get().syncProductRatingSummary(oldProdId);
                }
              }
            )
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'product_feedback_requests' },
              (payload) => {
                if (payload.eventType === 'INSERT' && payload.new) {
                  const mapped = mapDbFeedbackRequest(payload.new);
                  set((state) => ({
                    feedbackRequests: [
                      mapped,
                      ...state.feedbackRequests.filter((f) => f.id !== mapped.id),
                    ],
                  }));
                } else if (payload.eventType === 'UPDATE' && payload.new) {
                  const mapped = mapDbFeedbackRequest(payload.new);
                  set((state) => ({
                    feedbackRequests: state.feedbackRequests.map((f) =>
                      f.id === mapped.id ? mapped : f
                    ),
                  }));
                }
              }
            )
            .subscribe();

          return () => {
            supabase.removeChannel(channel);
          };
        } catch (err) {
          console.warn('Reviews realtime subscription notice:', err);
          return () => {};
        }
      },

      // ─── Synchronize Dynamic Rating to Product Catalog ─────────────────
      syncProductRatingSummary: (productId, productSlug) => {
        const summary = calculateProductRatingSummary(get().reviews, productId, productSlug);
        const productStore = useProductStore.getState();
        const target = productStore.products.find(
          (p) => p.id === productId || (productSlug && p.slug === productSlug)
        );
        if (target) {
          productStore.updateProduct(target.id, {
            rating: summary.averageRating,
            reviewCount: summary.totalApprovedReviews,
          });
        }
        return summary;
      },

      // ─── Submit Customer Product Review (Direct from PDP or via Token) ──
      submitProductReview: async (params) => {
        // 1. Validate fields & XSS sanitize
        const validation = validateReviewSubmission({
          rating: params.rating,
          reviewTitle: params.reviewTitle,
          reviewDescription: params.reviewDescription,
          customerName: params.customerName,
          reviewImages: params.reviewImages,
        });
        if (!validation.valid) {
          return { success: false, error: validation.error };
        }

        // 2. Rate limiting check
        const rateKey =
          params.customerId ||
          params.customerMobile ||
          params.customerEmail ||
          validation.sanitizedName;
        const rateCheck = checkReviewRateLimit(rateKey);
        if (!rateCheck.allowed) {
          return {
            success: false,
            error: `Too many review submissions. Please wait ${rateCheck.retryAfterSeconds} seconds before trying again.`,
          };
        }

        let isVerifiedPurchase = false;
        let resolvedOrderId: string | null = null;
        let resolvedOrderNumber: string | null = params.orderNumber
          ? params.orderNumber.trim().toUpperCase()
          : null;

        // 3. Order ownership & verified purchase validation when Order Number is supplied
        if (resolvedOrderNumber) {
          const allOrders = useOrderStore.getState().orders;
          let matchedOrder: DbOrder | null =
            allOrders.find(
              (o) => o.order_number.trim().toUpperCase() === resolvedOrderNumber
            ) || null;

          // If not in local store, query Supabase directly
          if (!matchedOrder && isSupabaseConfigured()) {
            try {
              const { data } = await supabase
                .from('orders')
                .select('*')
                .ilike('order_number', resolvedOrderNumber)
                .maybeSingle();
              if (data) matchedOrder = data as DbOrder;
            } catch (_) {}
          }

          const eligibility = verifyOrderOwnershipAndEligibility({
            order: matchedOrder,
            productId: params.productId,
            productSlug: params.productSlug,
            customerId: params.customerId,
            customerMobile: params.customerMobile,
            customerEmail: params.customerEmail,
            existingReviews: get().reviews,
          });

          if (!eligibility.eligible) {
            return { success: false, error: eligibility.error };
          }

          isVerifiedPurchase = eligibility.isVerifiedPurchase;
          resolvedOrderId = matchedOrder?.id || resolvedOrderNumber;
          resolvedOrderNumber = matchedOrder?.order_number || resolvedOrderNumber;
        } else if (!params.bypassOrderRequirement) {
          // Check if logged-in customer has an eligible unreviewed order for this product automatically
          const allOrders = useOrderStore.getState().orders;
          const matchingEligible = allOrders.find((o) => {
            const check = verifyOrderOwnershipAndEligibility({
              order: o,
              productId: params.productId,
              productSlug: params.productSlug,
              customerId: params.customerId,
              customerMobile: params.customerMobile,
              customerEmail: params.customerEmail,
              existingReviews: get().reviews,
            });
            return check.eligible;
          });
          if (matchingEligible) {
            isVerifiedPurchase = true;
            resolvedOrderId = matchingEligible.id;
            resolvedOrderNumber = matchingEligible.order_number;
          }
        }

        const now = new Date().toISOString();
        const isSpam = detectPotentialSpam(
          validation.sanitizedTitle,
          validation.sanitizedDescription
        );

        const newReview: ProductReview = {
          id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          productId: params.productId,
          productSlug: params.productSlug,
          productName: params.productName,
          customerId: params.customerId || null,
          customerName: validation.sanitizedName,
          customerEmail: params.customerEmail || null,
          customerMobile: params.customerMobile || null,
          orderId: resolvedOrderId,
          orderNumber: resolvedOrderNumber,
          rating: params.rating,
          reviewTitle: validation.sanitizedTitle,
          reviewDescription: validation.sanitizedDescription,
          reviewImages: Array.isArray(params.reviewImages) ? params.reviewImages.slice(0, 4) : [],
          isVerifiedPurchase,
          reviewStatus: 'pending', // Only approved reviews become publicly visible
          helpfulCount: 0,
          helpfulVoters: [],
          isFlaggedSpam: isSpam,
          moderationNote: isSpam ? 'Auto-flagged for potential spam content' : null,
          createdAt: now,
          updatedAt: now,
        };

        // 4. Persist to local store immediately
        set((state) => ({
          reviews: [newReview, ...state.reviews],
        }));

        // 5. Persist to Supabase Cloud DB
        if (isSupabaseConfigured()) {
          try {
            const { error } = await supabase.from('product_reviews').insert([
              {
                id: newReview.id,
                product_id: newReview.productId,
                product_slug: newReview.productSlug || null,
                product_name: newReview.productName,
                customer_id: newReview.customerId,
                customer_name: newReview.customerName,
                customer_email: newReview.customerEmail,
                customer_mobile: newReview.customerMobile,
                order_id: newReview.orderId,
                order_number: newReview.orderNumber,
                rating: newReview.rating,
                review_title: newReview.reviewTitle,
                review_description: newReview.reviewDescription,
                review_images: newReview.reviewImages,
                is_verified_purchase: newReview.isVerifiedPurchase,
                review_status: newReview.reviewStatus,
                helpful_count: 0,
                helpful_voters: [],
                is_flagged_spam: Boolean(newReview.isFlaggedSpam),
                moderation_note: newReview.moderationNote,
                created_at: now,
                updated_at: now,
              },
            ]);
            if (error) {
              console.warn('Supabase product_reviews insert notice:', error.message);
            }
          } catch (err) {
            console.warn('Supabase product_reviews insert exception:', err);
          }
        }

        // 6. If associated with a feedback request (by token or order+product), mark request as submitted
        const matchingReq = get().feedbackRequests.find(
          (req) =>
            (params.feedbackToken && req.uniqueToken === params.feedbackToken) ||
            (resolvedOrderNumber &&
              req.orderNumber.toUpperCase() === resolvedOrderNumber.toUpperCase() &&
              (req.productId === params.productId ||
                (params.productSlug && req.productSlug === params.productSlug)))
        );

        if (matchingReq) {
          set((state) => ({
            feedbackRequests: state.feedbackRequests.map((req) =>
              req.id === matchingReq.id
                ? {
                    ...req,
                    requestStatus: 'submitted',
                    submittedAt: now,
                    reviewId: newReview.id,
                    updatedAt: now,
                  }
                : req
            ),
          }));

          if (isSupabaseConfigured()) {
            supabase
              .from('product_feedback_requests')
              .update({
                request_status: 'submitted',
                submitted_at: now,
                review_id: newReview.id,
                updated_at: now,
              })
              .eq('id', matchingReq.id)
              .then(({ error }) => {
                if (error) console.warn('Feedback request update notice:', error.message);
              });
          }
        }

        return { success: true, review: newReview };
      },

      // ─── Submit Verified Review via Secure Feedback Token ──────────────
      submitFeedbackByToken: async ({ token, rating, reviewTitle, reviewDescription, reviewImages }) => {
        const request = await get().getFeedbackRequestByToken(token);
        const associatedOrder = request
          ? useOrderStore
              .getState()
              .orders.find(
                (o) =>
                  o.order_number.toUpperCase() === request.orderNumber.toUpperCase() ||
                  o.id === request.orderId
              ) || null
          : null;

        const tokenCheck = validateFeedbackToken(request, associatedOrder);
        if (!tokenCheck.valid || !request) {
          return { success: false, error: tokenCheck.message || 'Invalid feedback link.' };
        }

        // Duplicate prevention check even if token status wasn't yet synced
        const existingDup = get().reviews.find(
          (r) =>
            r.orderNumber?.toUpperCase() === request.orderNumber.toUpperCase() &&
            (r.productId === request.productId ||
              (request.productSlug && r.productSlug === request.productSlug))
        );
        if (existingDup) {
          return {
            success: false,
            error: 'A review has already been submitted for this product and order.',
          };
        }

        // Validate input
        const validation = validateReviewSubmission({
          rating,
          reviewTitle,
          reviewDescription,
          customerName: request.customerName,
          reviewImages,
        });
        if (!validation.valid) {
          return { success: false, error: validation.error };
        }

        const now = new Date().toISOString();
        const isSpam = detectPotentialSpam(
          validation.sanitizedTitle,
          validation.sanitizedDescription
        );

        const newReview: ProductReview = {
          id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          productId: request.productId,
          productSlug: request.productSlug,
          productName: request.productName,
          customerId: request.customerId,
          customerName: request.customerName,
          customerEmail: request.customerEmail || null,
          customerMobile: request.customerMobile || null,
          orderId: request.orderId,
          orderNumber: request.orderNumber,
          rating,
          reviewTitle: validation.sanitizedTitle,
          reviewDescription: validation.sanitizedDescription,
          reviewImages: Array.isArray(reviewImages) ? reviewImages.slice(0, 4) : [],
          isVerifiedPurchase: true,
          reviewStatus: 'pending',
          helpfulCount: 0,
          helpfulVoters: [],
          isFlaggedSpam: isSpam,
          moderationNote: isSpam ? 'Auto-flagged for potential spam content' : null,
          createdAt: now,
          updatedAt: now,
        };

        set((state) => ({
          reviews: [newReview, ...state.reviews],
          feedbackRequests: state.feedbackRequests.map((req) =>
            req.id === request.id
              ? {
                  ...req,
                  requestStatus: 'submitted',
                  submittedAt: now,
                  reviewId: newReview.id,
                  updatedAt: now,
                }
              : req
          ),
        }));

        if (isSupabaseConfigured()) {
          try {
            await supabase.from('product_reviews').insert([
              {
                id: newReview.id,
                product_id: newReview.productId,
                product_slug: newReview.productSlug || null,
                product_name: newReview.productName,
                customer_id: newReview.customerId,
                customer_name: newReview.customerName,
                customer_email: newReview.customerEmail,
                customer_mobile: newReview.customerMobile,
                order_id: newReview.orderId,
                order_number: newReview.orderNumber,
                rating: newReview.rating,
                review_title: newReview.reviewTitle,
                review_description: newReview.reviewDescription,
                review_images: newReview.reviewImages,
                is_verified_purchase: true,
                review_status: 'pending',
                helpful_count: 0,
                helpful_voters: [],
                is_flagged_spam: Boolean(newReview.isFlaggedSpam),
                moderation_note: newReview.moderationNote,
                created_at: now,
                updated_at: now,
              },
            ]);

            await supabase
              .from('product_feedback_requests')
              .update({
                request_status: 'submitted',
                submitted_at: now,
                review_id: newReview.id,
                updated_at: now,
              })
              .eq('id', request.id);
          } catch (err) {
            console.warn('Supabase feedback submission sync notice:', err);
          }
        }

        return { success: true, review: newReview };
      },

      // ─── Mark Review Helpful (One Vote Per Voter) ──────────────────────
      markReviewHelpful: async (reviewId, voterKey) => {
        const cleanVoter = voterKey.trim() || 'guest';
        const target = get().reviews.find((r) => r.id === reviewId);
        if (!target) return;
        if (target.helpfulVoters.includes(cleanVoter)) return;

        const nextVoters = [...target.helpfulVoters, cleanVoter];
        const nextCount = (target.helpfulCount || 0) + 1;

        set((state) => ({
          reviews: state.reviews.map((r) =>
            r.id === reviewId
              ? { ...r, helpfulCount: nextCount, helpfulVoters: nextVoters }
              : r
          ),
        }));

        if (isSupabaseConfigured()) {
          supabase
            .from('product_reviews')
            .update({ helpful_count: nextCount, helpful_voters: nextVoters })
            .eq('id', reviewId)
            .then(({ error }) => {
              if (error) console.warn('Helpful vote sync notice:', error.message);
            });
        }
      },

      // ─── Automated Feedback Request Trigger Upon Order Completion ──────
      triggerOrderFeedbackRequests: async (order, options = {}) => {
        if (!order) {
          return { generated: [], skippedDuplicates: 0, error: 'Order is required' };
        }

        // Strict eligibility guard: cancelled or failed/refunded orders NEVER get feedback links
        if (order.order_status === 'cancelled') {
          return {
            generated: [],
            skippedDuplicates: 0,
            error: 'Cancelled orders are not eligible for customer feedback requests',
          };
        }
        if (order.payment_status === 'failed' || order.payment_status === 'refunded') {
          return {
            generated: [],
            skippedDuplicates: 0,
            error: 'Orders with failed or refunded payments are not eligible for feedback requests',
          };
        }

        const workflowCfg = get().feedbackWorkflowConfig;
        if (!workflowCfg.autoSendFeedbackOnDelivery && !options.forceResend) {
          return { generated: [], skippedDuplicates: 0 };
        }

        const items = Array.isArray(order.items) ? order.items : [];
        const catalogProducts = useProductStore.getState().products;
        const settings = useSettingsStore.getState().settings;

        // Deduplicate products within the same order (if customer ordered multiple weights of same product)
        const seenProductIds = new Set<string>();
        const generated: ProductFeedbackRequest[] = [];
        let skippedDuplicates = 0;

        const now = new Date();
        const nowIso = now.toISOString();
        const expiryDays = Math.max(1, Number(workflowCfg.feedbackWindowDays || 30));
        const expiryIso = new Date(now.getTime() + expiryDays * 86400000).toISOString();

        for (const item of items) {
          // Skip removed or cancelled order items
          if (item.status === 'cancelled' || item.status === 'removed') continue;

          const matchedProduct = catalogProducts.find(
            (p) => p.id === item.product_id || p.slug === item.product_id
          );
          const canonicalProductId = matchedProduct?.id || item.product_id;
          const productSlug = matchedProduct?.slug;
          const productName = matchedProduct?.name_en || item.product_name_en || 'Product';
          const productImage = matchedProduct?.images?.[0] || null;

          if (seenProductIds.has(canonicalProductId)) continue;
          seenProductIds.add(canonicalProductId);

          // Duplicate request prevention: never send twice for the same (order, product)
          const existingReq = get().feedbackRequests.find(
            (req) =>
              req.orderNumber.toUpperCase() === order.order_number.toUpperCase() &&
              (req.productId === canonicalProductId || req.productId === item.product_id)
          );

          if (existingReq && !options.forceResend) {
            skippedDuplicates += 1;
            continue;
          }

          // Also skip if customer already submitted a review for this (order, product)
          const existingRev = get().reviews.find(
            (rev) =>
              rev.orderNumber?.toUpperCase() === order.order_number.toUpperCase() &&
              (rev.productId === canonicalProductId || rev.productId === item.product_id)
          );
          if (existingRev) {
            skippedDuplicates += 1;
            continue;
          }

          const token = existingReq?.uniqueToken || generateSecureFeedbackToken();
          const feedbackUrl = buildFeedbackUrl(token);

          // Send Email + SMS + WhatsApp notifications non-blockingly
          const notifResult = await NotificationService.notifyProductFeedbackRequest({
            order,
            productId: canonicalProductId,
            productName,
            productImage,
            feedbackUrl,
            expiryDate: expiryIso,
            settings,
          });

          const newReq: ProductFeedbackRequest = {
            id: existingReq?.id || `fbr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            customerId: order.customer_id || null,
            customerName: order.customer_name || 'Customer',
            customerEmail: order.customer_email || null,
            customerMobile: order.customer_mobile || order.customer_phone || null,
            customerWhatsapp: order.customer_whatsapp || order.customer_mobile || null,
            orderId: order.id,
            orderNumber: order.order_number,
            productId: canonicalProductId,
            productSlug,
            productName,
            productImage,
            uniqueToken: token,
            requestStatus: 'sent',
            channelsSent: notifResult.channelsSent,
            sentAt: nowIso,
            submittedAt: null,
            expiryDate: expiryIso,
            reviewId: null,
            createdAt: existingReq?.createdAt || nowIso,
            updatedAt: nowIso,
          };

          generated.push(newReq);

          set((state) => ({
            feedbackRequests: [
              newReq,
              ...state.feedbackRequests.filter((f) => f.id !== newReq.id),
            ],
          }));

          if (isSupabaseConfigured()) {
            try {
              await supabase.from('product_feedback_requests').upsert(
                {
                  id: newReq.id,
                  customer_id: newReq.customerId,
                  customer_name: newReq.customerName,
                  customer_email: newReq.customerEmail,
                  customer_mobile: newReq.customerMobile,
                  customer_whatsapp: newReq.customerWhatsapp,
                  order_id: newReq.orderId,
                  order_number: newReq.orderNumber,
                  product_id: newReq.productId,
                  product_slug: newReq.productSlug || null,
                  product_name: newReq.productName,
                  product_image: newReq.productImage,
                  unique_token: newReq.uniqueToken,
                  request_status: newReq.requestStatus,
                  channels_sent: newReq.channelsSent,
                  sent_at: newReq.sentAt,
                  expiry_date: newReq.expiryDate,
                  created_at: newReq.createdAt,
                  updated_at: newReq.updatedAt,
                },
                { onConflict: 'order_number,product_id' }
              );
            } catch (err) {
              console.warn('Supabase feedback request persist notice:', err);
            }
          }
        }

        return { generated, skippedDuplicates };
      },

      // ─── Fetch Feedback Request by Token (Local + Supabase Fallback) ───
      getFeedbackRequestByToken: async (token) => {
        const cleanToken = (token || '').trim();
        if (!cleanToken) return null;

        const local = get().feedbackRequests.find((r) => r.uniqueToken === cleanToken);
        if (local) return local;

        if (isSupabaseConfigured()) {
          try {
            const { data, error } = await supabase
              .from('product_feedback_requests')
              .select('*')
              .eq('unique_token', cleanToken)
              .maybeSingle();
            if (!error && data) {
              const mapped = mapDbFeedbackRequest(data);
              set((state) => ({
                feedbackRequests: [
                  mapped,
                  ...state.feedbackRequests.filter((r) => r.id !== mapped.id),
                ],
              }));
              return mapped;
            }
          } catch (err) {
            console.warn('Supabase feedback token lookup notice:', err);
          }
        }
        return null;
      },

      // ─── Admin Review Moderation (Approve / Reject / Pending) ──────────
      moderateReview: async (reviewId, status, adminActor, moderationNote) => {
        const existing = get().reviews.find((r) => r.id === reviewId);
        if (!existing) return { success: false, error: 'Review not found' };

        const now = new Date().toISOString();
        const actorLabel = adminActor.name || adminActor.email;

        set((state) => ({
          reviews: state.reviews.map((r) =>
            r.id === reviewId
              ? {
                  ...r,
                  reviewStatus: status,
                  moderationNote: moderationNote !== undefined ? moderationNote : r.moderationNote,
                  moderatedBy: actorLabel,
                  moderatedAt: now,
                  updatedAt: now,
                }
              : r
          ),
        }));

        // Dynamically recalculate product rating & review count immediately
        const summary = get().syncProductRatingSummary(existing.productId, existing.productSlug);

        if (isSupabaseConfigured()) {
          try {
            const { error } = await supabase
              .from('product_reviews')
              .update({
                review_status: status,
                moderation_note: moderationNote !== undefined ? moderationNote : existing.moderationNote,
                moderated_by: actorLabel,
                moderated_at: now,
                updated_at: now,
              })
              .eq('id', reviewId);
            if (error) {
              console.error('Supabase review moderation update error:', error.message);
              return { success: false, error: `Database update failed: ${error.message}` };
            }
          } catch (err: any) {
            console.warn('Supabase review moderation sync notice:', err);
          }
        }

        await logAdminAction(
          adminActor.email,
          adminActor.role,
          `REVIEW_${status.toUpperCase()}`,
          'PRODUCT_REVIEW',
          reviewId,
          {
            productId: existing.productId,
            productName: existing.productName,
            orderNumber: existing.orderNumber,
            previousStatus: existing.reviewStatus,
            newStatus: status,
            newAverageRating: summary.averageRating,
            newApprovedCount: summary.totalApprovedReviews,
          }
        );

        return { success: true };
      },

      // ─── Admin Edit Review ─────────────────────────────────────────────
      updateReviewByAdmin: async (reviewId, updates, adminActor) => {
        const existing = get().reviews.find((r) => r.id === reviewId);
        if (!existing) return { success: false, error: 'Review not found' };

        if (
          updates.rating !== undefined &&
          (!Number.isInteger(updates.rating) || updates.rating < 1 || updates.rating > 5)
        ) {
          return { success: false, error: 'Rating must be between 1 and 5' };
        }

        const now = new Date().toISOString();
        const actorLabel = adminActor.name || adminActor.email;

        const nextReview: ProductReview = {
          ...existing,
          ...updates,
          moderatedBy: actorLabel,
          moderatedAt: now,
          updatedAt: now,
        };

        set((state) => ({
          reviews: state.reviews.map((r) => (r.id === reviewId ? nextReview : r)),
        }));

        get().syncProductRatingSummary(existing.productId, existing.productSlug);

        if (isSupabaseConfigured()) {
          try {
            await supabase
              .from('product_reviews')
              .update({
                review_title: nextReview.reviewTitle,
                review_description: nextReview.reviewDescription,
                rating: nextReview.rating,
                review_status: nextReview.reviewStatus,
                moderation_note: nextReview.moderationNote,
                is_flagged_spam: Boolean(nextReview.isFlaggedSpam),
                moderated_by: actorLabel,
                moderated_at: now,
                updated_at: now,
              })
              .eq('id', reviewId);
          } catch (err) {
            console.warn('Supabase review update sync notice:', err);
          }
        }

        await logAdminAction(
          adminActor.email,
          adminActor.role,
          'UPDATE_PRODUCT_REVIEW',
          'PRODUCT_REVIEW',
          reviewId,
          {
            productId: existing.productId,
            status: nextReview.reviewStatus,
            rating: nextReview.rating,
          }
        );

        return { success: true };
      },

      // ─── Admin Delete Review (Auto-recalculates rating) ────────────────
      deleteReview: async (reviewId, adminActor) => {
        const existing = get().reviews.find((r) => r.id === reviewId);
        if (!existing) return { success: false, error: 'Review not found' };

        set((state) => ({
          reviews: state.reviews.filter((r) => r.id !== reviewId),
        }));

        const summary = get().syncProductRatingSummary(existing.productId, existing.productSlug);

        if (isSupabaseConfigured()) {
          try {
            await supabase.from('product_reviews').delete().eq('id', reviewId);
          } catch (err) {
            console.warn('Supabase review delete notice:', err);
          }
        }

        await logAdminAction(
          adminActor.email,
          adminActor.role,
          'DELETE_PRODUCT_REVIEW',
          'PRODUCT_REVIEW',
          reviewId,
          {
            productId: existing.productId,
            productName: existing.productName,
            newAverageRating: summary.averageRating,
            newApprovedCount: summary.totalApprovedReviews,
          }
        );

        return { success: true };
      },

      // ─── Toggle Spam Flag ──────────────────────────────────────────────
      toggleSpamFlag: async (reviewId, adminActor) => {
        const existing = get().reviews.find((r) => r.id === reviewId);
        if (!existing) return;
        const nextFlag = !existing.isFlaggedSpam;
        const nextStatus: ReviewStatus = nextFlag ? 'rejected' : existing.reviewStatus;

        await get().updateReviewByAdmin(
          reviewId,
          {
            isFlaggedSpam: nextFlag,
            reviewStatus: nextStatus,
            moderationNote: nextFlag
              ? 'Flagged as spam / inappropriate by administrator'
              : 'Spam flag cleared by administrator',
          },
          adminActor
        );
      },

      // ─── Update Popularity Classification Thresholds ───────────────────
      updatePopularityConfig: async (updates, adminActor) => {
        const nextConfig: PopularityConfig = {
          ...get().popularityConfig,
          ...updates,
          // Guarantee cancelled orders can never be enabled
          eligibleOrderStatuses: (
            updates.eligibleOrderStatuses || get().popularityConfig.eligibleOrderStatuses
          ).filter((s) => s !== 'cancelled'),
        };

        set({ popularityConfig: nextConfig });

        if (isSupabaseConfigured()) {
          try {
            await supabase.from('store_settings').upsert({
              key: 'popularity_config',
              value: nextConfig,
              updated_at: new Date().toISOString(),
            });
          } catch (err) {
            console.warn('Popularity config sync notice:', err);
          }
        }

        await logAdminAction(
          adminActor.email,
          adminActor.role,
          'UPDATE_POPULARITY_CONFIG',
          'PRODUCT_POPULARITY',
          'global_config',
          nextConfig as unknown as Record<string, unknown>
        );
      },

      // ─── Update Feedback Workflow Configuration ────────────────────────
      updateFeedbackWorkflowConfig: async (updates, adminActor) => {
        const nextCfg: FeedbackWorkflowConfig = {
          ...get().feedbackWorkflowConfig,
          ...updates,
        };
        set({ feedbackWorkflowConfig: nextCfg });

        if (isSupabaseConfigured()) {
          try {
            await supabase.from('store_settings').upsert({
              key: 'feedback_workflow_config',
              value: nextCfg,
              updated_at: new Date().toISOString(),
            });
          } catch (err) {
            console.warn('Feedback workflow config sync notice:', err);
          }
        }

        await logAdminAction(
          adminActor.email,
          adminActor.role,
          'UPDATE_FEEDBACK_WORKFLOW_CONFIG',
          'FEEDBACK_WORKFLOW',
          'global_config',
          nextCfg as unknown as Record<string, unknown>
        );
      },

      // ─── Manual Badge Override with Audit Trail ────────────────────────
      setManualBadgeOverride: async (productId, badge, reason, adminActor) => {
        const cleanReason = reason.trim();
        if (!cleanReason) {
          return { success: false, error: 'A reason is required for manual badge overrides.' };
        }

        const now = new Date().toISOString();
        const actorLabel = adminActor.name || adminActor.email;
        const existing = get().popularityOverrides[productId];

        const auditEntry = {
          timestamp: now,
          actor: actorLabel,
          action: 'SET_OVERRIDE' as const,
          previousBadge: existing?.manualBadge || null,
          newBadge: badge,
          reason: cleanReason,
        };

        const nextOverride: ProductPopularityOverride = {
          productId,
          manualBadge: badge,
          reason: cleanReason,
          overriddenBy: actorLabel,
          overriddenAt: now,
          auditTrail: [auditEntry, ...(existing?.auditTrail || [])],
        };

        const nextOverrides = {
          ...get().popularityOverrides,
          [productId]: nextOverride,
        };

        set({ popularityOverrides: nextOverrides });

        if (isSupabaseConfigured()) {
          try {
            await Promise.all([
              supabase.from('product_popularity_overrides').upsert({
                product_id: productId,
                manual_badge: badge,
                reason: cleanReason,
                overridden_by: actorLabel,
                overridden_at: now,
                audit_trail: nextOverride.auditTrail,
                updated_at: now,
              }),
              supabase.from('store_settings').upsert({
                key: 'popularity_overrides',
                value: nextOverrides,
                updated_at: now,
              }),
            ]);
          } catch (err) {
            console.warn('Popularity override sync notice:', err);
          }
        }

        await logAdminAction(
          adminActor.email,
          adminActor.role,
          'SET_PRODUCT_BADGE_OVERRIDE',
          'PRODUCT_POPULARITY',
          productId,
          { badge, reason: cleanReason }
        );

        return { success: true };
      },

      // ─── Clear Manual Badge Override (Restore Automatic Classification) ──
      clearManualBadgeOverride: async (productId, reason, adminActor) => {
        const existing = get().popularityOverrides[productId];
        if (!existing) return;

        const nextOverrides = { ...get().popularityOverrides };
        delete nextOverrides[productId];
        set({ popularityOverrides: nextOverrides });

        if (isSupabaseConfigured()) {
          try {
            await Promise.all([
              supabase.from('product_popularity_overrides').delete().eq('product_id', productId),
              supabase.from('store_settings').upsert({
                key: 'popularity_overrides',
                value: nextOverrides,
                updated_at: new Date().toISOString(),
              }),
            ]);
          } catch (err) {
            console.warn('Popularity override clear sync notice:', err);
          }
        }

        await logAdminAction(
          adminActor.email,
          adminActor.role,
          'CLEAR_PRODUCT_BADGE_OVERRIDE',
          'PRODUCT_POPULARITY',
          productId,
          { previousBadge: existing.manualBadge, reason: reason || 'Restored automatic classification' }
        );
      },
    }),
    {
      name: 'ssf-reviews-popularity-store',
      partialize: (state) => ({
        reviews: state.reviews,
        feedbackRequests: state.feedbackRequests,
        popularityConfig: state.popularityConfig,
        popularityOverrides: state.popularityOverrides,
        feedbackWorkflowConfig: state.feedbackWorkflowConfig,
      }),
    }
  )
);
