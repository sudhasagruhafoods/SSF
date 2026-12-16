// ============================================================
// Product & Admin Store with Zustand + LocalStorage Persistence
// + Supabase two-way sync (products, coupons, announcement banner)
// ============================================================
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { sampleProducts, type Product, type ProductVariant } from '@/data/products';
import { productService, supabase, isSupabaseConfigured } from '@/services/supabase';
import {
  consolidateProductCatalog,
  computeProductStatus,
  type ConsolidationReport,
} from '@/utils/productConsolidation';

export interface DiscountAnnouncement {
  id: string;
  enabled: boolean;
  tag: string;
  headline: string;
  headline_te?: string;
  couponCode: string;
  discountPercent: number;
  minOrderValue: number;
  linkUrl: string;
  linkText: string;
  theme: 'crimson' | 'emerald' | 'amber' | 'charcoal' | 'purple';
  showCountdown?: boolean;
}

export interface CouponItem {
  id: string;
  code: string;
  discountType?: 'percentage' | 'fixed';
  discountAmount?: number; // Fixed discount amount in INR
  discountPercent: number; // Percentage discount, e.g. 10 for 10%
  maxDiscount?: number; // Maximum discount cap in INR
  description: string;
  minOrder: number;
  isActive: boolean;
  expiresAt?: string;
  usageCount: number;
}

interface ProductCatalogOverrides {
  updatedById: Record<string, Partial<Product>>;
  addedProducts: Product[];
  deletedIds: string[];
}

const EMPTY_CATALOG_OVERRIDES: ProductCatalogOverrides = {
  updatedById: {},
  addedProducts: [],
  deletedIds: [],
};

function applyCatalogOverrides(
  baseProducts: Product[],
  overrides: ProductCatalogOverrides
): Product[] {
  const deletedSet = new Set(overrides.deletedIds || []);
  const result: Product[] = [];
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();

  for (const prod of baseProducts) {
    if (deletedSet.has(prod.id)) continue;
    const patch = overrides.updatedById?.[prod.id] || overrides.updatedById?.[prod.slug];
    const merged: Product = patch ? { ...prod, ...patch, id: prod.id } : prod;
    result.push(merged);
    seenIds.add(merged.id);
    if (merged.slug) seenSlugs.add(merged.slug.toLowerCase());
  }

  for (const added of overrides.addedProducts || []) {
    if (deletedSet.has(added.id)) continue;
    if (seenIds.has(added.id)) continue;
    if (added.slug && seenSlugs.has(added.slug.toLowerCase())) continue;
    const patch = overrides.updatedById?.[added.id] || overrides.updatedById?.[added.slug];
    const merged: Product = patch ? { ...added, ...patch, id: added.id } : added;
    result.unshift(merged);
    seenIds.add(merged.id);
    if (merged.slug) seenSlugs.add(merged.slug.toLowerCase());
  }

  return result;
}

async function persistCatalogOverridesToCloud(overrides: ProductCatalogOverrides): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const { error } = await supabase.from('store_settings').upsert({
      key: 'product_catalog_overrides',
      value: overrides,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      console.warn('Supabase product_catalog_overrides sync warning:', error.message);
    }
  } catch (err) {
    console.warn('Supabase product_catalog_overrides sync exception:', err);
  }
}

interface ProductStore {
  products: Product[];
  catalogOverrides: ProductCatalogOverrides;
  announcement: DiscountAnnouncement;
  coupons: CouponItem[];
  isLoading: boolean;
  error: string | null;

  // Cloud Sync Actions
  fetchProducts: () => Promise<void>;
  fetchCatalogAndSettings: () => Promise<void>;
  subscribeToCatalogAndSettings: () => () => void;

  // Product Actions
  addProduct: (product: Omit<Product, 'id' | 'created_at'>) => Product;
  updateProduct: (id: string, updates: Partial<Product>) => void;
  deleteProduct: (id: string) => void;
  toggleProductActive: (id: string) => void;
  updateVariantPrice: (
    productId: string,
    variantIndex: number,
    price: number,
    comparePrice?: number,
    stock?: number
  ) => void;
  adjustStock: (
    productId: string,
    variantIndex: number,
    changeQty: number,
    reason: string,
    adjustedBy?: string
  ) => { success: boolean; newStock: number; error?: string };
  deductOrderStock: (
    items: Array<{ productId: string; weight: string; quantity: number }>,
    orderNumber: string
  ) => boolean;
  restockOrderItems: (
    items: Array<{ productId: string; weight: string; quantity: number }>,
    orderNumber: string,
    reason?: string
  ) => boolean;
  consolidateCatalog: () => ConsolidationReport;
  resetToDefaults: () => void;

  // Announcement Actions
  updateAnnouncement: (updates: Partial<DiscountAnnouncement>) => void;
  toggleAnnouncement: (enabled?: boolean) => void;

  // Coupon Actions
  addCoupon: (coupon: Omit<CouponItem, 'id' | 'usageCount'>) => Promise<{ success: boolean; error?: string }>;
  updateCoupon: (id: string, updates: Partial<CouponItem>) => Promise<void>;
  deleteCoupon: (id: string) => Promise<void>;
  toggleCoupon: (id: string) => Promise<void>;
  getValidCoupon: (code: string) => CouponItem | undefined;
}

const defaultAnnouncement: DiscountAnnouncement = {
  id: 'ann-1',
  enabled: true,
  tag: 'FESTIVE SPECIAL',
  headline: 'Flat 15% OFF on Authentic Andhra Pickles & Podis! Free delivery above ₹499',
  headline_te: 'అన్ని ఆంధ్ర ఊరగాయలు & పొడులపై 15% ప్రత్యేక తగ్గింపు!',
  couponCode: 'SWAGRUHA15',
  discountPercent: 15,
  minOrderValue: 499,
  linkUrl: '/products',
  linkText: 'Order Now',
  theme: 'crimson',
  showCountdown: false,
};

const defaultCoupons: CouponItem[] = [
  {
    id: 'c-1',
    code: 'AMMA10',
    discountPercent: 10,
    description: '10% OFF on all homemade delicacies',
    minOrder: 0,
    isActive: true,
    usageCount: 28,
  },
  {
    id: 'c-2',
    code: 'SWAGRUHA15',
    discountPercent: 15,
    description: 'Special 15% OFF festive announcement offer',
    minOrder: 499,
    isActive: true,
    usageCount: 64,
  },
  {
    id: 'c-3',
    code: 'WELCOME20',
    discountPercent: 20,
    description: '20% OFF for first-time orders',
    minOrder: 799,
    isActive: true,
    usageCount: 15,
  },
  {
    id: 'c-4',
    code: 'TELUGU5',
    discountPercent: 5,
    description: 'Flat 5% OFF on instant cart checkout',
    minOrder: 0,
    isActive: true,
    usageCount: 67,
  },
];

export const useProductStore = create<ProductStore>()(
  persist(
    (set, get) => ({
      products: sampleProducts,
      catalogOverrides: EMPTY_CATALOG_OVERRIDES,
      announcement: defaultAnnouncement,
      coupons: defaultCoupons,
      isLoading: false,
      error: null,

      // ─── Fetch Products from Supabase DB + Cloud Catalog Overrides ───
      fetchProducts: async () => {
        if (!isSupabaseConfigured()) return;
        set({ isLoading: true, error: null });
        try {
          const [dbProductsRes, overridesRes] = await Promise.all([
            supabase
              .from('products')
              .select('*')
              .order('created_at', { ascending: false }),
            supabase
              .from('store_settings')
              .select('value')
              .eq('key', 'product_catalog_overrides')
              .maybeSingle(),
          ]);

          const dbProducts = !dbProductsRes.error && Array.isArray(dbProductsRes.data)
            ? dbProductsRes.data
            : [];

          const remoteOverrides: ProductCatalogOverrides =
            !overridesRes.error && overridesRes.data?.value
              ? {
                  updatedById: (overridesRes.data.value as any).updatedById || {},
                  addedProducts: Array.isArray((overridesRes.data.value as any).addedProducts)
                    ? (overridesRes.data.value as any).addedProducts
                    : [],
                  deletedIds: Array.isArray((overridesRes.data.value as any).deletedIds)
                    ? (overridesRes.data.value as any).deletedIds
                    : [],
                }
              : get().catalogOverrides || EMPTY_CATALOG_OVERRIDES;

          if (dbProducts.length > 0) {
            const { products: consolidated } = consolidateProductCatalog(dbProducts as any);
            const merged = applyCatalogOverrides(consolidated, remoteOverrides);
            set({ products: merged, catalogOverrides: remoteOverrides, isLoading: false });
          } else {
            const merged = applyCatalogOverrides(get().products, remoteOverrides);
            set({ products: merged, catalogOverrides: remoteOverrides, isLoading: false });
          }
        } catch (err: any) {
          console.warn('Products fetch notice:', err.message);
          set({ isLoading: false });
        }
      },

      // ─── Fetch Coupons & Announcement from Supabase ───────────────
      fetchCatalogAndSettings: async () => {
        if (!isSupabaseConfigured()) return;
        try {
          // 1. Fetch Coupons
          const { data: dbCoupons, error: cErr } = await supabase
            .from('coupons')
            .select('*')
            .order('created_at', { ascending: false });

          if (!cErr && dbCoupons && dbCoupons.length > 0) {
            const mappedCoupons: CouponItem[] = dbCoupons.map((c: any) => ({
              id: c.id,
              code: c.code,
              discountPercent: Number(c.discount_percent),
              description: c.description,
              minOrder: Number(c.min_order || 0),
              isActive: Boolean(c.is_active),
              expiresAt: c.expires_at || undefined,
              usageCount: Number(c.usage_count || 0),
            }));
            set({ coupons: mappedCoupons });
          }

          // 2. Fetch Announcement Banner
          const { data: annData, error: aErr } = await supabase
            .from('store_settings')
            .select('value')
            .eq('key', 'announcement')
            .maybeSingle();

          if (!aErr && annData?.value) {
            set({ announcement: annData.value as DiscountAnnouncement });
          }
        } catch (err) {
          console.warn('Catalog and announcement sync notice:', err);
        }
      },

      // ─── Real-time Listener for Coupons & Announcements ──────────
      subscribeToCatalogAndSettings: () => {
        if (!isSupabaseConfigured()) return () => {};

        try {
          // Channel for real-time coupons and settings updates
          const channel = supabase
            .channel('catalog_and_settings_realtime')
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'coupons' },
              (payload) => {
                if (payload.eventType === 'INSERT') {
                  const c = payload.new as any;
                  const newC: CouponItem = {
                    id: c.id,
                    code: c.code,
                    discountPercent: Number(c.discount_percent),
                    description: c.description,
                    minOrder: Number(c.min_order || 0),
                    isActive: Boolean(c.is_active),
                    expiresAt: c.expires_at || undefined,
                    usageCount: Number(c.usage_count || 0),
                  };
                  set((state) => ({
                    coupons: [newC, ...state.coupons.filter((it) => it.code !== newC.code)],
                  }));
                } else if (payload.eventType === 'UPDATE') {
                  const c = payload.new as any;
                  set((state) => ({
                    coupons: state.coupons.map((it) =>
                      it.code === c.code || it.id === c.id
                        ? {
                            ...it,
                            discountPercent: Number(c.discount_percent),
                            description: c.description,
                            minOrder: Number(c.min_order || 0),
                            isActive: Boolean(c.is_active),
                            expiresAt: c.expires_at || undefined,
                            usageCount: Number(c.usage_count || 0),
                          }
                        : it
                    ),
                  }));
                } else if (payload.eventType === 'DELETE') {
                  const oldRow = payload.old as any;
                  set((state) => ({
                    coupons: state.coupons.filter(
                      (it) => it.id !== oldRow.id && it.code !== oldRow.code
                    ),
                  }));
                }
              }
            )
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'store_settings' },
              (payload) => {
                const newRow = payload.new as any;
                if (newRow?.key === 'announcement' && newRow.value) {
                  set({ announcement: newRow.value as DiscountAnnouncement });
                } else if (newRow?.key === 'product_catalog_overrides' && newRow.value) {
                  get().fetchProducts();
                }
              }
            )
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table: 'products' },
              () => {
                get().fetchProducts();
              }
            )
            .subscribe();

          return () => {
            supabase.removeChannel(channel);
          };
        } catch (e) {
          console.warn('Realtime catalog subscription notice:', e);
          return () => {};
        }
      },

      // ─── Product Local & Cloud DB Actions ────────────────────────
      addProduct: (newProductData) => {
        const id = `prod-${Date.now()}`;
        const nowIso = new Date().toISOString();
        const newProduct: Product = {
          ...newProductData,
          id,
          is_active: newProductData.is_active !== false,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const currentOverrides = get().catalogOverrides || EMPTY_CATALOG_OVERRIDES;
        const nextOverrides: ProductCatalogOverrides = {
          ...currentOverrides,
          addedProducts: [
            newProduct,
            ...currentOverrides.addedProducts.filter(
              (p) => p.id !== newProduct.id && p.slug !== newProduct.slug
            ),
          ],
          deletedIds: currentOverrides.deletedIds.filter((delId) => delId !== newProduct.id),
        };

        set((state) => ({
          products: [newProduct, ...state.products],
          catalogOverrides: nextOverrides,
        }));

        // Persist to Supabase cloud (direct products table + store_settings cloud mirror)
        if (isSupabaseConfigured()) {
          const primaryVariant = newProduct.variants?.[0] || {
            weight: '250g',
            price: 150,
            comparePrice: undefined,
            stock: 25,
            sku: `SSF-${Date.now().toString().slice(-4)}`,
          };
          supabase
            .from('products')
            .insert([
              {
                name_en: newProduct.name_en,
                name_te: newProduct.name_te || newProduct.name_en,
                slug: newProduct.slug,
                description_en: newProduct.description_en || '',
                description_te: newProduct.description_te || '',
                category: newProduct.category,
                images: newProduct.images || [],
                ingredients_en: newProduct.ingredients_en || '',
                ingredients_te: newProduct.ingredients_te || '',
                price: Number(primaryVariant.price || 0),
                compare_price: primaryVariant.comparePrice
                  ? Number(primaryVariant.comparePrice)
                  : null,
                stock: Number(primaryVariant.stock || 0),
                weight: primaryVariant.weight || '250g',
                sku: primaryVariant.sku || `SSF-${Date.now().toString().slice(-4)}`,
                variants: newProduct.variants || [],
                base_unit: newProduct.base_unit || 'g',
                pricing_model: newProduct.pricing_model || 'fixed_pack',
                base_price_per_unit: newProduct.base_price_per_unit ?? null,
                min_order_qty: newProduct.min_order_qty ?? 1,
                max_order_qty: newProduct.max_order_qty ?? 50,
                qty_step: newProduct.qty_step ?? 1,
                low_stock_threshold: newProduct.low_stock_threshold ?? 10,
                status: newProduct.status || 'active',
                is_archived: Boolean(newProduct.is_archived),
                is_active: newProduct.is_active !== false,
                created_at: nowIso,
                updated_at: nowIso,
              },
            ])
            .select()
            .single()
            .then(({ data, error }) => {
              if (!error && data) {
                // Replace temporary ID with authoritative Supabase UUID
                const dbId = String(data.id);
                set((state) => {
                  const syncedProd = { ...newProduct, id: dbId };
                  const cleanOverrides: ProductCatalogOverrides = {
                    ...state.catalogOverrides,
                    addedProducts: state.catalogOverrides.addedProducts.filter(
                      (p) => p.id !== id && p.slug !== newProduct.slug
                    ),
                    updatedById: {
                      ...state.catalogOverrides.updatedById,
                      [dbId]: syncedProd,
                    },
                  };
                  persistCatalogOverridesToCloud(cleanOverrides);
                  return {
                    products: state.products.map((p) => (p.id === id ? syncedProd : p)),
                    catalogOverrides: cleanOverrides,
                  };
                });
              } else {
                // Direct table insert blocked by RLS or conflict -> cloud mirror keeps it 100% live!
                persistCatalogOverridesToCloud(nextOverrides);
              }
            });
        }

        return newProduct;
      },

      updateProduct: (id, updates) => {
        const nowIso = new Date().toISOString();
        const existing = get().products.find((p) => p.id === id);
        const mergedProduct: Product | null = existing
          ? { ...existing, ...updates, updated_at: nowIso }
          : null;

        const currentOverrides = get().catalogOverrides || EMPTY_CATALOG_OVERRIDES;
        const isAddedProduct = currentOverrides.addedProducts.some((p) => p.id === id);
        const nextOverrides: ProductCatalogOverrides = {
          ...currentOverrides,
          addedProducts: isAddedProduct && mergedProduct
            ? currentOverrides.addedProducts.map((p) => (p.id === id ? mergedProduct : p))
            : currentOverrides.addedProducts,
          updatedById: {
            ...currentOverrides.updatedById,
            [id]: {
              ...(currentOverrides.updatedById[id] || {}),
              ...updates,
              updated_at: nowIso,
            },
          },
        };

        set((state) => ({
          products: state.products.map((p) =>
            p.id === id ? { ...p, ...updates, updated_at: nowIso } : p
          ),
          catalogOverrides: nextOverrides,
        }));

        // Persist to Supabase cloud (store_settings mirror + direct products table)
        if (isSupabaseConfigured()) {
          persistCatalogOverridesToCloud(nextOverrides);

          const dbPatch: Record<string, unknown> = { updated_at: nowIso };
          if (updates.name_en !== undefined) dbPatch.name_en = updates.name_en;
          if (updates.name_te !== undefined) dbPatch.name_te = updates.name_te;
          if (updates.description_en !== undefined) dbPatch.description_en = updates.description_en;
          if (updates.description_te !== undefined) dbPatch.description_te = updates.description_te;
          if (updates.category !== undefined) dbPatch.category = updates.category;
          if (updates.images !== undefined) dbPatch.images = updates.images;
          if (updates.ingredients_en !== undefined) dbPatch.ingredients_en = updates.ingredients_en;
          if (updates.ingredients_te !== undefined) dbPatch.ingredients_te = updates.ingredients_te;
          if (updates.variants !== undefined) {
            dbPatch.variants = updates.variants;
            if (updates.variants[0]) {
              dbPatch.price = Number(updates.variants[0].price);
              dbPatch.compare_price = updates.variants[0].comparePrice ?? null;
              dbPatch.stock = Number(updates.variants[0].stock ?? 0);
              dbPatch.weight = updates.variants[0].weight;
            }
          }
          if (updates.is_active !== undefined) dbPatch.is_active = updates.is_active;
          if (updates.status !== undefined) dbPatch.status = updates.status;
          if (updates.is_archived !== undefined) dbPatch.is_archived = updates.is_archived;
          if (updates.rating !== undefined) dbPatch.average_rating = updates.rating;
          if (updates.reviewCount !== undefined) dbPatch.review_count = updates.reviewCount;

          if (Object.keys(dbPatch).length > 1) {
            supabase
              .from('products')
              .update(dbPatch)
              .eq('id', id)
              .then(({ error }) => {
                if (error) console.warn('Supabase products direct update notice:', error.message);
              });
          }
        }
      },

      deleteProduct: (id) => {
        const currentOverrides = get().catalogOverrides || EMPTY_CATALOG_OVERRIDES;
        const nextOverrides: ProductCatalogOverrides = {
          updatedById: Object.fromEntries(
            Object.entries(currentOverrides.updatedById).filter(([k]) => k !== id)
          ),
          addedProducts: currentOverrides.addedProducts.filter((p) => p.id !== id),
          deletedIds: Array.from(new Set([...currentOverrides.deletedIds, id])),
        };

        set((state) => ({
          products: state.products.filter((p) => p.id !== id),
          catalogOverrides: nextOverrides,
        }));

        if (isSupabaseConfigured()) {
          persistCatalogOverridesToCloud(nextOverrides);
          supabase
            .from('products')
            .delete()
            .eq('id', id)
            .then(({ error }) => {
              if (error) console.warn('Supabase products delete notice:', error.message);
            });
        }
      },

      toggleProductActive: (id) => {
        const existing = get().products.find((p) => p.id === id);
        if (!existing) return;
        const nextActive = !existing.is_active;
        const totalStock = (existing.variants || []).reduce((sum, v) => sum + (v.stock || 0), 0);
        const nextStatus = computeProductStatus(
          nextActive,
          totalStock,
          existing.low_stock_threshold || 10,
          existing.is_archived
        );
        get().updateProduct(id, { is_active: nextActive, status: nextStatus });
      },

      updateVariantPrice: (productId, variantIndex, price, comparePrice, stock) => {
        const product = get().products.find((p) => p.id === productId);
        if (!product) return;
        const updatedVariants = [...product.variants];
        if (updatedVariants[variantIndex]) {
          updatedVariants[variantIndex] = {
            ...updatedVariants[variantIndex],
            price,
            ...(comparePrice !== undefined ? { comparePrice } : {}),
            ...(stock !== undefined ? { stock: Math.max(0, stock) } : {}),
          };
        }
        const totalStock = updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0);
        const status = computeProductStatus(
          product.is_active,
          totalStock,
          product.low_stock_threshold || 10,
          product.is_archived
        );
        get().updateProduct(productId, { variants: updatedVariants, status });
      },

      adjustStock: (productId, variantIndex, changeQty, reason, adjustedBy = 'Admin') => {
        let result = { success: false, newStock: 0, error: '' };
        set((state) => {
          const product = state.products.find((p) => p.id === productId);
          if (!product || !product.variants[variantIndex]) {
            result.error = 'Product or variant not found';
            return state;
          }

          const targetVariant = product.variants[variantIndex];
          const prevStock = targetVariant.stock || 0;
          const calculatedStock = Math.max(0, prevStock + changeQty);

          const updatedVariants = [...product.variants];
          updatedVariants[variantIndex] = {
            ...targetVariant,
            stock: calculatedStock,
          };

          const totalStock = updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0);
          const status = computeProductStatus(
            product.is_active,
            totalStock,
            product.low_stock_threshold || 10,
            product.is_archived
          );

          result = { success: true, newStock: calculatedStock, error: '' };

          // Persist to audit history in localStorage
          try {
            const historyKey = 'ssf_inventory_history';
            const raw = localStorage.getItem(historyKey);
            const list = raw ? JSON.parse(raw) : [];
            list.unshift({
              id: `adj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              productId: product.id,
              productName: product.name_en,
              variantIndex,
              weight: targetVariant.weight,
              previousStock: prevStock,
              newStock: calculatedStock,
              changeQty,
              reason,
              adjustedBy,
              timestamp: new Date().toISOString(),
            });
            localStorage.setItem(historyKey, JSON.stringify(list.slice(0, 100)));
          } catch (e) {
            console.warn('Inventory history log notice:', e);
          }

          return {
            products: state.products.map((p) =>
              p.id === productId ? { ...p, variants: updatedVariants, status } : p
            ),
          };
        });
        return result;
      },

      deductOrderStock: (items, orderNumber) => {
        let allSuccess = true;
        set((state) => {
          const updatedProducts = state.products.map((prod) => {
            const matchingItems = items.filter(
              (it) => it.productId === prod.id || it.productId === prod.slug
            );
            if (matchingItems.length === 0) return prod;

            const updatedVariants = [...prod.variants];
            for (const item of matchingItems) {
              const vIdx = updatedVariants.findIndex((v) => v.weight === item.weight);
              if (vIdx >= 0) {
                const currentStock = updatedVariants[vIdx].stock || 0;
                const newStock = Math.max(0, currentStock - item.quantity);
                updatedVariants[vIdx] = {
                  ...updatedVariants[vIdx],
                  stock: newStock,
                };

                // Audit log
                try {
                  const historyKey = 'ssf_inventory_history';
                  const raw = localStorage.getItem(historyKey);
                  const list = raw ? JSON.parse(raw) : [];
                  list.unshift({
                    id: `adj-order-${Date.now()}-${vIdx}`,
                    productId: prod.id,
                    productName: prod.name_en,
                    variantIndex: vIdx,
                    weight: item.weight,
                    previousStock: currentStock,
                    newStock,
                    changeQty: -item.quantity,
                    reason: `Customer Order ${orderNumber}`,
                    adjustedBy: 'Checkout System',
                    timestamp: new Date().toISOString(),
                  });
                  localStorage.setItem(historyKey, JSON.stringify(list.slice(0, 100)));
                } catch (e) {
                  console.warn('Inventory log notice:', e);
                }
              }
            }

            const totalStock = updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0);
            const status = computeProductStatus(
              prod.is_active,
              totalStock,
              prod.low_stock_threshold || 10,
              prod.is_archived
            );
            return { ...prod, variants: updatedVariants, status };
          });

          return { products: updatedProducts };
        });
        return allSuccess;
      },

      restockOrderItems: (items, orderNumber, reason = 'Order Cancelled') => {
        set((state) => {
          const updatedProducts = state.products.map((prod) => {
            const matchingItems = items.filter(
              (it) => it.productId === prod.id || it.productId === prod.slug
            );
            if (matchingItems.length === 0) return prod;

            const updatedVariants = [...prod.variants];
            for (const item of matchingItems) {
              const vIdx = updatedVariants.findIndex((v) => v.weight === item.weight);
              if (vIdx >= 0) {
                const currentStock = updatedVariants[vIdx].stock || 0;
                const newStock = currentStock + item.quantity;
                updatedVariants[vIdx] = {
                  ...updatedVariants[vIdx],
                  stock: newStock,
                };

                // Audit log
                try {
                  const historyKey = 'ssf_inventory_history';
                  const raw = localStorage.getItem(historyKey);
                  const list = raw ? JSON.parse(raw) : [];
                  list.unshift({
                    id: `adj-restock-${Date.now()}-${vIdx}`,
                    productId: prod.id,
                    productName: prod.name_en,
                    variantIndex: vIdx,
                    weight: item.weight,
                    previousStock: currentStock,
                    newStock,
                    changeQty: +item.quantity,
                    reason: `${reason} (${orderNumber})`,
                    adjustedBy: 'System / Order Manager',
                    timestamp: new Date().toISOString(),
                  });
                  localStorage.setItem(historyKey, JSON.stringify(list.slice(0, 100)));
                } catch (e) {
                  console.warn('Inventory restock log notice:', e);
                }
              }
            }

            const totalStock = updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0);
            const status = computeProductStatus(
              prod.is_active,
              totalStock,
              prod.low_stock_threshold || 10,
              prod.is_archived
            );
            return { ...prod, variants: updatedVariants, status };
          });

          return { products: updatedProducts };
        });
        return true;
      },

      consolidateCatalog: () => {
        const { products: consolidated, report } = consolidateProductCatalog(get().products);
        set({ products: consolidated });
        return report;
      },

      resetToDefaults: () => {
        set({
          products: sampleProducts,
          catalogOverrides: EMPTY_CATALOG_OVERRIDES,
          announcement: defaultAnnouncement,
          coupons: defaultCoupons,
        });
      },

      // ─── Announcement Actions (Local + Supabase Cloud Sync) ──────
      updateAnnouncement: (updates) => {
        const updated = { ...get().announcement, ...updates };
        set({ announcement: updated });

        if (isSupabaseConfigured()) {
          supabase
            .from('store_settings')
            .upsert({
              key: 'announcement',
              value: updated,
              updated_at: new Date().toISOString(),
            })
            .then(({ error }) => {
              if (error) console.warn('Supabase announcement sync notice:', error.message);
              else console.log('Synced announcement to Supabase cloud DB');
            });
        }
      },

      toggleAnnouncement: (enabled) => {
        const nextEnabled = enabled !== undefined ? enabled : !get().announcement.enabled;
        const updated = { ...get().announcement, enabled: nextEnabled };
        set({ announcement: updated });

        if (isSupabaseConfigured()) {
          supabase
            .from('store_settings')
            .upsert({
              key: 'announcement',
              value: updated,
              updated_at: new Date().toISOString(),
            })
            .then(({ error }) => {
              if (error) console.warn('Supabase announcement toggle notice:', error.message);
            });
        }
      },

      // ─── Coupon Actions (Local + Supabase Cloud Sync) ────────────
      addCoupon: async (couponData) => {
        const cleanCode = couponData.code.trim().toUpperCase().replace(/\s+/g, '');
        const tempId = `coup-${Date.now()}`;
        const newCoupon: CouponItem = {
          ...couponData,
          code: cleanCode,
          id: tempId,
          usageCount: 0,
        };

        // Immediately update local UI state
        set((state) => ({
          coupons: [newCoupon, ...state.coupons.filter((c) => c.code !== cleanCode)],
        }));

        if (isSupabaseConfigured()) {
          try {
            const { data, error } = await supabase
              .from('coupons')
              .upsert(
                {
                  code: cleanCode,
                  discount_percent: couponData.discountPercent,
                  description: couponData.description,
                  min_order: couponData.minOrder || 0,
                  is_active: couponData.isActive !== false,
                  expires_at: couponData.expiresAt || null,
                  usage_count: 0,
                  updated_at: new Date().toISOString(),
                },
                { onConflict: 'code' }
              )
              .select();

            if (error) {
              console.warn('Supabase coupon upsert warning:', error.message);
              return { success: false, error: error.message };
            }

            if (data && data[0]) {
              const savedRow = data[0];
              // Update ID with the DB generated UUID
              set((state) => ({
                coupons: state.coupons.map((c) =>
                  c.code === cleanCode ? { ...c, id: savedRow.id } : c
                ),
              }));
              console.log('✅ Successfully saved and synced coupon to Cloud DB:', cleanCode);
            }
            return { success: true };
          } catch (err: any) {
            console.error('Coupon DB sync exception:', err);
            return { success: false, error: err.message || 'Network error syncing coupon' };
          }
        }
        return { success: true };
      },

      updateCoupon: async (id, updates) => {
        const existing = get().coupons.find((c) => c.id === id);
        set((state) => ({
          coupons: state.coupons.map((c) =>
            c.id === id ? { ...c, ...updates } : c
          ),
        }));

        if (isSupabaseConfigured() && existing) {
          const payload: Record<string, unknown> = {
            updated_at: new Date().toISOString(),
          };
          if (updates.discountPercent !== undefined) payload.discount_percent = updates.discountPercent;
          if (updates.description !== undefined) payload.description = updates.description;
          if (updates.minOrder !== undefined) payload.min_order = updates.minOrder;
          if (updates.isActive !== undefined) payload.is_active = updates.isActive;
          if (updates.expiresAt !== undefined) payload.expires_at = updates.expiresAt || null;

          try {
            const { error } = await supabase
              .from('coupons')
              .update(payload)
              .eq('code', existing.code);
            if (error) console.warn('Supabase coupon update notice:', error.message);
            else console.log('✅ Updated coupon in Cloud DB:', existing.code);
          } catch (err) {
            console.warn('Coupon update exception:', err);
          }
        }
      },

      deleteCoupon: async (id) => {
        const existing = get().coupons.find((c) => c.id === id);
        set((state) => ({
          coupons: state.coupons.filter((c) => c.id !== id),
        }));

        if (isSupabaseConfigured() && existing) {
          try {
            const { error } = await supabase
              .from('coupons')
              .delete()
              .eq('code', existing.code);
            if (error) console.warn('Supabase coupon delete notice:', error.message);
            else console.log('✅ Deleted coupon from Cloud DB:', existing.code);
          } catch (err) {
            console.warn('Coupon delete exception:', err);
          }
        }
      },

      toggleCoupon: async (id) => {
        const existing = get().coupons.find((c) => c.id === id);
        if (!existing) return;
        const newActive = !existing.isActive;

        set((state) => ({
          coupons: state.coupons.map((c) =>
            c.id === id ? { ...c, isActive: newActive } : c
          ),
        }));

        if (isSupabaseConfigured()) {
          try {
            const { error } = await supabase
              .from('coupons')
              .update({ is_active: newActive, updated_at: new Date().toISOString() })
              .eq('code', existing.code);
            if (error) console.warn('Supabase coupon toggle notice:', error.message);
            else console.log(`✅ Toggled coupon ${existing.code} to ${newActive ? 'Active' : 'Disabled'} in Cloud DB`);
          } catch (err) {
            console.warn('Coupon toggle exception:', err);
          }
        }
      },

      getValidCoupon: (code) => {
        const clean = code.trim().toUpperCase().replace(/\s+/g, '');
        const now = new Date();
        return get().coupons.find((c) => {
          if (c.code.trim().toUpperCase().replace(/\s+/g, '') !== clean) return false;
          if (!c.isActive) return false;
          if (c.expiresAt && !isNaN(new Date(c.expiresAt).getTime()) && new Date(c.expiresAt) < now) {
            return false;
          }
          return true;
        });
      },
    }),
    {
      name: 'ssf-catalog-store',
      partialize: (state) => ({
        products: state.products,
        catalogOverrides: state.catalogOverrides,
        announcement: state.announcement,
        coupons: state.coupons,
      }),
      onRehydrateStorage: () => (state) => {
        if (state && Array.isArray(state.products) && state.products.length > 0) {
          const { products: consolidated } = consolidateProductCatalog(state.products);
          state.products = consolidated;
        }
      },
    }
  )
);
