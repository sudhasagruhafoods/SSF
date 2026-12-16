// ============================================================
// Dynamic Product Popularity Badges Component
// Displays Highly Ordered, Best Seller, Top Rated, New Arrival
// computed from real order transactions & approved reviews
// ============================================================
import { Flame, Award, Sparkles, Star } from 'lucide-react';
import {
  BADGE_METADATA,
  type PopularityBadgeType,
} from '@/services/popularityService';

interface ProductBadgesProps {
  badges: PopularityBadgeType[];
  maxVisible?: number;
  size?: 'sm' | 'md';
  variant?: 'overlay' | 'inline';
}

const ICON_MAP: Record<PopularityBadgeType, typeof Flame> = {
  highly_ordered: Flame,
  best_seller: Award,
  top_rated: Star,
  new_arrival: Sparkles,
};

export default function ProductBadges({
  badges,
  maxVisible = 2,
  size = 'sm',
  variant = 'inline',
}: ProductBadgesProps) {
  if (!badges || badges.length === 0) return null;

  const visible = badges.slice(0, maxVisible);
  const sizeClass =
    size === 'sm'
      ? 'text-[11px] px-2.5 py-0.5 gap-1'
      : 'text-xs px-3 py-1 gap-1.5';

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${
        variant === 'overlay' ? 'pointer-events-none' : ''
      }`}
    >
      {visible.map((badgeKey) => {
        const meta = BADGE_METADATA[badgeKey];
        const Icon = ICON_MAP[badgeKey];
        if (!meta) return null;

        return (
          <span
            key={badgeKey}
            className={`inline-flex items-center font-bold rounded-full tracking-wide ${sizeClass} ${meta.customerClass}`}
            title={meta.description}
          >
            <Icon className={size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
            <span>{meta.label}</span>
          </span>
        );
      })}
    </div>
  );
}
