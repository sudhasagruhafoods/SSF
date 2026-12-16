// ============================================================
// Dedicated Customer Feedback Submission Page (/feedback/:token)
// Validates unique secure feedback token, displays purchased
// product details & Order ID, collects verified review + optional
// photos, prevents duplicate submission.
// ============================================================
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ImagePlus,
  X,
  Loader2,
  ArrowLeft,
  Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useReviewStore } from '@/hooks/useReviewStore';
import { useOrderStore } from '@/hooks/useOrderStore';
import { useProductStore } from '@/hooks/useProductStore';
import {
  validateFeedbackToken,
  type ProductFeedbackRequest,
} from '@/services/reviewService';
import { StarRatingInput } from '@/components/reviews/StarRating';
import AppImage, { validateProductImageFile } from '@/components/common/AppImage';

export default function FeedbackSubmissionPage() {
  const { token: paramToken } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const token = paramToken || searchParams.get('token') || '';

  const { getFeedbackRequestByToken, submitFeedbackByToken } = useReviewStore();
  const { orders } = useOrderStore();
  const { products } = useProductStore();

  const [loading, setLoading] = useState(true);
  const [request, setRequest] = useState<ProductFeedbackRequest | null>(null);
  const [tokenError, setTokenError] = useState<{
    reason?: string;
    message: string;
  } | null>(null);

  // Form state
  const [rating, setRating] = useState<number>(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewDescription, setReviewDescription] = useState('');
  const [uploadedImages, setUploadedImages] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let active = true;
    const loadRequest = async () => {
      setLoading(true);
      setTokenError(null);
      try {
        const req = await getFeedbackRequestByToken(token);
        if (!active) return;

        const matchingOrder = req
          ? orders.find(
              (o) =>
                o.order_number.toUpperCase() === req.orderNumber.toUpperCase() ||
                o.id === req.orderId
            ) || null
          : null;

        const check = validateFeedbackToken(req, matchingOrder);
        setRequest(req);
        if (!check.valid) {
          setTokenError({
            reason: check.reason,
            message: check.message || 'Invalid feedback link.',
          });
        }
      } catch {
        if (active) {
          setTokenError({
            reason: 'not_found',
            message: 'Unable to validate this feedback link. Please try again later.',
          });
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadRequest();
    return () => {
      active = false;
    };
  }, [token, getFeedbackRequestByToken, orders]);

  const matchedProduct = request
    ? products.find((p) => p.id === request.productId || p.slug === request.productSlug)
    : null;

  const productImage = request?.productImage || matchedProduct?.images?.[0] || '';
  const productSlug = request?.productSlug || matchedProduct?.slug || request?.productId;

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    if (uploadedImages.length + files.length > 4) {
      toast.error('You can upload up to 4 images.');
      return;
    }

    for (const file of files) {
      const res = await validateProductImageFile(file);
      if (!res.valid || !res.dataUrl) {
        toast.error(res.error || 'Invalid image file.');
        continue;
      }
      setUploadedImages((prev) => [...prev, res.dataUrl!].slice(0, 4));
    }
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request) return;

    setIsSubmitting(true);
    try {
      const res = await submitFeedbackByToken({
        token,
        rating,
        reviewTitle,
        reviewDescription,
        reviewImages: uploadedImages,
      });

      if (!res.success) {
        toast.error(res.error || 'Failed to submit feedback.');
        return;
      }

      setSubmitted(true);
      toast.success('Thank you! Your verified review has been submitted.');
    } catch {
      toast.error('Unexpected error submitting review.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[70vh] bg-brand-cream flex items-center justify-center px-4">
        <div className="text-center space-y-3">
          <Loader2 className="w-10 h-10 text-brand-green animate-spin mx-auto" />
          <p className="text-sm font-medium text-gray-600">
            Verifying your personalized feedback link...
          </p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-[75vh] bg-brand-cream flex items-center justify-center px-4 py-12">
        <div className="max-w-lg w-full bg-white rounded-3xl shadow-card border border-emerald-100 p-8 text-center space-y-5">
          <div className="w-16 h-16 rounded-full bg-emerald-50 text-brand-green flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-10 h-10" />
          </div>
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full mb-3">
              <ShieldCheck className="w-3.5 h-3.5" />
              Verified Purchase Review Recorded
            </span>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-gray-900">
              Thank You for Your Feedback!
            </h1>
            <p className="text-sm text-gray-600 mt-2 leading-relaxed">
              Your review for <strong>{request?.productName}</strong> (Order{' '}
              <strong>#{request?.orderNumber}</strong>) has been successfully submitted.
              Once approved by our moderation team, it will be published on the product page.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            {productSlug && (
              <Link
                to={`/products/${productSlug}`}
                className="flex-1 py-3 px-5 rounded-xl bg-brand-green text-white font-bold text-sm hover:bg-brand-green-dark transition-colors"
              >
                View Product Page
              </Link>
            )}
            <Link
              to="/products"
              className="flex-1 py-3 px-5 rounded-xl border border-gray-200 text-gray-700 font-semibold text-sm hover:bg-gray-50 transition-colors"
            >
              Continue Shopping
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (tokenError || !request) {
    const isAlreadySubmitted = tokenError?.reason === 'already_submitted';
    const isExpired = tokenError?.reason === 'expired';
    return (
      <div className="min-h-[75vh] bg-brand-cream flex items-center justify-center px-4 py-12">
        <div className="max-w-md w-full bg-white rounded-3xl shadow-card border border-gray-100 p-8 text-center space-y-4">
          <div
            className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto ${
              isAlreadySubmitted
                ? 'bg-emerald-50 text-emerald-600'
                : isExpired
                ? 'bg-amber-50 text-amber-600'
                : 'bg-red-50 text-red-600'
            }`}
          >
            {isAlreadySubmitted ? (
              <CheckCircle2 className="w-8 h-8" />
            ) : isExpired ? (
              <Clock className="w-8 h-8" />
            ) : (
              <AlertTriangle className="w-8 h-8" />
            )}
          </div>
          <h1 className="font-display text-2xl font-bold text-gray-900">
            {isAlreadySubmitted
              ? 'Feedback Already Submitted'
              : isExpired
              ? 'Feedback Window Expired'
              : 'Invalid Feedback Link'}
          </h1>
          <p className="text-sm text-gray-600 leading-relaxed">
            {tokenError?.message || 'This feedback link is not valid.'}
          </p>
          <div className="pt-2">
            <Link
              to="/products"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-brand-green text-white font-bold text-sm hover:bg-brand-green-dark transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Browse Our Products
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-brand-cream py-8 sm:py-12 px-4">
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="text-center mb-6">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-green bg-brand-light-green px-3 py-1 rounded-full mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            Verified Customer Feedback
          </span>
          <h1 className="font-display text-3xl font-bold text-gray-900">
            Rate Your Product
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Hello <strong>{request.customerName}</strong>! Share your experience to help other food lovers.
          </p>
        </div>

        {/* Product Summary Card */}
        <div className="bg-white rounded-2xl shadow-card border border-gray-100 p-5 mb-6 flex items-center gap-4">
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden bg-brand-light-green flex-shrink-0 border border-gray-100">
            <AppImage
              src={productImage}
              alt={request.productName}
              className="w-full h-full object-cover"
              containerClassName="w-full h-full"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                <ShieldCheck className="w-3 h-3" />
                Verified Purchase
              </span>
              <span className="text-xs font-mono text-gray-500">
                Order #{request.orderNumber}
              </span>
            </div>
            <h2 className="font-bold text-lg text-gray-900 truncate">
              {request.productName}
            </h2>
            <p className="text-xs text-gray-400 mt-1">
              Link valid until{' '}
              {new Date(request.expiryDate).toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })}
            </p>
          </div>
        </div>

        {/* Review Submission Form */}
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl shadow-card border border-gray-100 p-6 sm:p-8 space-y-6"
        >
          {/* Star Rating */}
          <div>
            <label className="block text-sm font-bold text-gray-800 mb-2">
              How would you rate this product? *
            </label>
            <StarRatingInput value={rating} onChange={setRating} size="lg" />
          </div>

          {/* Review Title */}
          <div>
            <label
              htmlFor="feedback-title"
              className="block text-sm font-bold text-gray-800 mb-1.5"
            >
              Review Title *
            </label>
            <input
              id="feedback-title"
              type="text"
              required
              minLength={3}
              maxLength={150}
              value={reviewTitle}
              onChange={(e) => setReviewTitle(e.target.value)}
              placeholder="e.g., Fresh, authentic taste just like homemade!"
              className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:border-brand-green focus:ring-2 focus:ring-brand-green/15"
            />
          </div>

          {/* Experience & Feedback Text */}
          <div>
            <label
              htmlFor="feedback-description"
              className="block text-sm font-bold text-gray-800 mb-1.5"
            >
              Product Experience &amp; Feedback *
            </label>
            <textarea
              id="feedback-description"
              required
              minLength={10}
              maxLength={2000}
              rows={5}
              value={reviewDescription}
              onChange={(e) => setReviewDescription(e.target.value)}
              placeholder="Share what you liked about the flavor, spice balance, aroma, packaging, or delivery..."
              className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:border-brand-green focus:ring-2 focus:ring-brand-green/15"
            />
            <p className="text-[11px] text-gray-400 mt-1 text-right">
              {reviewDescription.length}/2000 characters
            </p>
          </div>

          {/* Optional Image Upload */}
          <div>
            <label className="block text-sm font-bold text-gray-800 mb-1.5">
              Upload Product Photos (Optional)
            </label>
            <p className="text-xs text-gray-500 mb-3">
              Add up to 4 photos (JPEG, PNG, or WebP, max 5MB each).
            </p>
            <div className="flex flex-wrap gap-3">
              {uploadedImages.map((img, idx) => (
                <div
                  key={idx}
                  className="relative w-20 h-20 rounded-xl overflow-hidden border border-gray-200"
                >
                  <img
                    src={img}
                    alt={`Uploaded ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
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
                <label className="w-20 h-20 rounded-xl border-2 border-dashed border-gray-300 hover:border-brand-green flex flex-col items-center justify-center text-gray-400 hover:text-brand-green cursor-pointer transition-colors">
                  <ImagePlus className="w-5 h-5" />
                  <span className="text-[10px] font-semibold mt-1">Add Photo</span>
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

          {/* Submit */}
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3.5 px-6 rounded-xl bg-brand-green hover:bg-brand-green-dark text-white font-bold text-base shadow-green-glow transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                Submitting Review...
              </>
            ) : (
              'Submit Review'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
