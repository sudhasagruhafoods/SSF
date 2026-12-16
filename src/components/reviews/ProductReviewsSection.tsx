// ============================================================
// Customer Product Reviews & Ratings Section (Product Detail Page)
// - Dynamic average star rating & star breakdown (approved only)
// - Sort by: Most Recent, Highest Rating, Lowest Rating, Most Helpful
// - Verified Purchase badge, privacy-conscious customer name
// - Interactive review submission form with image upload & validation
// ============================================================
import { useState, useMemo } from 'react';
import {
  Star,
  ShieldCheck,
  ThumbsUp,
  ImagePlus,
  X,
  CheckCircle2,
  SlidersHorizontal,
  MessageSquarePlus,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import type { Product } from '@/data/products';
import { useReviewStore } from '@/hooks/useReviewStore';
import { useCustomerAuthStore } from '@/hooks/useCustomerAuthStore';
import { useOrderStore } from '@/hooks/useOrderStore';
import {
  calculateProductRatingSummary,
  formatPublicCustomerName,
  getStarRatingLabel,
  sortReviews,
  type ReviewSortBy,
} from '@/services/reviewService';
import { StarRatingDisplay, StarRatingInput } from './StarRating';
import { validateProductImageFile } from '@/components/common/AppImage';

interface ProductReviewsSectionProps {
  product: Product;
}

export default function ProductReviewsSection({ product }: ProductReviewsSectionProps) {
  const { reviews, submitProductReview, markReviewHelpful } = useReviewStore();
  const { customer, isAuthenticated } = useCustomerAuthStore();
  const { orders } = useOrderStore();

  const [sortBy, setSortBy] = useState<ReviewSortBy>('recent');
  const [starFilter, setStarFilter] = useState<number | 'all'>('all');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [showWriteForm, setShowWriteForm] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // Review Form State
  const [rating, setRating] = useState<number>(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewDescription, setReviewDescription] = useState('');
  const [customerName, setCustomerName] = useState(customer?.name || '');
  const [customerMobile, setCustomerMobile] = useState(customer?.phone || '');
  const [customerEmail, setCustomerEmail] = useState(customer?.email || '');
  const [orderNumber, setOrderNumber] = useState('');
  const [uploadedImages, setUploadedImages] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [formError, setFormError] = useState('');

  // Dynamic rating summary strictly from APPROVED reviews
  const summary = useMemo(
    () => calculateProductRatingSummary(reviews, product.id, product.slug, product.name_en),
    [reviews, product.id, product.slug, product.name_en]
  );

  // Eligible orders for the currently logged-in customer (for quick selection)
  const customerEligibleOrders = useMemo(() => {
    if (!customer) return [];
    const custMob = (customer.phone || '').replace(/\D/g, '').slice(-10);
    const custEmail = (customer.email || '').trim().toLowerCase();
    return orders.filter((o) => {
      if (o.order_status === 'cancelled') return false;
      if (o.payment_status === 'failed' || o.payment_status === 'refunded') return false;
      const oMob = (o.customer_mobile || o.customer_phone || '').replace(/\D/g, '').slice(-10);
      const oEmail = (o.customer_email || '').trim().toLowerCase();
      const ownsOrder =
        (customer.id && o.customer_id === customer.id) ||
        (custMob && oMob && custMob === oMob) ||
        (custEmail && oEmail && custEmail === oEmail);
      if (!ownsOrder) return false;
      const hasProduct = (o.items || []).some(
        (it) =>
          (it.product_id === product.id || it.product_id === product.slug) &&
          it.status !== 'cancelled' &&
          it.status !== 'removed'
      );
      if (!hasProduct) return false;
      const alreadyReviewed = reviews.some(
        (r) =>
          r.orderNumber?.toUpperCase() === o.order_number.toUpperCase() &&
          (r.productId === product.id || r.productSlug === product.slug)
      );
      return !alreadyReviewed;
    });
  }, [customer, orders, product.id, product.slug, reviews]);

  // Publicly visible approved reviews with sorting & filters
  const displayedReviews = useMemo(() => {
    const normSlug = (product.slug || '').trim().toLowerCase();
    const normName = (product.name_en || '').trim().toLowerCase();
    let list = reviews.filter((r) => {
      if (r.reviewStatus !== 'approved') return false;
      if (r.productId === product.id) return true;
      const revSlug = (r.productSlug || '').trim().toLowerCase();
      const revIdLower = (r.productId || '').trim().toLowerCase();
      if (normSlug && (revSlug === normSlug || revIdLower === normSlug)) return true;
      if (normName && (r.productName || '').trim().toLowerCase() === normName) return true;
      return false;
    });

    if (starFilter !== 'all') {
      list = list.filter((r) => r.rating === starFilter);
    }

    if (verifiedOnly) {
      list = list.filter((r) => r.isVerifiedPurchase);
    }

    return sortReviews(list, sortBy);
  }, [reviews, product.id, product.slug, starFilter, verifiedOnly, sortBy]);

  // Voter key for helpful button deduplication
  const voterKey = useMemo(() => {
    if (customer?.id) return customer.id;
    if (typeof window !== 'undefined') {
      let guestId = localStorage.getItem('ssf_review_voter_id');
      if (!guestId) {
        guestId = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        localStorage.setItem('ssf_review_voter_id', guestId);
      }
      return guestId;
    }
    return 'guest';
  }, [customer?.id]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    if (uploadedImages.length + files.length > 4) {
      toast.error('You can upload up to 4 product images per review.');
      return;
    }

    for (const file of files) {
      const check = await validateProductImageFile(file);
      if (!check.valid || !check.dataUrl) {
        toast.error(check.error || 'Invalid image file.');
        continue;
      }
      setUploadedImages((prev) => [...prev, check.dataUrl!].slice(0, 4));
    }
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setIsSubmitting(true);

    try {
      const result = await submitProductReview({
        productId: product.id,
        productSlug: product.slug,
        productName: product.name_en,
        customerId: customer?.id || null,
        customerName: customerName.trim() || customer?.name || '',
        customerEmail: customerEmail.trim() || customer?.email || null,
        customerMobile: customerMobile.trim() || customer?.phone || null,
        orderNumber: orderNumber.trim() || null,
        rating,
        reviewTitle,
        reviewDescription,
        reviewImages: uploadedImages,
      });

      if (!result.success) {
        setFormError(result.error || 'Unable to submit review.');
        toast.error(result.error || 'Unable to submit review.');
        return;
      }

      setSubmitSuccess(true);
      setReviewTitle('');
      setReviewDescription('');
      setOrderNumber('');
      setUploadedImages([]);
      setRating(5);
      toast.success('Thank you! Your review has been submitted and is pending moderation.');
    } catch {
      setFormError('Something went wrong while submitting your review.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section id="customer-reviews" className="bg-white rounded-2xl shadow-card border border-gray-100 p-6 sm:p-8 mb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-gray-100">
        <div>
          <h2 className="font-display text-2xl font-bold text-gray-900">
            Customer Reviews &amp; Ratings
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            Authentic feedback from verified {product.name_en} customers
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowWriteForm((prev) => !prev);
            setSubmitSuccess(false);
            setFormError('');
          }}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-brand-green hover:bg-brand-green-dark text-white font-semibold text-sm transition-all shadow-sm cursor-pointer"
        >
          <MessageSquarePlus className="w-4 h-4" />
          {showWriteForm ? 'Close Review Form' : 'Write a Review'}
        </button>
      </div>

      {/* Rating Summary Overview */}
      <div className="grid md:grid-cols-12 gap-8 py-6 border-b border-gray-100">
        {/* Left: Aggregate Score */}
        <div className="md:col-span-4 flex flex-col items-center justify-center text-center bg-brand-cream/60 rounded-2xl p-6 border border-amber-100">
          <p className="text-5xl font-extrabold text-gray-900">
            {summary.totalApprovedReviews > 0 ? summary.averageRating.toFixed(1) : '0.0'}
          </p>
          <div className="mt-2">
            <StarRatingDisplay
              rating={summary.averageRating}
              reviewCount={summary.totalApprovedReviews}
              size="lg"
              showNumeric={false}
              showCount={false}
            />
          </div>
          <p className="text-sm font-semibold text-gray-700 mt-2">
            {summary.totalApprovedReviews > 0
              ? `${getStarRatingLabel(summary.averageRating)} • Based on ${summary.totalApprovedReviews} approved ${
                  summary.totalApprovedReviews === 1 ? 'review' : 'reviews'
                }`
              : 'No approved reviews yet'}
          </p>
          {summary.verifiedCount > 0 && (
            <span className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
              <ShieldCheck className="w-3.5 h-3.5" />
              {summary.verifiedCount} Verified{' '}
              {summary.verifiedCount === 1 ? 'Purchase' : 'Purchases'}
            </span>
          )}
        </div>

        {/* Right: 5★ to 1★ Distribution Bars */}
        <div className="md:col-span-8 flex flex-col justify-center space-y-2.5">
          {([5, 4, 3, 2, 1] as const).map((star) => {
            const count = summary.distribution[star] || 0;
            const pct =
              summary.totalApprovedReviews > 0
                ? Math.round((count / summary.totalApprovedReviews) * 100)
                : 0;
            const isSelected = starFilter === star;

            return (
              <button
                key={star}
                type="button"
                onClick={() => setStarFilter(isSelected ? 'all' : star)}
                className={`w-full flex items-center gap-3 group text-left px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                  isSelected ? 'bg-amber-50 ring-1 ring-amber-300' : 'hover:bg-gray-50'
                }`}
              >
                <span className="flex items-center gap-1 text-xs font-bold text-gray-700 w-12 flex-shrink-0">
                  {star} <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                </span>
                <div className="flex-1 h-2.5 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-amber-400 rounded-full transition-all duration-500"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="text-xs text-gray-500 w-20 text-right flex-shrink-0">
                  {count} ({pct}%)
                </span>
              </button>
            );
          })}
          {starFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setStarFilter('all')}
              className="text-xs text-brand-green font-semibold hover:underline self-start mt-1 cursor-pointer"
            >
              Clear {starFilter}-star filter
            </button>
          )}
        </div>
      </div>

      {/* Write a Review Form */}
      {showWriteForm && (
        <div className="my-6 bg-gray-50 border border-gray-200 rounded-2xl p-5 sm:p-6">
          {submitSuccess ? (
            <div className="text-center py-6 space-y-3">
              <CheckCircle2 className="w-12 h-12 text-brand-green mx-auto" />
              <h3 className="text-lg font-bold text-gray-900">
                Thank You for Sharing Your Review!
              </h3>
              <p className="text-sm text-gray-600 max-w-md mx-auto">
                Your review has been saved and submitted for moderation. Once approved by our team, it will appear publicly on this product page and update the overall rating.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmitSuccess(false);
                  setShowWriteForm(false);
                }}
                className="px-5 py-2 bg-brand-green text-white text-sm font-semibold rounded-xl hover:bg-brand-green-dark transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  Rate &amp; Review {product.name_en}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Include your Order ID to earn a Verified Purchase badge. Your mobile/email is used strictly for ownership verification and is never shown publicly.
                </p>
              </div>

              {formError && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm">
                  <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Star Selector */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Overall Star Rating *
                </label>
                <StarRatingInput value={rating} onChange={setRating} />
              </div>

              {/* Customer Info + Optional Order Verification */}
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Your Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g., Padmasaikiran V."
                    className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-brand-green"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Order ID (Optional — for Verified Purchase Badge)
                  </label>
                  {customerEligibleOrders.length > 0 ? (
                    <select
                      value={orderNumber}
                      onChange={(e) => setOrderNumber(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-brand-green"
                    >
                      <option value="">Select your order (optional)</option>
                      {customerEligibleOrders.map((o) => (
                        <option key={o.id} value={o.order_number}>
                          {o.order_number} ({new Date(o.created_at).toLocaleDateString('en-IN')})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={orderNumber}
                      onChange={(e) => setOrderNumber(e.target.value)}
                      placeholder="e.g., SSF-20261216-1234"
                      className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-brand-green"
                    />
                  )}
                </div>

                {orderNumber.trim() && !isAuthenticated && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Order Mobile Number (for ownership check)
                      </label>
                      <input
                        type="tel"
                        value={customerMobile}
                        onChange={(e) => setCustomerMobile(e.target.value)}
                        placeholder="10-digit mobile used on order"
                        className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-brand-green"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Order Email (optional verification)
                      </label>
                      <input
                        type="email"
                        value={customerEmail}
                        onChange={(e) => setCustomerEmail(e.target.value)}
                        placeholder="Email used on order"
                        className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-brand-green"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Review Title */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Review Title *
                </label>
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={reviewTitle}
                  onChange={(e) => setReviewTitle(e.target.value)}
                  placeholder="Summarize your experience (e.g., Authentic homemade taste!)"
                  className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-brand-green"
                />
              </div>

              {/* Detailed Feedback */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Detailed Product Feedback *
                </label>
                <textarea
                  required
                  rows={4}
                  maxLength={2000}
                  value={reviewDescription}
                  onChange={(e) => setReviewDescription(e.target.value)}
                  placeholder="Tell other customers about the taste, freshness, packaging, and quality..."
                  className="w-full px-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-brand-green"
                />
              </div>

              {/* Optional Product Images */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-2">
                  Add Product Photos (Optional — up to 4 images, JPEG/PNG/WebP, max 5MB)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  {uploadedImages.map((img, idx) => (
                    <div
                      key={idx}
                      className="relative w-20 h-20 rounded-xl overflow-hidden border border-gray-200 bg-white"
                    >
                      <img src={img} alt={`Upload ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() =>
                          setUploadedImages((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 bg-black/70 text-white rounded-full p-0.5 hover:bg-red-600 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {uploadedImages.length < 4 && (
                    <label className="w-20 h-20 rounded-xl border-2 border-dashed border-gray-300 hover:border-brand-green flex flex-col items-center justify-center text-gray-400 hover:text-brand-green cursor-pointer transition-colors bg-white">
                      <ImagePlus className="w-5 h-5" />
                      <span className="text-[10px] font-medium mt-1">Add Photo</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
                        onChange={handleImageUpload}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowWriteForm(false)}
                  className="px-4 py-2.5 rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-100 text-sm font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-brand-green hover:bg-brand-green-dark text-white text-sm font-bold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Submit Review
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Sort & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4">
        <div className="flex items-center gap-3 flex-wrap">
          <p className="text-sm font-semibold text-gray-700">
            Showing {displayedReviews.length} approved{' '}
            {displayedReviews.length === 1 ? 'review' : 'reviews'}
          </p>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
              className="rounded border-gray-300 text-brand-green focus:ring-brand-green"
            />
            Verified Purchases Only
          </label>
        </div>

        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-gray-400" />
          <label htmlFor="review-sort" className="text-xs font-medium text-gray-500">
            Sort by:
          </label>
          <select
            id="review-sort"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ReviewSortBy)}
            className="px-3 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 focus:outline-none focus:border-brand-green"
          >
            <option value="recent">Most Recent</option>
            <option value="highest">Highest Rating</option>
            <option value="lowest">Lowest Rating</option>
            <option value="helpful">Most Helpful</option>
          </select>
        </div>
      </div>

      {/* Reviews List */}
      {displayedReviews.length === 0 ? (
        <div className="text-center py-12 bg-gray-50/70 rounded-2xl border border-dashed border-gray-200">
          <Star className="w-12 h-12 text-gray-200 mx-auto mb-3" />
          <h3 className="text-base font-bold text-gray-700">
            {starFilter !== 'all' || verifiedOnly
              ? 'No reviews match your selected filters'
              : 'No approved reviews yet'}
          </h3>
          <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">
            {starFilter !== 'all' || verifiedOnly
              ? 'Try clearing your filter to view all customer reviews.'
              : `Be the first to share your experience with ${product.name_en}!`}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {displayedReviews.map((rev) => {
            const hasVoted = rev.helpfulVoters.includes(voterKey);
            return (
              <article
                key={rev.id}
                className="p-5 rounded-2xl border border-gray-100 bg-gray-50/40 hover:bg-white hover:shadow-sm transition-all"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 mb-3">
                  <div>
                    <StarRatingDisplay
                      rating={rev.rating}
                      reviewCount={1}
                      size="sm"
                      showNumeric={false}
                      showCount={false}
                      showLabel
                    />
                    <h4 className="font-bold text-gray-900 text-base mt-1.5">
                      {rev.reviewTitle}
                    </h4>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap text-xs text-gray-500">
                    {rev.isVerifiedPurchase && (
                      <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold px-2.5 py-0.5 rounded-full">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Verified Purchase
                      </span>
                    )}
                    <span>
                      {new Date(rev.createdAt).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                </div>

                <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">
                  {rev.reviewDescription}
                </p>

                {/* Review Images */}
                {rev.reviewImages && rev.reviewImages.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-3">
                    {rev.reviewImages.map((img, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setLightboxImage(img)}
                        className="w-20 h-20 rounded-xl overflow-hidden border border-gray-200 hover:ring-2 hover:ring-brand-green transition-all cursor-pointer"
                      >
                        <img
                          src={img}
                          alt={`Customer photo ${i + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}

                {/* Footer: Masked Customer Name + Helpful Button */}
                <div className="flex items-center justify-between gap-3 mt-4 pt-3 border-t border-gray-100">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-full bg-brand-light-green text-brand-green font-bold text-xs flex items-center justify-center">
                      {formatPublicCustomerName(rev.customerName)[0]}
                    </div>
                    <span className="text-xs font-semibold text-gray-700">
                      {formatPublicCustomerName(rev.customerName)}
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={hasVoted}
                    onClick={() => {
                      markReviewHelpful(rev.id, voterKey);
                      toast.success('Thanks for marking this review helpful!');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                      hasVoted
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 cursor-default'
                        : 'bg-white text-gray-600 border-gray-200 hover:border-brand-green hover:text-brand-green cursor-pointer'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    Helpful ({rev.helpfulCount || 0})
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="relative max-w-2xl w-full" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-10 right-0 text-white hover:text-gray-300 p-1 cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
            <img
              src={lightboxImage}
              alt="Customer review"
              className="w-full max-h-[80vh] object-contain rounded-2xl bg-black"
            />
          </div>
        </div>
      )}
    </section>
  );
}
