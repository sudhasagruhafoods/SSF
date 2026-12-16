// ============================================================
// Product Review & Customer Feedback Domain Service
// Pure business logic for:
// - Dynamic rating calculations (approved reviews only)
// - Privacy-conscious customer name masking
// - XSS sanitization, validation, rate limiting & spam detection
// - Cryptographically secure feedback token generation & validation
// - Order ownership & verified purchase eligibility checks
// - Review sorting & filtering
// ============================================================
import type { DbOrder } from '@/services/supabase';

export type ReviewStatus = 'pending' | 'approved' | 'rejected';
export type FeedbackRequestStatus = 'pending' | 'sent' | 'submitted' | 'expired' | 'revoked';
export type ReviewSortBy = 'recent' | 'highest' | 'lowest' | 'helpful';

export interface ProductReview {
  id: string; // ReviewID
  productId: string; // ProductID
  productSlug?: string;
  productName: string;
  customerId: string | null; // CustomerID
  customerName: string; // Full name stored internally; masked on public site
  customerEmail?: string | null;
  customerMobile?: string | null;
  orderId: string | null; // OrderID
  orderNumber?: string | null;
  rating: number; // 1 to 5
  reviewTitle: string;
  reviewDescription: string;
  reviewImages: string[];
  isVerifiedPurchase: boolean;
  reviewStatus: ReviewStatus;
  helpfulCount: number;
  helpfulVoters: string[];
  isFlaggedSpam?: boolean;
  moderationNote?: string | null;
  moderatedBy?: string | null;
  moderatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductFeedbackRequest {
  id: string; // FeedbackRequestID
  customerId: string | null;
  customerName: string;
  customerEmail?: string | null;
  customerMobile?: string | null;
  customerWhatsapp?: string | null;
  orderId: string;
  orderNumber: string;
  productId: string;
  productSlug?: string;
  productName: string;
  productImage?: string | null;
  uniqueToken: string;
  requestStatus: FeedbackRequestStatus;
  channelsSent: Array<'email' | 'sms' | 'whatsapp'>;
  sentAt: string;
  submittedAt?: string | null;
  expiryDate: string;
  reviewId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductRatingSummary {
  productId: string;
  averageRating: number; // Rounded to 2 decimal places
  totalApprovedReviews: number;
  totalReviewsAllStatuses: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  verifiedCount: number;
}

export const STAR_RATING_LABELS: Record<1 | 2 | 3 | 4 | 5, { label: string; color: string; bg: string }> = {
  5: { label: 'Excellent', color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' },
  4: { label: 'Very Good', color: 'text-green-700', bg: 'bg-green-50 border-green-200' },
  3: { label: 'Average', color: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
  2: { label: 'Below Average', color: 'text-orange-700', bg: 'bg-orange-50 border-orange-200' },
  1: { label: 'Poor', color: 'text-red-700', bg: 'bg-red-50 border-red-200' },
};

export function getStarRatingLabel(rating: number): string {
  const rounded = Math.max(1, Math.min(5, Math.round(rating))) as 1 | 2 | 3 | 4 | 5;
  return STAR_RATING_LABELS[rounded]?.label || 'Average';
}

/**
 * Privacy-conscious customer name display for public storefront.
 * Never exposes full last names, emails, or mobile numbers.
 * Example: "Padmasaikiran Vasili" -> "Padmasaikiran V."
 *          "lakshmi@gmail.com" -> "Verified Customer"
 */
export function formatPublicCustomerName(rawName?: string | null): string {
  if (!rawName || !rawName.trim()) return 'Verified Customer';
  const clean = rawName.trim();
  // Never display an email address or raw phone number publicly
  if (clean.includes('@') || /^\+?\d[\d\s-]{7,}$/.test(clean)) {
    return 'Verified Customer';
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    const first = parts[0];
    return first.length > 2 ? `${first[0].toUpperCase()}${first.slice(1)}` : 'Customer';
  }
  const firstName = parts[0][0].toUpperCase() + parts[0].slice(1);
  const lastInitial = parts[parts.length - 1][0].toUpperCase();
  return `${firstName} ${lastInitial}.`;
}

/**
 * Sanitizes review input to prevent XSS / script injection while keeping readable plain text.
 */
export function sanitizeReviewText(input: string, maxLength = 2000): string {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Basic spam / abusive content heuristic detector.
 * Flags suspicious reviews for admin attention without silently dropping genuine feedback.
 */
export function detectPotentialSpam(title: string, description: string): boolean {
  const combined = `${title} ${description}`.toLowerCase();
  const urlMatches = combined.match(/https?:\/\/|www\.|\.com\/|\.xyz|\.ru/g);
  if (urlMatches && urlMatches.length >= 2) return true;
  if (/(buy followers|free money|casino|crypto giveaway|click here now|whatsapp me at)/i.test(combined)) {
    return true;
  }
  // Excessive character repetition e.g. "aaaaaaaaaaaa"
  if (/(.)\1{9,}/.test(combined)) return true;
  return false;
}

/**
 * Validates review submission fields strictly on both client and service layers.
 */
export function validateReviewSubmission(input: {
  rating: number;
  reviewTitle: string;
  reviewDescription: string;
  customerName: string;
  reviewImages?: string[];
}): { valid: boolean; error?: string; sanitizedTitle: string; sanitizedDescription: string; sanitizedName: string } {
  const sanitizedTitle = sanitizeReviewText(input.reviewTitle, 150);
  const sanitizedDescription = sanitizeReviewText(input.reviewDescription, 2000);
  const sanitizedName = sanitizeReviewText(input.customerName, 80);

  if (typeof input.rating !== 'number' || !Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return {
      valid: false,
      error: 'Rating must be an integer between 1 and 5 stars.',
      sanitizedTitle,
      sanitizedDescription,
      sanitizedName,
    };
  }

  if (!sanitizedName || sanitizedName.length < 2) {
    return {
      valid: false,
      error: 'Please enter your name (at least 2 characters).',
      sanitizedTitle,
      sanitizedDescription,
      sanitizedName,
    };
  }

  if (!sanitizedTitle || sanitizedTitle.length < 3) {
    return {
      valid: false,
      error: 'Please provide a review title (at least 3 characters).',
      sanitizedTitle,
      sanitizedDescription,
      sanitizedName,
    };
  }

  if (!sanitizedDescription || sanitizedDescription.length < 10) {
    return {
      valid: false,
      error: 'Please share at least 10 characters of detailed product feedback.',
      sanitizedTitle,
      sanitizedDescription,
      sanitizedName,
    };
  }

  if (input.reviewImages && input.reviewImages.length > 4) {
    return {
      valid: false,
      error: 'You can attach up to 4 product images per review.',
      sanitizedTitle,
      sanitizedDescription,
      sanitizedName,
    };
  }

  return {
    valid: true,
    sanitizedTitle,
    sanitizedDescription,
    sanitizedName,
  };
}

/**
 * Generates a cryptographically secure 64-character hex token for feedback links.
 */
export function generateSecureFeedbackToken(): string {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Builds a clean customer feedback URL for a unique token.
 */
export function buildFeedbackUrl(token: string, originOverride?: string): string {
  const basePath =
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
  const cleanBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const origin =
    originOverride ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://sudhaswagruha.com');
  return `${origin.replace(/\/$/, '')}${cleanBase}feedback/${encodeURIComponent(token)}`;
}

/**
 * Normalizes a 10-digit Indian phone number for ownership matching.
 */
export function normalizeMobile(mobile?: string | null): string {
  if (!mobile) return '';
  return mobile.replace(/\D/g, '').slice(-10);
}

/**
 * Verifies order ownership and product eligibility for verified reviews.
 * Rules:
 * - Order must exist and must NOT be cancelled or payment failed/refunded
 * - Product must be an active (non-cancelled/non-removed) item in that order
 * - Requester must match the order's customer (by customerId, mobile, or email)
 * - No duplicate review for the same (productId, orderNumber) unless authorized update
 */
export function verifyOrderOwnershipAndEligibility(params: {
  order: DbOrder | null | undefined;
  productId: string;
  productSlug?: string;
  customerId?: string | null;
  customerMobile?: string | null;
  customerEmail?: string | null;
  existingReviews: ProductReview[];
  allowUpdateReviewId?: string;
}): { eligible: boolean; isVerifiedPurchase: boolean; error?: string } {
  const { order, productId, productSlug, customerId, customerMobile, customerEmail, existingReviews, allowUpdateReviewId } = params;

  if (!order) {
    return { eligible: false, isVerifiedPurchase: false, error: 'Order not found. Please check your Order ID.' };
  }

  // Cancelled orders cannot generate verified reviews
  if (order.order_status === 'cancelled') {
    return {
      eligible: false,
      isVerifiedPurchase: false,
      error: 'Cancelled orders are not eligible for verified product reviews.',
    };
  }

  if (order.payment_status === 'failed' || order.payment_status === 'refunded') {
    return {
      eligible: false,
      isVerifiedPurchase: false,
      error: 'Orders with failed or fully refunded payments are not eligible for product reviews.',
    };
  }

  // Ownership check: caller must match customerId, mobile, or email on the order
  const normReqMobile = normalizeMobile(customerMobile);
  const normOrderMobile = normalizeMobile(order.customer_mobile || order.customer_phone);
  const normReqEmail = (customerEmail || '').trim().toLowerCase();
  const normOrderEmail = (order.customer_email || '').trim().toLowerCase();

  const matchesCustomerId = Boolean(customerId && order.customer_id && customerId === order.customer_id);
  const matchesMobile = Boolean(normReqMobile && normOrderMobile && normReqMobile === normOrderMobile);
  const matchesEmail = Boolean(normReqEmail && normOrderEmail && normReqEmail === normOrderEmail);

  if (!matchesCustomerId && !matchesMobile && !matchesEmail) {
    return {
      eligible: false,
      isVerifiedPurchase: false,
      error: 'Unauthorized: Order ownership verification failed. You can only review products from your own orders.',
    };
  }

  // Check product exists as an active item in the order
  const items = Array.isArray(order.items) ? order.items : [];
  const purchasedItem = items.find((it) => {
    const matchesProd =
      it.product_id === productId ||
      (productSlug && it.product_id === productSlug);
    const isActiveItem = it.status !== 'cancelled' && it.status !== 'removed';
    return matchesProd && isActiveItem;
  });

  if (!purchasedItem) {
    return {
      eligible: false,
      isVerifiedPurchase: false,
      error: 'This product was not found as an active purchased item in the specified order.',
    };
  }

  // Prevent duplicate reviews for the same product and order
  const duplicate = existingReviews.find(
    (r) =>
      r.id !== allowUpdateReviewId &&
      r.orderNumber?.toUpperCase() === order.order_number.toUpperCase() &&
      (r.productId === productId || (productSlug && r.productSlug === productSlug))
  );

  if (duplicate) {
    return {
      eligible: false,
      isVerifiedPurchase: true,
      error: 'You have already submitted a review for this product from this order.',
    };
  }

  return { eligible: true, isVerifiedPurchase: true };
}

/**
 * Validates a feedback request token against expiry, submission status, and order status.
 */
export function validateFeedbackToken(
  request: ProductFeedbackRequest | null | undefined,
  associatedOrder?: DbOrder | null,
  now: Date = new Date()
): { valid: boolean; reason?: 'not_found' | 'already_submitted' | 'expired' | 'revoked' | 'order_cancelled'; message?: string } {
  if (!request) {
    return {
      valid: false,
      reason: 'not_found',
      message: 'This feedback link is invalid or could not be found.',
    };
  }

  if (request.requestStatus === 'revoked') {
    return {
      valid: false,
      reason: 'revoked',
      message: 'This feedback link is no longer active.',
    };
  }

  if (request.requestStatus === 'submitted' || request.submittedAt) {
    return {
      valid: false,
      reason: 'already_submitted',
      message: 'Thank you! Feedback for this product and order has already been submitted.',
    };
  }

  if (associatedOrder && associatedOrder.order_status === 'cancelled') {
    return {
      valid: false,
      reason: 'order_cancelled',
      message: 'This order was cancelled and is no longer eligible for product feedback.',
    };
  }

  const expiry = new Date(request.expiryDate);
  if (!isNaN(expiry.getTime()) && now.getTime() > expiry.getTime()) {
    return {
      valid: false,
      reason: 'expired',
      message: 'This feedback link has expired. The feedback submission window has closed.',
    };
  }

  return { valid: true };
}

/**
 * Dynamic Rating Calculation (Approved Reviews Only)
 * Formula: Average Rating = Sum of Approved Review Ratings / Total Approved Reviews
 */
export function calculateProductRatingSummary(
  allReviews: ProductReview[],
  productId: string,
  productSlug?: string,
  productName?: string
): ProductRatingSummary {
  const normSlug = (productSlug || '').trim().toLowerCase();
  const normName = (productName || '').trim().toLowerCase();

  const productReviews = allReviews.filter((r) => {
    if (r.productId === productId) return true;
    const revSlug = (r.productSlug || '').trim().toLowerCase();
    const revIdLower = (r.productId || '').trim().toLowerCase();
    if (normSlug && (revSlug === normSlug || revIdLower === normSlug)) return true;
    if (normName && (r.productName || '').trim().toLowerCase() === normName) return true;
    return false;
  });

  const approved = productReviews.filter((r) => r.reviewStatus === 'approved');
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  let sum = 0;
  let verifiedCount = 0;

  for (const rev of approved) {
    const star = Math.max(1, Math.min(5, Math.round(rev.rating))) as 1 | 2 | 3 | 4 | 5;
    sum += star;
    distribution[star] += 1;
    if (rev.isVerifiedPurchase) verifiedCount += 1;
  }

  const totalApprovedReviews = approved.length;
  const averageRating =
    totalApprovedReviews > 0 ? Math.round((sum / totalApprovedReviews) * 100) / 100 : 0;

  return {
    productId,
    averageRating,
    totalApprovedReviews,
    totalReviewsAllStatuses: productReviews.length,
    distribution,
    verifiedCount,
  };
}

/**
 * Sorts reviews according to customer-selected criterion.
 */
export function sortReviews(reviews: ProductReview[], sortBy: ReviewSortBy): ProductReview[] {
  const copy = [...reviews];
  switch (sortBy) {
    case 'highest':
      return copy.sort((a, b) => b.rating - a.rating || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    case 'lowest':
      return copy.sort((a, b) => a.rating - b.rating || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    case 'helpful':
      return copy.sort((a, b) => (b.helpfulCount || 0) - (a.helpfulCount || 0) || b.rating - a.rating);
    case 'recent':
    default:
      return copy.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
}

// Simple client/service rate limiter to prevent spam floods
const reviewSubmissionTimestamps = new Map<string, number[]>();

export function checkReviewRateLimit(actorKey: string, maxPerWindow = 5, windowMs = 15 * 60 * 1000): {
  allowed: boolean;
  retryAfterSeconds?: number;
} {
  const now = Date.now();
  const key = actorKey.toLowerCase().trim() || 'anonymous';
  const timestamps = (reviewSubmissionTimestamps.get(key) || []).filter((ts) => now - ts < windowMs);

  if (timestamps.length >= maxPerWindow) {
    const oldest = timestamps[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  timestamps.push(now);
  reviewSubmissionTimestamps.set(key, timestamps);
  return { allowed: true };
}
