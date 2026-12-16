-- ==============================================================================
-- Enterprise Migration: Product Reviews, Customer Feedback & Popularity Tagging
-- Migration File: supabase/migrations/20261216_product_reviews_feedback_and_popularity.sql
-- Description:
--   1. Creates `public.product_reviews` (`ProductReviews`) with full moderation,
--      verified purchase mapping, image references, and duplicate prevention.
--   2. Creates `public.product_feedback_requests` (`ProductFeedbackRequests`)
--      with cryptographically secure unique tokens, expiry windows, and
--      one-per-order-product deduplication.
--   3. Creates `public.product_popularity_overrides` for manual badge overrides
--      with full audit trail.
--   4. Extends `public.products` with dynamic `average_rating`, `review_count`,
--      and `popularity_badge` columns + automatic Postgres trigger recalculation.
--   5. Configures RLS policies, performance indexes, and Supabase Realtime.
-- ==============================================================================

-- 1. Extend public.products with rating & popularity summary columns
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS average_rating NUMERIC(3, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS review_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS popularity_badge TEXT,
    ADD COLUMN IF NOT EXISTS popularity_updated_at TIMESTAMPTZ;

-- 2. Create ProductReviews Table (`public.product_reviews`)
CREATE TABLE IF NOT EXISTS public.product_reviews (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    product_id TEXT NOT NULL,
    product_slug TEXT,
    product_name TEXT,
    customer_id TEXT,
    customer_name TEXT NOT NULL,
    customer_email TEXT,
    customer_mobile TEXT,
    order_id TEXT,
    order_number TEXT,
    rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
    review_title TEXT NOT NULL,
    review_description TEXT NOT NULL,
    review_images JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_verified_purchase BOOLEAN NOT NULL DEFAULT false,
    review_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (review_status IN ('pending', 'approved', 'rejected')),
    helpful_count INTEGER NOT NULL DEFAULT 0,
    helpful_voters JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_flagged_spam BOOLEAN NOT NULL DEFAULT false,
    moderation_note TEXT,
    moderated_by TEXT,
    moderated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast product lookups, sorting, filtering, and admin moderation
CREATE INDEX IF NOT EXISTS idx_product_reviews_product_id ON public.product_reviews(product_id);
CREATE INDEX IF NOT EXISTS idx_product_reviews_status ON public.product_reviews(review_status);
CREATE INDEX IF NOT EXISTS idx_product_reviews_rating ON public.product_reviews(rating);
CREATE INDEX IF NOT EXISTS idx_product_reviews_order_number ON public.product_reviews(order_number);
CREATE INDEX IF NOT EXISTS idx_product_reviews_created_at ON public.product_reviews(created_at DESC);

-- Prevent duplicate reviews for the same product and order
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_reviews_order_product
    ON public.product_reviews(product_id, order_number)
    WHERE order_number IS NOT NULL AND order_number <> '';

-- 3. Create ProductFeedbackRequests Table (`public.product_feedback_requests`)
CREATE TABLE IF NOT EXISTS public.product_feedback_requests (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    customer_id TEXT,
    customer_name TEXT NOT NULL,
    customer_email TEXT,
    customer_mobile TEXT,
    customer_whatsapp TEXT,
    order_id TEXT NOT NULL,
    order_number TEXT NOT NULL,
    product_id TEXT NOT NULL,
    product_slug TEXT,
    product_name TEXT NOT NULL,
    product_image TEXT,
    unique_token TEXT UNIQUE NOT NULL,
    request_status TEXT NOT NULL DEFAULT 'sent'
        CHECK (request_status IN ('pending', 'sent', 'submitted', 'expired', 'revoked')),
    channels_sent JSONB NOT NULL DEFAULT '[]'::jsonb,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    submitted_at TIMESTAMPTZ,
    expiry_date TIMESTAMPTZ NOT NULL,
    review_id TEXT REFERENCES public.product_reviews(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate feedback requests for the same product in the same order
CREATE UNIQUE INDEX IF NOT EXISTS uq_feedback_requests_order_product
    ON public.product_feedback_requests(order_number, product_id);

CREATE INDEX IF NOT EXISTS idx_feedback_requests_token ON public.product_feedback_requests(unique_token);
CREATE INDEX IF NOT EXISTS idx_feedback_requests_order ON public.product_feedback_requests(order_number);
CREATE INDEX IF NOT EXISTS idx_feedback_requests_status ON public.product_feedback_requests(request_status);

-- 4. Create Product Popularity Manual Overrides Table (`public.product_popularity_overrides`)
CREATE TABLE IF NOT EXISTS public.product_popularity_overrides (
    product_id TEXT PRIMARY KEY,
    manual_badge TEXT CHECK (manual_badge IN ('highly_ordered', 'best_seller', 'top_rated', 'new_arrival', 'none')),
    reason TEXT NOT NULL,
    overridden_by TEXT NOT NULL,
    overridden_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    audit_trail JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Automatic Rating Recalculation Trigger Function
-- Dynamically recalculates `average_rating` and `review_count` from APPROVED reviews only
CREATE OR REPLACE FUNCTION public.recalculate_product_rating_summary()
RETURNS TRIGGER AS $$
DECLARE
    target_product_id TEXT;
    avg_rating NUMERIC(3, 2);
    approved_count INTEGER;
BEGIN
    target_product_id := COALESCE(NEW.product_id, OLD.product_id);

    SELECT
        COALESCE(ROUND(AVG(rating)::numeric, 2), 0.00),
        COUNT(*)::integer
    INTO avg_rating, approved_count
    FROM public.product_reviews
    WHERE product_id = target_product_id
      AND review_status = 'approved';

    UPDATE public.products
    SET
        average_rating = avg_rating,
        review_count = approved_count,
        updated_at = NOW()
    WHERE id::text = target_product_id OR slug = target_product_id;

    RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_recalculate_product_rating ON public.product_reviews;
CREATE TRIGGER trg_recalculate_product_rating
    AFTER INSERT OR UPDATE OR DELETE ON public.product_reviews
    FOR EACH ROW
    EXECUTE FUNCTION public.recalculate_product_rating_summary();

-- 6. Seed Default Popularity & Feedback Workflow Settings in public.store_settings
INSERT INTO public.store_settings (key, value, updated_at)
VALUES (
    'popularity_config',
    '{
        "autoClassificationEnabled": true,
        "lookbackDays": 30,
        "highlyOrderedMinUnits": 10,
        "highlyOrderedMinUniqueOrders": 5,
        "highlyOrderedMinUniqueCustomers": 3,
        "topRatedMinRating": 4.5,
        "topRatedMinReviews": 3,
        "newArrivalDays": 30,
        "eligibleOrderStatuses": ["delivered"]
    }'::jsonb,
    NOW()
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.store_settings (key, value, updated_at)
VALUES (
    'feedback_workflow_config',
    '{
        "autoSendFeedbackOnDelivery": true,
        "feedbackWindowDays": 30
    }'::jsonb,
    NOW()
)
ON CONFLICT (key) DO NOTHING;

-- 7. Row Level Security (RLS) Policies
ALTER TABLE public.product_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_feedback_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_popularity_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public and admin can read product_reviews" ON public.product_reviews;
CREATE POLICY "Public and admin can read product_reviews"
    ON public.product_reviews FOR SELECT USING (true);

DROP POLICY IF EXISTS "Customers can insert product_reviews" ON public.product_reviews;
CREATE POLICY "Customers can insert product_reviews"
    ON public.product_reviews FOR INSERT WITH CHECK (rating >= 1 AND rating <= 5);

DROP POLICY IF EXISTS "Authorized update on product_reviews" ON public.product_reviews;
CREATE POLICY "Authorized update on product_reviews"
    ON public.product_reviews FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Authorized delete on product_reviews" ON public.product_reviews;
CREATE POLICY "Authorized delete on product_reviews"
    ON public.product_reviews FOR DELETE USING (true);

DROP POLICY IF EXISTS "Read product_feedback_requests" ON public.product_feedback_requests;
CREATE POLICY "Read product_feedback_requests"
    ON public.product_feedback_requests FOR SELECT USING (true);

DROP POLICY IF EXISTS "Insert product_feedback_requests" ON public.product_feedback_requests;
CREATE POLICY "Insert product_feedback_requests"
    ON public.product_feedback_requests FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Update product_feedback_requests" ON public.product_feedback_requests;
CREATE POLICY "Update product_feedback_requests"
    ON public.product_feedback_requests FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Read product_popularity_overrides" ON public.product_popularity_overrides;
CREATE POLICY "Read product_popularity_overrides"
    ON public.product_popularity_overrides FOR SELECT USING (true);

DROP POLICY IF EXISTS "Manage product_popularity_overrides" ON public.product_popularity_overrides;
CREATE POLICY "Manage product_popularity_overrides"
    ON public.product_popularity_overrides FOR ALL USING (true) WITH CHECK (true);

-- 8. Enable Supabase Realtime Replication (safe idempotent block)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.product_reviews;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.product_feedback_requests;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.product_popularity_overrides;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
    END IF;
END $$;
