// ============================================================
// Admin Console Module: Product Management → Product Popularity
// - Displays live order-driven popularity metrics per product:
//   Units Ordered, Unique Orders, Unique Customers, Avg Rating,
//   Total Approved Reviews, Active Badges & Classification Source
// - Configurable Highly Ordered thresholds & lookback window
// - Enable / Disable Automatic Classification
// - Manual Badge Override with Mandatory Reason & Audit Trail
// ============================================================
import { useState, useMemo } from 'react';
import {
  Flame,
  Sliders,
  Star,
  Award,
  Edit2,
  RotateCcw,
  History,
  Save,
  X,
  Search,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useProductStore } from '@/hooks/useProductStore';
import { useReviewStore } from '@/hooks/useReviewStore';
import { useAdminAuthStore } from '@/hooks/useAdminAuthStore';
import { useAllProductsPopularity } from '@/hooks/useProductPopularity';
import {
  BADGE_METADATA,
  type ManualBadgeOverrideValue,
  type ProductPopularityMetrics,
} from '@/services/popularityService';
import type { DbOrder } from '@/services/supabase';

const ELIGIBLE_STATUS_OPTIONS: Array<{ value: DbOrder['order_status']; label: string }> = [
  { value: 'delivered', label: 'Delivered (Completed)' },
  { value: 'shipped', label: 'Dispatched / Shipped' },
  { value: 'packed', label: 'Packed' },
  { value: 'preparing', label: 'Preparing' },
  { value: 'confirmed', label: 'Confirmed' },
];

export default function AdminPopularityTab() {
  const { products } = useProductStore();
  const {
    popularityConfig,
    updatePopularityConfig,
    setManualBadgeOverride,
    clearManualBadgeOverride,
  } = useReviewStore();
  const { currentUser } = useAdminAuthStore();
  const popularityMap = useAllProductsPopularity();

  // Local config editor state
  const [autoEnabled, setAutoEnabled] = useState(popularityConfig.autoClassificationEnabled);
  const [lookbackDays, setLookbackDays] = useState(String(popularityConfig.lookbackDays));
  const [minUnits, setMinUnits] = useState(String(popularityConfig.highlyOrderedMinUnits));
  const [minOrders, setMinOrders] = useState(String(popularityConfig.highlyOrderedMinUniqueOrders));
  const [minCustomers, setMinCustomers] = useState(
    String(popularityConfig.highlyOrderedMinUniqueCustomers)
  );
  const [topRatedMinRating, setTopRatedMinRating] = useState(
    String(popularityConfig.topRatedMinRating)
  );
  const [topRatedMinReviews, setTopRatedMinReviews] = useState(
    String(popularityConfig.topRatedMinReviews)
  );
  const [newArrivalDays, setNewArrivalDays] = useState(String(popularityConfig.newArrivalDays));
  const [eligibleStatuses, setEligibleStatuses] = useState<Array<DbOrder['order_status']>>(
    popularityConfig.eligibleOrderStatuses || ['delivered']
  );

  // Table search & filter
  const [searchQuery, setSearchQuery] = useState('');
  const [badgeFilter, setBadgeFilter] = useState<string>('all');

  // Override Modal State
  const [overrideTarget, setOverrideTarget] = useState<ProductPopularityMetrics | null>(null);
  const [overrideBadge, setOverrideBadge] = useState<ManualBadgeOverrideValue>('highly_ordered');
  const [overrideReason, setOverrideReason] = useState('');
  const [auditModalTarget, setAuditModalTarget] = useState<ProductPopularityMetrics | null>(null);

  const adminActor = useMemo(
    () => ({
      email: currentUser?.email || 'admin@sudhaswagruha.com',
      role: currentUser?.role || 'ROOT_ADMIN',
      name: currentUser?.full_name || 'Administrator',
    }),
    [currentUser]
  );

  const metricsList = useMemo(() => {
    const list = products
      .map((p) => popularityMap[p.id])
      .filter((m): m is ProductPopularityMetrics => Boolean(m));

    return list
      .filter((m) => {
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          if (
            !m.productName.toLowerCase().includes(q) &&
            !m.category.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        if (badgeFilter === 'highly_ordered') return m.activeBadges.includes('highly_ordered');
        if (badgeFilter === 'best_seller') return m.activeBadges.includes('best_seller');
        if (badgeFilter === 'top_rated') return m.activeBadges.includes('top_rated');
        if (badgeFilter === 'new_arrival') return m.activeBadges.includes('new_arrival');
        if (badgeFilter === 'overridden') return m.classificationSource === 'manual_override';
        return true;
      })
      .sort(
        (a, b) =>
          b.totalUnitsOrdered - a.totalUnitsOrdered ||
          b.uniqueOrdersCount - a.uniqueOrdersCount ||
          b.averageRating - a.averageRating
      );
  }, [products, popularityMap, searchQuery, badgeFilter]);

  const summaryKpis = useMemo(() => {
    const all = Object.values(popularityMap);
    return {
      highlyOrderedCount: all.filter((m) => m.activeBadges.includes('highly_ordered')).length,
      bestSellerCount: all.filter((m) => m.activeBadges.includes('best_seller')).length,
      topRatedCount: all.filter((m) => m.activeBadges.includes('top_rated')).length,
      overriddenCount: all.filter((m) => m.classificationSource === 'manual_override').length,
      topSelling: [...all]
        .filter((m) => m.totalUnitsOrdered > 0)
        .sort((a, b) => b.totalUnitsOrdered - a.totalUnitsOrdered)
        .slice(0, 5),
    };
  }, [popularityMap]);

  const toggleStatusOption = (status: DbOrder['order_status']) => {
    setEligibleStatuses((prev) => {
      if (prev.includes(status)) {
        if (prev.length === 1) {
          toast.error('At least one eligible order status must remain selected.');
          return prev;
        }
        return prev.filter((s) => s !== status);
      }
      return [...prev, status];
    });
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    await updatePopularityConfig(
      {
        autoClassificationEnabled: autoEnabled,
        lookbackDays: Math.max(1, Number(lookbackDays) || 30),
        highlyOrderedMinUnits: Math.max(1, Number(minUnits) || 10),
        highlyOrderedMinUniqueOrders: Math.max(1, Number(minOrders) || 5),
        highlyOrderedMinUniqueCustomers: Math.max(1, Number(minCustomers) || 3),
        topRatedMinRating: Math.min(5, Math.max(1, Number(topRatedMinRating) || 4.5)),
        topRatedMinReviews: Math.max(1, Number(topRatedMinReviews) || 3),
        newArrivalDays: Math.max(1, Number(newArrivalDays) || 30),
        eligibleOrderStatuses: eligibleStatuses,
      },
      adminActor
    );
    toast.success('Popularity thresholds updated — all product badges recalculated live!');
  };

  const handleOpenOverride = (metric: ProductPopularityMetrics) => {
    setOverrideTarget(metric);
    setOverrideBadge(metric.manualOverride?.manualBadge || 'highly_ordered');
    setOverrideReason(metric.manualOverride?.reason || '');
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTarget) return;
    const res = await setManualBadgeOverride(
      overrideTarget.productId,
      overrideBadge,
      overrideReason,
      adminActor
    );
    if (res.success) {
      toast.success(`Manual badge override saved for ${overrideTarget.productName}`);
      setOverrideTarget(null);
      setOverrideReason('');
    } else {
      toast.error(res.error || 'Unable to save manual override');
    }
  };

  const handleClearOverride = async (metric: ProductPopularityMetrics) => {
    await clearManualBadgeOverride(
      metric.productId,
      'Restored automatic order-based classification',
      adminActor
    );
    toast.success(`Automatic classification restored for ${metric.productName}`);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Flame className="w-5 h-5 text-orange-400" />
            Product Popularity &amp; Automated Badge Tagging
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Dynamically tags products as Highly Ordered, Best Seller, Top Rated, or New Arrival based on real order statistics (cancelled &amp; failed orders excluded).
          </p>
        </div>

        <span
          className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
            popularityConfig.autoClassificationEnabled
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
              : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          }`}
        >
          Auto Classification: {popularityConfig.autoClassificationEnabled ? 'ENABLED' : 'PAUSED'}
        </span>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/90 border border-orange-500/30 rounded-2xl p-4">
          <p className="text-[11px] uppercase font-semibold text-orange-400">Highly Ordered</p>
          <p className="text-2xl font-extrabold text-white mt-1 font-mono">
            {summaryKpis.highlyOrderedCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Last {popularityConfig.lookbackDays} days
          </p>
        </div>
        <div className="bg-slate-900/90 border border-amber-500/30 rounded-2xl p-4">
          <p className="text-[11px] uppercase font-semibold text-amber-400">Best Sellers</p>
          <p className="text-2xl font-extrabold text-white mt-1 font-mono">
            {summaryKpis.bestSellerCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Top per category</p>
        </div>
        <div className="bg-slate-900/90 border border-emerald-500/30 rounded-2xl p-4">
          <p className="text-[11px] uppercase font-semibold text-emerald-400">Top Rated</p>
          <p className="text-2xl font-extrabold text-white mt-1 font-mono">
            {summaryKpis.topRatedCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            ≥ {popularityConfig.topRatedMinRating}★ ({popularityConfig.topRatedMinReviews}+ reviews)
          </p>
        </div>
        <div className="bg-slate-900/90 border border-purple-500/30 rounded-2xl p-4">
          <p className="text-[11px] uppercase font-semibold text-purple-400">Manual Overrides</p>
          <p className="text-2xl font-extrabold text-white mt-1 font-mono">
            {summaryKpis.overriddenCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">With audit trail</p>
        </div>
      </div>

      {/* Configuration Form + Top Selling Products */}
      <div className="grid lg:grid-cols-12 gap-5">
        <form
          onSubmit={handleSaveConfig}
          className="lg:col-span-8 bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-400" />
              Automated Popularity Thresholds &amp; Rules
            </h3>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={autoEnabled}
                onChange={(e) => setAutoEnabled(e.target.checked)}
                className="w-4 h-4 accent-emerald-500"
              />
              Enable Auto Classification
            </label>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Calculation Period (Days)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={lookbackDays}
                onChange={(e) => setLookbackDays(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Highly Ordered: Min Units Ordered
              </label>
              <input
                type="number"
                min={1}
                value={minUnits}
                onChange={(e) => setMinUnits(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Highly Ordered: Min Unique Orders
              </label>
              <input
                type="number"
                min={1}
                value={minOrders}
                onChange={(e) => setMinOrders(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Highly Ordered: Min Unique Customers
              </label>
              <input
                type="number"
                min={1}
                value={minCustomers}
                onChange={(e) => setMinCustomers(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Top Rated: Min Rating (1–5)
              </label>
              <input
                type="number"
                min={1}
                max={5}
                step={0.1}
                value={topRatedMinRating}
                onChange={(e) => setTopRatedMinRating(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Top Rated: Min Approved Reviews
              </label>
              <input
                type="number"
                min={1}
                value={topRatedMinReviews}
                onChange={(e) => setTopRatedMinReviews(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                New Arrival Window (Days)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={newArrivalDays}
                onChange={(e) => setNewArrivalDays(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1.5">
                Eligible Order Statuses (Cancelled &amp; Failed Always Excluded)
              </label>
              <div className="flex flex-wrap gap-2">
                {ELIGIBLE_STATUS_OPTIONS.map((opt) => {
                  const checked = eligibleStatuses.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleStatusOption(opt.value)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                        checked
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-950 text-slate-400 border-slate-700 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-800">
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
              Badges automatically update or clear whenever order volumes fall below thresholds.
            </p>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save Thresholds
            </button>
          </div>
        </form>

        {/* Top-Selling Products Panel */}
        <div className="lg:col-span-4 bg-slate-900/90 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
            <TrendingUp className="w-4 h-4 text-orange-400" />
            Top-Selling Products ({popularityConfig.lookbackDays}d)
          </h3>
          {summaryKpis.topSelling.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No eligible completed orders in the last {popularityConfig.lookbackDays} days.
            </p>
          ) : (
            <div className="space-y-2.5">
              {summaryKpis.topSelling.map((item, idx) => (
                <div
                  key={item.productId}
                  className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">
                      #{idx + 1} {item.productName}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      {item.uniqueOrdersCount} orders • {item.uniqueCustomersCount} customers
                    </p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-extrabold font-mono text-orange-400">
                      {item.totalUnitsOrdered} units
                    </p>
                    <p className="text-[10px] text-emerald-400 font-mono">
                      ₹{item.totalRevenue.toLocaleString('en-IN')}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Product Popularity Table */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products or categories..."
              className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500"
            />
          </div>
          <select
            value={badgeFilter}
            onChange={(e) => setBadgeFilter(e.target.value)}
            className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-200"
          >
            <option value="all">All Classifications</option>
            <option value="highly_ordered">Highly Ordered</option>
            <option value="best_seller">Best Seller</option>
            <option value="top_rated">Top Rated</option>
            <option value="new_arrival">New Arrival</option>
            <option value="overridden">Manual Overrides Only</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/90 border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3">Product Name</th>
                <th className="px-4 py-3 text-right">Units Ordered</th>
                <th className="px-4 py-3 text-right">Unique Orders</th>
                <th className="px-4 py-3 text-right">Customers</th>
                <th className="px-4 py-3 text-right">Avg Rating</th>
                <th className="px-4 py-3 text-right">Reviews</th>
                <th className="px-4 py-3">Current Badge(s)</th>
                <th className="px-4 py-3">Classification</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {metricsList.map((m) => (
                <tr key={m.productId} className="hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <p className="font-bold text-white">{m.productName}</p>
                    <p className="text-[10px] text-slate-400 capitalize">{m.category}</p>
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-white">
                    {m.totalUnitsOrdered}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-300">
                    {m.uniqueOrdersCount}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-300">
                    {m.uniqueCustomersCount}
                  </td>
                  <td className="px-4 py-3 text-right font-mono">
                    {m.totalApprovedReviews > 0 ? (
                      <span className="inline-flex items-center gap-1 text-amber-400 font-bold">
                        <Star className="w-3 h-3 fill-amber-400" />
                        {m.averageRating.toFixed(2)}
                      </span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-300">
                    {m.totalApprovedReviews}
                  </td>
                  <td className="px-4 py-3">
                    {m.activeBadges.length === 0 ? (
                      <span className="text-slate-500">None</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {m.activeBadges.map((b) => (
                          <span
                            key={b}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${BADGE_METADATA[b].adminClass}`}
                          >
                            {BADGE_METADATA[b].label}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {m.classificationSource === 'manual_override' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/40">
                        Manual Override
                      </span>
                    ) : m.classificationSource === 'disabled' ? (
                      <span className="text-slate-500 text-[11px]">Auto Disabled</span>
                    ) : (
                      <span className="text-emerald-400 text-[11px] font-semibold">Automatic</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenOverride(m)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-purple-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        title="Manual Badge Override"
                      >
                        <Edit2 className="w-3 h-3" /> Override
                      </button>
                      {m.manualOverride && (
                        <>
                          <button
                            type="button"
                            onClick={() => setAuditModalTarget(m)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                            title="View Override Audit Trail"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleClearOverride(m)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-emerald-500/20 text-emerald-300 cursor-pointer"
                            title="Restore Automatic Classification"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manual Override Modal */}
      {overrideTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveOverride}
            className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Award className="w-4 h-4 text-purple-400" />
                  Manual Badge Override
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">{overrideTarget.productName}</p>
              </div>
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Assigned Product Badge
              </label>
              <select
                value={overrideBadge}
                onChange={(e) => setOverrideBadge(e.target.value as ManualBadgeOverrideValue)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              >
                <option value="highly_ordered">Highly Ordered</option>
                <option value="best_seller">Best Seller</option>
                <option value="top_rated">Top Rated</option>
                <option value="new_arrival">New Arrival</option>
                <option value="none">Suppress All Badges (None)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Audit Reason (Mandatory) *
              </label>
              <textarea
                rows={3}
                required
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Explain why automatic popularity tagging is being overridden..."
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer"
              >
                Apply Override
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Override Audit Trail Modal */}
      {auditModalTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-cyan-400" />
                  Badge Override Audit Trail
                </h3>
                <p className="text-xs text-slate-400">{auditModalTarget.productName}</p>
              </div>
              <button
                type="button"
                onClick={() => setAuditModalTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {(auditModalTarget.manualOverride?.auditTrail || []).map((entry, idx) => (
                <div
                  key={idx}
                  className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-purple-300">{entry.action}</span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(entry.timestamp).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <p className="text-slate-300">
                    Badge: <strong>{entry.previousBadge || 'Auto'}</strong> →{' '}
                    <strong className="text-emerald-300">{entry.newBadge || 'Auto'}</strong>
                  </p>
                  <p className="text-slate-400">Reason: {entry.reason}</p>
                  <p className="text-[10px] text-slate-500">Actor: {entry.actor}</p>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setAuditModalTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
