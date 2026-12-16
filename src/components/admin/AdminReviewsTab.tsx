// ============================================================
// Admin Console Module: Product Management → Customer Reviews & Feedback
// - Dashboard Summary (Total, Average Rating, Pending, Approved, Rejected,
//   Highest Rated Products, Most Reviewed Products)
// - Full Review Management Grid with Filters, Search, View/Edit/Approve/Reject,
//   Spam Flagging, Product Review History & CSV Export
// - Automated Feedback Requests Monitor & Configurable Submission Window
// ============================================================
import { useState, useMemo } from 'react';
import {
  Star,
  CheckCircle2,
  XCircle,
  Clock,
  Eye,
  Edit2,
  Trash2,
  Search,
  Download,
  ShieldCheck,
  Flag,
  Send,
  Copy,
  RefreshCw,
  X,
  Image as ImageIcon,
  TrendingUp,
  Award,
  MessageSquare,
  Sliders,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useReviewStore } from '@/hooks/useReviewStore';
import { useProductStore } from '@/hooks/useProductStore';
import { useOrderStore } from '@/hooks/useOrderStore';
import { useAdminAuthStore } from '@/hooks/useAdminAuthStore';
import {
  buildFeedbackUrl,
  calculateProductRatingSummary,
  getStarRatingLabel,
  type ProductReview,
  type ReviewStatus,
} from '@/services/reviewService';
import { exportReviewsToCsv } from '@/services/csvExportService';

export default function AdminReviewsTab() {
  const {
    reviews,
    feedbackRequests,
    feedbackWorkflowConfig,
    moderateReview,
    updateReviewByAdmin,
    deleteReview,
    toggleSpamFlag,
    triggerOrderFeedbackRequests,
    updateFeedbackWorkflowConfig,
    fetchReviewsAndFeedback,
    isLoading,
  } = useReviewStore();
  const { products } = useProductStore();
  const { orders } = useOrderStore();
  const { currentUser } = useAdminAuthStore();

  const [subTab, setSubTab] = useState<'reviews' | 'feedback_requests'>('reviews');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [productFilter, setProductFilter] = useState('all');
  const [ratingFilter, setRatingFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Modals
  const [viewingReview, setViewingReview] = useState<ProductReview | null>(null);
  const [editingReview, setEditingReview] = useState<ProductReview | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editRating, setEditRating] = useState(5);
  const [editStatus, setEditStatus] = useState<ReviewStatus>('approved');
  const [editNote, setEditNote] = useState('');

  // Workflow settings form
  const [windowDaysInput, setWindowDaysInput] = useState(
    String(feedbackWorkflowConfig.feedbackWindowDays || 30)
  );
  const [autoSendInput, setAutoSendInput] = useState(
    feedbackWorkflowConfig.autoSendFeedbackOnDelivery
  );
  const [selectedOrderToTrigger, setSelectedOrderToTrigger] = useState('');
  const [isTriggering, setIsTriggering] = useState(false);

  const adminActor = useMemo(
    () => ({
      email: currentUser?.email || 'admin@sudhaswagruha.com',
      role: currentUser?.role || 'ROOT_ADMIN',
      name: currentUser?.full_name || 'Administrator',
    }),
    [currentUser]
  );

  // Dashboard Summary KPIs
  const dashboardStats = useMemo(() => {
    const total = reviews.length;
    const pending = reviews.filter((r) => r.reviewStatus === 'pending').length;
    const approvedList = reviews.filter((r) => r.reviewStatus === 'approved');
    const approved = approvedList.length;
    const rejected = reviews.filter((r) => r.reviewStatus === 'rejected').length;
    const avgRating =
      approved > 0
        ? Math.round(
            (approvedList.reduce((sum, r) => sum + r.rating, 0) / approved) * 100
          ) / 100
        : 0;

    // Per-product summaries for leaderboards
    const productSummaries = products
      .map((p) => {
        const s = calculateProductRatingSummary(reviews, p.id, p.slug);
        return {
          productId: p.id,
          productName: p.name_en,
          averageRating: s.averageRating,
          approvedCount: s.totalApprovedReviews,
          totalCount: s.totalReviewsAllStatuses,
        };
      })
      .filter((item) => item.totalCount > 0);

    const highestRatedProducts = [...productSummaries]
      .filter((p) => p.approvedCount > 0)
      .sort((a, b) => b.averageRating - a.averageRating || b.approvedCount - a.approvedCount)
      .slice(0, 5);

    const mostReviewedProducts = [...productSummaries]
      .sort((a, b) => b.totalCount - a.totalCount || b.averageRating - a.averageRating)
      .slice(0, 5);

    return {
      total,
      pending,
      approved,
      rejected,
      avgRating,
      highestRatedProducts,
      mostReviewedProducts,
    };
  }, [reviews, products]);

  // Filtered Reviews Grid
  const filteredReviews = useMemo(() => {
    return reviews.filter((r) => {
      if (productFilter !== 'all' && r.productId !== productFilter) return false;
      if (ratingFilter !== 'all' && r.rating !== Number(ratingFilter)) return false;
      if (statusFilter === 'spam') {
        if (!r.isFlaggedSpam) return false;
      } else if (statusFilter !== 'all' && r.reviewStatus !== statusFilter) {
        return false;
      }

      if (dateFrom) {
        const fromMs = new Date(`${dateFrom}T00:00:00`).getTime();
        if (new Date(r.createdAt).getTime() < fromMs) return false;
      }
      if (dateTo) {
        const toMs = new Date(`${dateTo}T23:59:59.999`).getTime();
        if (new Date(r.createdAt).getTime() > toMs) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hit =
          r.id.toLowerCase().includes(q) ||
          r.customerName.toLowerCase().includes(q) ||
          (r.orderNumber || '').toLowerCase().includes(q) ||
          r.productName.toLowerCase().includes(q) ||
          r.reviewTitle.toLowerCase().includes(q) ||
          r.reviewDescription.toLowerCase().includes(q);
        if (!hit) return false;
      }

      return true;
    });
  }, [reviews, productFilter, ratingFilter, statusFilter, dateFrom, dateTo, searchQuery]);

  // Delivered eligible orders for manual trigger / resend
  const deliveredEligibleOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.order_status === 'delivered' &&
          o.payment_status !== 'failed' &&
          o.payment_status !== 'refunded'
      ),
    [orders]
  );

  // Product review history for the currently viewed review's product
  const viewedProductHistory = useMemo(() => {
    if (!viewingReview) return [];
    return reviews.filter((r) => r.productId === viewingReview.productId);
  }, [viewingReview, reviews]);

  const openEditModal = (rev: ProductReview) => {
    setEditingReview(rev);
    setEditTitle(rev.reviewTitle);
    setEditDescription(rev.reviewDescription);
    setEditRating(rev.rating);
    setEditStatus(rev.reviewStatus);
    setEditNote(rev.moderationNote || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReview) return;
    const res = await updateReviewByAdmin(
      editingReview.id,
      {
        reviewTitle: editTitle.trim(),
        reviewDescription: editDescription.trim(),
        rating: editRating,
        reviewStatus: editStatus,
        moderationNote: editNote.trim() || null,
      },
      adminActor
    );
    if (res.success) {
      toast.success('Review updated & product rating recalculated!');
      setEditingReview(null);
    } else {
      toast.error(res.error || 'Failed to update review');
    }
  };

  const handleModerate = async (rev: ProductReview, status: ReviewStatus) => {
    const res = await moderateReview(rev.id, status, adminActor);
    if (res.success) {
      toast.success(
        `Review ${status === 'approved' ? 'approved & published' : 'rejected'} — product rating updated!`
      );
      if (viewingReview?.id === rev.id) {
        setViewingReview({ ...rev, reviewStatus: status });
      }
    } else {
      toast.error(res.error || 'Failed to update review status');
    }
  };

  const handleDelete = async (rev: ProductReview) => {
    if (!window.confirm(`Permanently delete review ${rev.id} for ${rev.productName}?`)) return;
    const res = await deleteReview(rev.id, adminActor);
    if (res.success) {
      toast.success('Review deleted & product rating recalculated.');
      if (viewingReview?.id === rev.id) setViewingReview(null);
    }
  };

  const handleSaveWorkflowConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const days = Math.max(1, Math.min(365, Number(windowDaysInput) || 30));
    await updateFeedbackWorkflowConfig(
      {
        feedbackWindowDays: days,
        autoSendFeedbackOnDelivery: autoSendInput,
      },
      adminActor
    );
    setWindowDaysInput(String(days));
    toast.success('Feedback request workflow configuration saved!');
  };

  const handleManualTriggerFeedback = async () => {
    const targetOrder = deliveredEligibleOrders.find(
      (o) => o.order_number === selectedOrderToTrigger
    );
    if (!targetOrder) {
      toast.error('Please select a delivered order first.');
      return;
    }
    setIsTriggering(true);
    try {
      const res = await triggerOrderFeedbackRequests(targetOrder, { forceResend: false });
      if (res.error) {
        toast.error(res.error);
      } else if (res.generated.length > 0) {
        toast.success(
          `Sent ${res.generated.length} feedback link(s) for Order ${targetOrder.order_number}!`
        );
      } else {
        toast(
          `No new links generated (${res.skippedDuplicates} already sent or reviewed — duplicate prevented).`,
          { icon: 'ℹ️' }
        );
      }
    } finally {
      setIsTriggering(false);
    }
  };

  const statusBadge = (status: ReviewStatus, isSpam?: boolean) => {
    if (isSpam) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
          <Flag className="w-3 h-3" /> Spam / {status}
        </span>
      );
    }
    if (status === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
          <CheckCircle2 className="w-3 h-3" /> Approved
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-500/20 text-red-300 border border-red-500/40">
          <XCircle className="w-3 h-3" /> Rejected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
        <Clock className="w-3 h-3" /> Pending
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/90 border border-slate-800 rounded-2xl p-5">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-emerald-400" />
            Customer Reviews &amp; Feedback Management
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Moderate customer reviews, control public visibility, and manage automated post-order feedback requests.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setSubTab('reviews')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              subTab === 'reviews'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Reviews Moderation ({reviews.length})
          </button>
          <button
            onClick={() => setSubTab('feedback_requests')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              subTab === 'feedback_requests'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Feedback Requests ({feedbackRequests.length})
          </button>
          <button
            onClick={() => {
              fetchReviewsAndFeedback();
              toast.success('Refreshed reviews from database');
            }}
            disabled={isLoading}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
            title="Refresh from cloud DB"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Dashboard Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total Reviews
          </p>
          <p className="text-2xl font-extrabold text-white mt-1 font-mono">
            {dashboardStats.total}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">All submissions</p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Avg Approved Rating
          </p>
          <p className="text-2xl font-extrabold text-amber-400 mt-1 font-mono flex items-center gap-1.5">
            <span>{dashboardStats.avgRating.toFixed(2)}</span>
            <Star className="w-5 h-5 fill-amber-400 text-amber-400" />
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Out of 5.00</p>
        </div>

        <div className="bg-slate-900/90 border border-amber-500/30 rounded-2xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
            Pending Review
          </p>
          <p className="text-2xl font-extrabold text-amber-300 mt-1 font-mono">
            {dashboardStats.pending}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Awaiting approval</p>
        </div>

        <div className="bg-slate-900/90 border border-emerald-500/30 rounded-2xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
            Approved Reviews
          </p>
          <p className="text-2xl font-extrabold text-emerald-300 mt-1 font-mono">
            {dashboardStats.approved}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Publicly visible</p>
        </div>

        <div className="bg-slate-900/90 border border-red-500/30 rounded-2xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-red-400">
            Rejected Reviews
          </p>
          <p className="text-2xl font-extrabold text-red-300 mt-1 font-mono">
            {dashboardStats.rejected}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Hidden from site</p>
        </div>
      </div>

      {/* Leaderboards: Highest Rated & Most Reviewed Products */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
            <Award className="w-4 h-4 text-amber-400" />
            Products with Highest Ratings
          </h3>
          {dashboardStats.highestRatedProducts.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              No approved product ratings recorded yet.
            </p>
          ) : (
            <div className="space-y-2">
              {dashboardStats.highestRatedProducts.map((item, idx) => (
                <div
                  key={item.productId}
                  className="flex items-center justify-between text-xs bg-slate-950/60 px-3 py-2 rounded-xl border border-slate-800/80"
                >
                  <span className="font-semibold text-slate-200 truncate pr-2">
                    #{idx + 1} {item.productName}
                  </span>
                  <span className="flex items-center gap-1.5 font-mono text-amber-400 flex-shrink-0">
                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                    {item.averageRating.toFixed(2)} ({item.approvedCount})
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            Products Receiving the Most Reviews
          </h3>
          {dashboardStats.mostReviewedProducts.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">No reviews received yet.</p>
          ) : (
            <div className="space-y-2">
              {dashboardStats.mostReviewedProducts.map((item, idx) => (
                <div
                  key={item.productId}
                  className="flex items-center justify-between text-xs bg-slate-950/60 px-3 py-2 rounded-xl border border-slate-800/80"
                >
                  <span className="font-semibold text-slate-200 truncate pr-2">
                    #{idx + 1} {item.productName}
                  </span>
                  <span className="font-mono text-emerald-400 flex-shrink-0">
                    {item.totalCount} total ({item.approvedCount} approved)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {subTab === 'reviews' ? (
        <>
          {/* Filters & Search Bar */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              {/* Search */}
              <div className="lg:col-span-2 relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Customer Name, Order ID, Review..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Product Filter */}
              <select
                value={productFilter}
                onChange={(e) => setProductFilter(e.target.value)}
                className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="all">All Products</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name_en}
                  </option>
                ))}
              </select>

              {/* Rating Filter */}
              <select
                value={ratingFilter}
                onChange={(e) => setRatingFilter(e.target.value)}
                className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="all">All Ratings</option>
                {[5, 4, 3, 2, 1].map((s) => (
                  <option key={s} value={String(s)}>
                    {s} Stars – {getStarRatingLabel(s)}
                  </option>
                ))}
              </select>

              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="spam">Flagged Spam</option>
              </select>

              {/* Export CSV */}
              <button
                type="button"
                onClick={() => {
                  exportReviewsToCsv(filteredReviews);
                  toast.success(`Exported ${filteredReviews.length} review(s) to CSV`);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 text-xs font-bold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>

            {/* Date Range Row */}
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-400">From:</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-400">To:</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200"
                />
              </div>
              {(searchQuery ||
                productFilter !== 'all' ||
                ratingFilter !== 'all' ||
                statusFilter !== 'all' ||
                dateFrom ||
                dateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setProductFilter('all');
                    setRatingFilter('all');
                    setStatusFilter('all');
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="text-emerald-400 hover:underline font-semibold cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
              <span className="ml-auto text-slate-400">
                Showing <strong className="text-white">{filteredReviews.length}</strong> of{' '}
                {reviews.length} reviews
              </span>
            </div>
          </div>

          {/* Review Management Data Grid */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/90 border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Review ID</th>
                    <th className="px-4 py-3">Product Name</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Order ID</th>
                    <th className="px-4 py-3">Star Rating</th>
                    <th className="px-4 py-3">Review</th>
                    <th className="px-4 py-3">Verified</th>
                    <th className="px-4 py-3">Review Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredReviews.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-6 py-12 text-center text-slate-500">
                        No reviews found matching your filters. Customer reviews will appear here as soon as customers submit feedback.
                      </td>
                    </tr>
                  ) : (
                    filteredReviews.map((rev) => (
                      <tr key={rev.id} className="hover:bg-slate-800/40 transition-colors">
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {rev.id.slice(0, 14)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-white max-w-[160px] truncate">
                          {rev.productName}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-200">{rev.customerName}</p>
                          {rev.customerEmail && (
                            <p className="text-[10px] text-slate-500 truncate max-w-[150px]">
                              {rev.customerEmail}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-emerald-400 whitespace-nowrap">
                          {rev.orderNumber || '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-0.5">
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star
                                key={s}
                                className={`w-3.5 h-3.5 ${
                                  s <= rev.rating
                                    ? 'text-amber-400 fill-amber-400'
                                    : 'text-slate-700'
                                }`}
                              />
                            ))}
                            <span className="ml-1 font-bold text-slate-200">{rev.rating}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 max-w-[240px]">
                          <p className="font-semibold text-slate-100 truncate">
                            {rev.reviewTitle}
                          </p>
                          <p className="text-slate-400 truncate text-[11px]">
                            {rev.reviewDescription}
                          </p>
                          {rev.reviewImages.length > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] text-cyan-400 mt-0.5">
                              <ImageIcon className="w-3 h-3" /> {rev.reviewImages.length} photo(s)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {rev.isVerifiedPurchase ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                              <ShieldCheck className="w-3.5 h-3.5" /> Yes
                            </span>
                          ) : (
                            <span className="text-slate-500">No</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                          {new Date(rev.createdAt).toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {statusBadge(rev.reviewStatus, rev.isFlaggedSpam)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setViewingReview(rev)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                              title="View full review & product history"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(rev)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-300 cursor-pointer"
                              title="Edit review"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            {rev.reviewStatus !== 'approved' && (
                              <button
                                type="button"
                                onClick={() => handleModerate(rev, 'approved')}
                                className="p-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer"
                                title="Approve & Publish"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {rev.reviewStatus !== 'rejected' && (
                              <button
                                type="button"
                                onClick={() => handleModerate(rev, 'rejected')}
                                className="p-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 cursor-pointer"
                                title="Reject & Hide"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                toggleSpamFlag(rev.id, adminActor);
                                toast.success(
                                  rev.isFlaggedSpam ? 'Spam flag removed' : 'Flagged as spam & rejected'
                                );
                              }}
                              className={`p-1.5 rounded-lg cursor-pointer ${
                                rev.isFlaggedSpam
                                  ? 'bg-rose-500/30 text-rose-200'
                                  : 'bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300'
                              }`}
                              title="Flag / Unflag Spam"
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(rev)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-red-500/20 text-slate-400 hover:text-red-400 cursor-pointer"
                              title="Delete Review"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Automated Feedback Requests Sub-tab */
        <div className="space-y-6">
          {/* Workflow Configuration & Manual Trigger */}
          <div className="grid lg:grid-cols-2 gap-4">
            <form
              onSubmit={handleSaveWorkflowConfig}
              className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4"
            >
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-emerald-400" />
                Automated Post-Order Feedback Settings
              </h3>

              <label className="flex items-center justify-between gap-3 bg-slate-950/60 p-3 rounded-xl border border-slate-800 cursor-pointer">
                <div>
                  <p className="text-xs font-bold text-white">
                    Auto-Send Feedback Links on Order Delivery
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Automatically email/SMS/WhatsApp unique product feedback links when orders are marked Delivered.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={autoSendInput}
                  onChange={(e) => setAutoSendInput(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500"
                />
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Feedback Submission Window (Days before token expiry)
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={windowDaysInput}
                  onChange={(e) => setWindowDaysInput(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
              >
                Save Workflow Configuration
              </button>
            </form>

            {/* Manual Trigger for Delivered Orders */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Send className="w-4 h-4 text-cyan-400" />
                Send Feedback Request for a Delivered Order
              </h3>
              <p className="text-xs text-slate-400">
                Select a delivered order to generate &amp; dispatch unique product feedback links. Duplicate links for the same product &amp; order are automatically skipped.
              </p>

              <div className="flex gap-2">
                <select
                  value={selectedOrderToTrigger}
                  onChange={(e) => setSelectedOrderToTrigger(e.target.value)}
                  className="flex-1 px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200"
                >
                  <option value="">Select delivered order ({deliveredEligibleOrders.length} eligible)</option>
                  {deliveredEligibleOrders.map((o) => (
                    <option key={o.id} value={o.order_number}>
                      {o.order_number} — {o.customer_name} ({o.items?.length || 0} item(s))
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedOrderToTrigger || isTriggering}
                  onClick={handleManualTriggerFeedback}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send Links
                </button>
              </div>
            </div>
          </div>

          {/* Feedback Requests Log Grid */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/90 border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Order ID</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Channels</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Sent Date</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3 text-right">Feedback Link</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {feedbackRequests.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-10 text-center text-slate-500">
                        No automated feedback requests generated yet. Requests are created automatically when orders are marked Delivered.
                      </td>
                    </tr>
                  ) : (
                    feedbackRequests.map((req) => {
                      const isExpired = new Date(req.expiryDate).getTime() < Date.now();
                      const feedbackUrl = buildFeedbackUrl(req.uniqueToken);
                      return (
                        <tr key={req.id} className="hover:bg-slate-800/40">
                          <td className="px-4 py-3 font-mono text-emerald-400">
                            {req.orderNumber}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-white">{req.customerName}</p>
                            <p className="text-[10px] text-slate-500">
                              {req.customerEmail || req.customerMobile || '—'}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-slate-200 font-medium">
                            {req.productName}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex gap-1">
                              {(req.channelsSent.length > 0 ? req.channelsSent : ['email']).map(
                                (ch) => (
                                  <span
                                    key={ch}
                                    className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] uppercase font-semibold"
                                  >
                                    {ch}
                                  </span>
                                )
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                req.requestStatus === 'submitted'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : isExpired
                                  ? 'bg-red-500/20 text-red-300'
                                  : 'bg-blue-500/20 text-blue-300'
                              }`}
                            >
                              {req.requestStatus === 'submitted'
                                ? 'Submitted'
                                : isExpired
                                ? 'Expired'
                                : 'Sent'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                            {new Date(req.sentAt).toLocaleDateString('en-IN')}
                          </td>
                          <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                            {new Date(req.expiryDate).toLocaleDateString('en-IN')}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(feedbackUrl);
                                toast.success('Copied secure feedback link!');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 text-[11px] font-semibold cursor-pointer"
                            >
                              <Copy className="w-3 h-3" /> Copy Link
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* View Complete Review + Product Review History Modal */}
      {viewingReview && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <p className="text-[11px] font-mono text-slate-400">{viewingReview.id}</p>
                <h3 className="text-lg font-bold text-white mt-0.5">
                  {viewingReview.reviewTitle}
                </h3>
                <p className="text-xs text-emerald-400 font-semibold mt-0.5">
                  {viewingReview.productName}{' '}
                  {viewingReview.orderNumber ? `• Order #${viewingReview.orderNumber}` : ''}
                </p>
              </div>
              <button
                onClick={() => setViewingReview(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs bg-slate-950/60 p-4 rounded-xl border border-slate-800">
              <div>
                <span className="text-slate-400">Customer:</span>{' '}
                <strong className="text-white">{viewingReview.customerName}</strong>
              </div>
              <div>
                <span className="text-slate-400">Email / Mobile:</span>{' '}
                <strong className="text-slate-200">
                  {viewingReview.customerEmail || viewingReview.customerMobile || 'Not provided'}
                </strong>
              </div>
              <div>
                <span className="text-slate-400">Rating:</span>{' '}
                <strong className="text-amber-400">
                  {viewingReview.rating} / 5 ({getStarRatingLabel(viewingReview.rating)})
                </strong>
              </div>
              <div>
                <span className="text-slate-400">Verified Purchase:</span>{' '}
                <strong className={viewingReview.isVerifiedPurchase ? 'text-emerald-400' : 'text-slate-400'}>
                  {viewingReview.isVerifiedPurchase ? 'Yes (Order Verified)' : 'No'}
                </strong>
              </div>
              <div>
                <span className="text-slate-400">Status:</span>{' '}
                {statusBadge(viewingReview.reviewStatus, viewingReview.isFlaggedSpam)}
              </div>
              <div>
                <span className="text-slate-400">Submitted:</span>{' '}
                <span className="text-slate-200">
                  {new Date(viewingReview.createdAt).toLocaleString('en-IN')}
                </span>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-400 mb-1.5">Customer Feedback</p>
              <p className="text-sm text-slate-200 leading-relaxed bg-slate-950/50 p-4 rounded-xl border border-slate-800 whitespace-pre-line">
                {viewingReview.reviewDescription}
              </p>
            </div>

            {viewingReview.reviewImages.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-slate-400 mb-2">Attached Images</p>
                <div className="flex flex-wrap gap-2">
                  {viewingReview.reviewImages.map((img, i) => (
                    <img
                      key={i}
                      src={img}
                      alt={`Review attachment ${i + 1}`}
                      className="w-24 h-24 rounded-xl object-cover border border-slate-700"
                    />
                  ))}
                </div>
              </div>
            )}

            {viewingReview.moderationNote && (
              <div className="text-xs bg-amber-500/10 border border-amber-500/30 text-amber-200 p-3 rounded-xl">
                <strong>Moderation Note:</strong> {viewingReview.moderationNote}
                {viewingReview.moderatedBy && ` (by ${viewingReview.moderatedBy})`}
              </div>
            )}

            {/* Product Review History */}
            <div className="border-t border-slate-800 pt-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                Review History for {viewingReview.productName} ({viewedProductHistory.length})
              </h4>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {viewedProductHistory.map((hist) => (
                  <div
                    key={hist.id}
                    className="flex items-center justify-between text-xs bg-slate-950/50 px-3 py-1.5 rounded-lg border border-slate-800"
                  >
                    <span className="text-slate-300 truncate max-w-[60%]">
                      {hist.customerName} — {hist.reviewTitle}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="text-amber-400 font-bold">{hist.rating}★</span>
                      <span className="text-[10px] uppercase text-slate-400">
                        {hist.reviewStatus}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick Moderation Actions */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              {viewingReview.reviewStatus !== 'approved' && (
                <button
                  type="button"
                  onClick={() => handleModerate(viewingReview, 'approved')}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  Approve &amp; Publish
                </button>
              )}
              {viewingReview.reviewStatus !== 'rejected' && (
                <button
                  type="button"
                  onClick={() => handleModerate(viewingReview, 'rejected')}
                  className="px-4 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 text-white text-xs font-bold cursor-pointer"
                >
                  Reject Review
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewingReview(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Review Modal */}
      {editingReview && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white">Edit Review &amp; Status</h3>
              <button
                type="button"
                onClick={() => setEditingReview(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Star Rating</label>
                <select
                  value={editRating}
                  onChange={(e) => setEditRating(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                >
                  {[5, 4, 3, 2, 1].map((s) => (
                    <option key={s} value={s}>
                      {s} Stars – {getStarRatingLabel(s)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Moderation Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as ReviewStatus)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                >
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Review Title</label>
              <input
                type="text"
                required
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Review Feedback</label>
              <textarea
                rows={4}
                required
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Moderation Note (Internal)</label>
              <input
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="Optional note for audit trail"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingReview(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
