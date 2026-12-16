// ============================================================
// Interactive & Display Star Rating Component
// Visual star ratings with 1–5 descriptive labels:
// 5 Stars – Excellent, 4 – Very Good, 3 – Average,
// 2 – Below Average, 1 – Poor
// ============================================================
import { useState } from 'react';
import { Star } from 'lucide-react';
import { STAR_RATING_LABELS } from '@/services/reviewService';

interface StarRatingDisplayProps {
  rating: number;
  reviewCount?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showNumeric?: boolean;
  showLabel?: boolean;
  showCount?: boolean;
  emptyText?: string;
}

const SIZE_MAP = {
  xs: 'w-3 h-3',
  sm: 'w-3.5 h-3.5',
  md: 'w-4 h-4',
  lg: 'w-5 h-5',
};

export function StarRatingDisplay({
  rating,
  reviewCount = 0,
  size = 'sm',
  showNumeric = true,
  showLabel = false,
  showCount = true,
  emptyText,
}: StarRatingDisplayProps) {
  const safeRating = Math.max(0, Math.min(5, Number(rating || 0)));
  const starClass = SIZE_MAP[size];

  if (reviewCount === 0 && safeRating === 0) {
    return (
      <div className="flex items-center gap-1.5 text-gray-400">
        <div className="flex items-center gap-0.5" aria-label="No ratings yet">
          {[1, 2, 3, 4, 5].map((n) => (
            <Star key={n} className={`${starClass} text-gray-200 fill-gray-200`} />
          ))}
        </div>
        {emptyText && <span className="text-xs text-gray-400">{emptyText}</span>}
      </div>
    );
  }

  const rounded = Math.max(1, Math.min(5, Math.round(safeRating))) as 1 | 2 | 3 | 4 | 5;
  const meta = STAR_RATING_LABELS[rounded];

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <div
        className="flex items-center gap-0.5"
        aria-label={`${safeRating.toFixed(1)} out of 5 stars`}
      >
        {[1, 2, 3, 4, 5].map((starIdx) => {
          const filled = safeRating >= starIdx - 0.25;
          const half = !filled && safeRating >= starIdx - 0.75;
          return (
            <span key={starIdx} className="relative inline-flex">
              <Star
                className={`${starClass} ${
                  filled
                    ? 'text-amber-400 fill-amber-400'
                    : 'text-gray-200 fill-gray-200'
                }`}
              />
              {half && (
                <span className="absolute inset-0 overflow-hidden w-1/2">
                  <Star className={`${starClass} text-amber-400 fill-amber-400`} />
                </span>
              )}
            </span>
          );
        })}
      </div>

      {showNumeric && (
        <span className="text-xs sm:text-sm font-bold text-gray-800">
          {safeRating.toFixed(safeRating % 1 === 0 ? 1 : 2).replace(/0$/, '')}
        </span>
      )}

      {showCount && (
        <span className="text-xs text-gray-500">
          ({reviewCount} {reviewCount === 1 ? 'Review' : 'Reviews'})
        </span>
      )}

      {showLabel && meta && (
        <span
          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${meta.bg} ${meta.color}`}
        >
          {meta.label}
        </span>
      )}
    </div>
  );
}

interface StarRatingInputProps {
  value: number;
  onChange: (rating: number) => void;
  size?: 'md' | 'lg';
  disabled?: boolean;
}

export function StarRatingInput({
  value,
  onChange,
  size = 'lg',
  disabled = false,
}: StarRatingInputProps) {
  const [hovered, setHovered] = useState<number>(0);
  const activeValue = hovered || value;
  const activeKey = Math.max(1, Math.min(5, activeValue || 5)) as 1 | 2 | 3 | 4 | 5;
  const meta = activeValue > 0 ? STAR_RATING_LABELS[activeKey] : null;
  const starSize = size === 'lg' ? 'w-9 h-9' : 'w-7 h-7';

  return (
    <div className="space-y-2">
      <div
        className="flex items-center gap-1.5"
        role="radiogroup"
        aria-label="Select star rating from 1 to 5"
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const isFilled = star <= activeValue;
          const label = STAR_RATING_LABELS[star as 1 | 2 | 3 | 4 | 5].label;
          return (
            <button
              key={star}
              type="button"
              disabled={disabled}
              onClick={() => onChange(star)}
              onMouseEnter={() => !disabled && setHovered(star)}
              onMouseLeave={() => setHovered(0)}
              aria-label={`${star} Star${star > 1 ? 's' : ''} - ${label}`}
              aria-checked={value === star}
              role="radio"
              className={`p-1 rounded-lg transition-transform focus:outline-none focus:ring-2 focus:ring-brand-green/40 ${
                disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:scale-110'
              }`}
            >
              <Star
                className={`${starSize} transition-colors ${
                  isFilled
                    ? 'text-amber-400 fill-amber-400 drop-shadow-sm'
                    : 'text-gray-300 hover:text-amber-300'
                }`}
              />
            </button>
          );
        })}

        {meta && (
          <span
            className={`ml-2 text-xs sm:text-sm font-bold px-3 py-1 rounded-full border ${meta.bg} ${meta.color}`}
          >
            {activeValue} {activeValue === 1 ? 'Star' : 'Stars'} – {meta.label}
          </span>
        )}
      </div>

      {/* Quick legend */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-400">
        <span>5★ Excellent</span>
        <span>4★ Very Good</span>
        <span>3★ Average</span>
        <span>2★ Below Average</span>
        <span>1★ Poor</span>
      </div>
    </div>
  );
}
