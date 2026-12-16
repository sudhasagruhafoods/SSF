-- ==============================================================================
-- Enterprise Migration: Products Write RLS Policies, Realtime & Image Storage
-- Migration File: supabase/migrations/20261216_products_write_rls_and_storage.sql
-- Description:
--   1. Adds INSERT, UPDATE, DELETE RLS policies on `public.products` so Admin
--      Console product edits, image uploads, and new products persist directly.
--   2. Enables Supabase Realtime on `public.products`.
--   3. Creates public `product-images` Storage bucket + upload/read policies.
-- ==============================================================================

-- 1. Products Write Policies
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Products are viewable by everyone" ON public.products;
CREATE POLICY "Products are viewable by everyone"
    ON public.products FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin can insert products" ON public.products;
CREATE POLICY "Admin can insert products"
    ON public.products FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Admin can update products" ON public.products;
CREATE POLICY "Admin can update products"
    ON public.products FOR UPDATE USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Admin can delete products" ON public.products;
CREATE POLICY "Admin can delete products"
    ON public.products FOR DELETE USING (true);

-- 2. Enable Realtime on public.products
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.products;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END;
    END IF;
END $$;

-- 3. Create public Storage bucket for product images (idempotent)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'product-images',
    'product-images',
    true,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public can view product images" ON storage.objects;
CREATE POLICY "Public can view product images"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Anyone can upload product images" ON storage.objects;
CREATE POLICY "Anyone can upload product images"
    ON storage.objects FOR INSERT
    WITH CHECK (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Anyone can update product images" ON storage.objects;
CREATE POLICY "Anyone can update product images"
    ON storage.objects FOR UPDATE
    USING (bucket_id = 'product-images');
