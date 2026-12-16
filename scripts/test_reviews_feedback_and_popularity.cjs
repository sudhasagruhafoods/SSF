// ==============================================================================
// Automated Test Suite: Product Reviews, Customer Feedback & Popularity Tagging
// Executes directly against the production TypeScript services:
//   - src/services/reviewService.ts
//   - src/services/popularityService.ts
// Covers ALL 13 Mandatory Test Scenarios + Security & Validation Edge Cases
// ==============================================================================
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

// Helper to compile & load real TypeScript service modules with @/ alias resolution
const ROOT_DIR = path.resolve(__dirname, '..');
const moduleCache = new Map();

function loadTsModule(relPath) {
  const fullPath = path.resolve(ROOT_DIR, relPath);
  if (moduleCache.has(fullPath)) return moduleCache.get(fullPath);

  const source = fs
    .readFileSync(fullPath, 'utf8')
    .replace(/\bimport\.meta\b/g, '({ env: { BASE_URL: "/" } })');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const moduleObj = { exports: {} };
  moduleCache.set(fullPath, moduleObj.exports);

  const customRequire = (specifier) => {
    if (specifier.startsWith('@/')) {
      const target = path.join('src', specifier.slice(2) + '.ts');
      return loadTsModule(target);
    }
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const resolved = path.resolve(path.dirname(fullPath), specifier);
      const withExt = fs.existsSync(resolved + '.ts') ? resolved + '.ts' : resolved;
      return loadTsModule(path.relative(ROOT_DIR, withExt));
    }
    return require(specifier);
  };

  const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`;
  const fn = vm.runInThisContext(wrapped, { filename: fullPath });
  fn(moduleObj.exports, customRequire, moduleObj, fullPath, path.dirname(fullPath));
  moduleCache.set(fullPath, moduleObj.exports);
  return moduleObj.exports;
}

const reviewSvc = loadTsModule('src/services/reviewService.ts');
const popularitySvc = loadTsModule('src/services/popularityService.ts');

console.log('======================================================================');
console.log('RUNNING PRODUCT REVIEWS, FEEDBACK & POPULARITY TAGGING TEST SUITE');
console.log('======================================================================\n');

let totalTests = 0;
let passedTests = 0;

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}`);
    console.error(`   Error: ${err.message}\n`);
  }
}

// Shared fixtures representing real catalog products & orders
const sampleProducts = [
  {
    id: 'prod-basmati',
    slug: 'premium-basmati-rice',
    name_en: 'Premium Basmati Rice',
    name_te: 'ప్రీమియం బాస్మతి రైస్',
    category: 'grains',
    images: ['/images/rice.jpg'],
    is_active: true,
    created_at: new Date(Date.now() - 90 * 86400000).toISOString(),
  },
  {
    id: 'prod-avakaya',
    slug: 'andhra-avakaya',
    name_en: 'Andhra Avakaya',
    name_te: 'ఆంధ్ర అవకాయ',
    category: 'pickles',
    images: ['/images/pickle.jpg'],
    is_active: true,
    created_at: new Date(Date.now() - 120 * 86400000).toISOString(),
  },
  {
    id: 'prod-new-podi',
    slug: 'fresh-karivepaku-podi',
    name_en: 'Fresh Karivepaku Podi',
    name_te: 'కరివేపాకు పొడి',
    category: 'podi',
    images: ['/images/karam.jpg'],
    is_active: true,
    created_at: new Date(Date.now() - 5 * 86400000).toISOString(), // 5 days ago -> New Arrival
  },
];

// Simulated in-memory database state matching our store & DB rules
const dbReviews = [];
const dbFeedbackRequests = [];
const sentNotifications = [];

function createDeliveredOrder({ orderNumber, customerId, customerName, mobile, email, items, daysAgo = 2, status = 'delivered', paymentStatus = 'paid' }) {
  const created = new Date(Date.now() - daysAgo * 86400000).toISOString();
  return {
    id: `ord-${orderNumber}`,
    order_number: orderNumber,
    customer_id: customerId,
    customer_name: customerName,
    customer_mobile: mobile,
    customer_whatsapp: mobile,
    customer_email: email,
    order_status: status,
    payment_status: paymentStatus,
    items,
    subtotal: items.reduce((s, i) => s + i.total_price, 0),
    delivery_charge: 0,
    discount: 0,
    total: items.reduce((s, i) => s + i.total_price, 0),
    created_at: created,
    updated_at: created,
  };
}

function generateFeedbackRequestsForOrder(order, windowDays = 30) {
  if (order.order_status === 'cancelled' || order.payment_status === 'failed' || order.payment_status === 'refunded') {
    return [];
  }
  const generated = [];
  const seen = new Set();
  for (const item of order.items) {
    if (item.status === 'cancelled' || item.status === 'removed') continue;
    if (seen.has(item.product_id)) continue;
    seen.add(item.product_id);

    const dup = dbFeedbackRequests.find(
      (r) => r.orderNumber === order.order_number && r.productId === item.product_id
    );
    if (dup) continue;

    const token = reviewSvc.generateSecureFeedbackToken();
    const now = new Date();
    const expiryDate = new Date(now.getTime() + windowDays * 86400000).toISOString();
    const req = {
      id: `fbr-${order.order_number}-${item.product_id}`,
      customerId: order.customer_id,
      customerName: order.customer_name,
      customerEmail: order.customer_email,
      customerMobile: order.customer_mobile,
      orderId: order.id,
      orderNumber: order.order_number,
      productId: item.product_id,
      productName: item.product_name_en,
      productImage: '/images/pickle.jpg',
      uniqueToken: token,
      requestStatus: 'sent',
      channelsSent: ['email', 'sms', 'whatsapp'],
      sentAt: now.toISOString(),
      submittedAt: null,
      expiryDate,
    };
    dbFeedbackRequests.push(req);
    generated.push(req);

    sentNotifications.push({
      to: order.customer_email,
      customerName: order.customer_name,
      orderId: order.order_number,
      productName: item.product_name_en,
      cta: 'Rate Your Product',
      feedbackLink: reviewSvc.buildFeedbackUrl(token, 'https://sudhaswagruha.com'),
    });
  }
  return generated;
}

// ------------------------------------------------------------------------------
// SCENARIO 1, 2 & 3: Order Placed & Delivered -> Unique Feedback Links & Notification
// ------------------------------------------------------------------------------
const order1 = createDeliveredOrder({
  orderNumber: 'SSF-20261216-0001',
  customerId: 'cust-101',
  customerName: 'Padmasaikiran Vasili',
  mobile: '9876543210',
  email: 'kiran@example.com',
  items: [
    { product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 2, unit_price: 550, total_price: 1100, status: 'active' },
    { product_id: 'prod-avakaya', product_name_en: 'Andhra Avakaya', quantity: 1, unit_price: 320, total_price: 320, status: 'active' },
    { product_id: 'prod-new-podi', product_name_en: 'Fresh Karivepaku Podi', quantity: 1, unit_price: 200, total_price: 200, status: 'removed' },
  ],
});

runTest('Scenarios 1–3: Delivered order generates unique secure feedback links & notifications for eligible items only', () => {
  const generated = generateFeedbackRequestsForOrder(order1);
  assert.strictEqual(generated.length, 2, 'Should generate links for 2 active items and skip 1 removed item');
  assert.strictEqual(generated[0].uniqueToken.length, 64, 'Token must be 64-char cryptographically secure hex');
  assert.notStrictEqual(generated[0].uniqueToken, generated[1].uniqueToken, 'Tokens must be unique per product');
  assert.strictEqual(sentNotifications.length, 2);
  assert.strictEqual(sentNotifications[0].cta, 'Rate Your Product');
  assert.ok(sentNotifications[0].feedbackLink.includes(generated[0].uniqueToken));

  // Duplicate feedback request prevention
  const retry = generateFeedbackRequestsForOrder(order1);
  assert.strictEqual(retry.length, 0, 'Duplicate feedback requests for same product & order must be prevented');
});

// ------------------------------------------------------------------------------
// SCENARIO 4 & 5: Customer Submits 5-Star Verified Review Mapped to Order & Product
// ------------------------------------------------------------------------------
let submittedReview1;
runTest('Scenarios 4–5: Customer submits 5-star review mapped to correct product, customer, and order', () => {
  const req = dbFeedbackRequests.find((r) => r.orderNumber === 'SSF-20261216-0001' && r.productId === 'prod-basmati');
  const tokenCheck = reviewSvc.validateFeedbackToken(req, order1);
  assert.strictEqual(tokenCheck.valid, true);

  const val = reviewSvc.validateReviewSubmission({
    rating: 5,
    reviewTitle: 'Outstanding aroma and long grains!',
    reviewDescription: 'Cooked biriyani with this Premium Basmati Rice and the texture was superb.',
    customerName: req.customerName,
    reviewImages: ['data:image/png;base64,abc'],
  });
  assert.strictEqual(val.valid, true);

  submittedReview1 = {
    id: 'rev-1',
    productId: req.productId,
    productSlug: 'premium-basmati-rice',
    productName: req.productName,
    customerId: req.customerId,
    customerName: val.sanitizedName,
    orderId: req.orderId,
    orderNumber: req.orderNumber,
    rating: 5,
    reviewTitle: val.sanitizedTitle,
    reviewDescription: val.sanitizedDescription,
    reviewImages: ['data:image/png;base64,abc'],
    isVerifiedPurchase: true,
    reviewStatus: 'pending',
    helpfulCount: 0,
    helpfulVoters: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  dbReviews.push(submittedReview1);
  req.requestStatus = 'submitted';
  req.submittedAt = new Date().toISOString();

  assert.strictEqual(submittedReview1.productId, 'prod-basmati');
  assert.strictEqual(submittedReview1.customerId, 'cust-101');
  assert.strictEqual(submittedReview1.orderNumber, 'SSF-20261216-0001');
  assert.strictEqual(submittedReview1.isVerifiedPurchase, true);
  assert.strictEqual(submittedReview1.reviewStatus, 'pending');
});

// ------------------------------------------------------------------------------
// SCENARIO 6, 7 & 8: Pending Excluded -> Admin Approves -> Rating Updates Dynamically
// ------------------------------------------------------------------------------
runTest('Scenarios 6–8: Pending reviews excluded publicly; Admin approval dynamically updates product rating', () => {
  // Before approval: average rating must remain 0 and count 0
  let summary = reviewSvc.calculateProductRatingSummary(dbReviews, 'prod-basmati', 'premium-basmati-rice');
  assert.strictEqual(summary.totalApprovedReviews, 0);
  assert.strictEqual(summary.averageRating, 0);

  // Admin approves review
  submittedReview1.reviewStatus = 'approved';
  summary = reviewSvc.calculateProductRatingSummary(dbReviews, 'prod-basmati', 'premium-basmati-rice');
  assert.strictEqual(summary.totalApprovedReviews, 1);
  assert.strictEqual(summary.averageRating, 5);
  assert.strictEqual(reviewSvc.getStarRatingLabel(summary.averageRating), 'Excellent');

  // Verify exact prompt formula: 80×5 + 30×4 + 10×3 = 550 / 120 = 4.58
  const formulaReviews = [
    ...Array.from({ length: 80 }, (_, i) => ({ id: `f5-${i}`, productId: 'formula-prod', rating: 5, reviewStatus: 'approved', isVerifiedPurchase: true })),
    ...Array.from({ length: 30 }, (_, i) => ({ id: `f4-${i}`, productId: 'formula-prod', rating: 4, reviewStatus: 'approved', isVerifiedPurchase: true })),
    ...Array.from({ length: 10 }, (_, i) => ({ id: `f3-${i}`, productId: 'formula-prod', rating: 3, reviewStatus: 'approved', isVerifiedPurchase: true })),
    // Pending & rejected reviews must be excluded
    { id: 'f-pend', productId: 'formula-prod', rating: 1, reviewStatus: 'pending', isVerifiedPurchase: true },
    { id: 'f-rej', productId: 'formula-prod', rating: 1, reviewStatus: 'rejected', isVerifiedPurchase: true },
  ];
  const formulaSummary = reviewSvc.calculateProductRatingSummary(formulaReviews, 'formula-prod');
  assert.strictEqual(formulaSummary.totalApprovedReviews, 120);
  assert.strictEqual(formulaSummary.averageRating, 4.58);

  // Recalculation after rejection
  submittedReview1.reviewStatus = 'rejected';
  summary = reviewSvc.calculateProductRatingSummary(dbReviews, 'prod-basmati');
  assert.strictEqual(summary.totalApprovedReviews, 0);
  assert.strictEqual(summary.averageRating, 0);

  // Restore to approved for downstream tests
  submittedReview1.reviewStatus = 'approved';
});

// ------------------------------------------------------------------------------
// SCENARIO 9: Duplicate Feedback Submission Prevented
// ------------------------------------------------------------------------------
runTest('Scenario 9: Duplicate feedback submission is prevented via both token & order eligibility check', () => {
  const req = dbFeedbackRequests.find((r) => r.orderNumber === 'SSF-20261216-0001' && r.productId === 'prod-basmati');
  const tokenCheck = reviewSvc.validateFeedbackToken(req, order1);
  assert.strictEqual(tokenCheck.valid, false);
  assert.strictEqual(tokenCheck.reason, 'already_submitted');

  const eligibility = reviewSvc.verifyOrderOwnershipAndEligibility({
    order: order1,
    productId: 'prod-basmati',
    productSlug: 'premium-basmati-rice',
    customerId: 'cust-101',
    customerMobile: '9876543210',
    existingReviews: dbReviews,
  });
  assert.strictEqual(eligibility.eligible, false);
  assert.ok(eligibility.error.toLowerCase().includes('already submitted'));
});

// ------------------------------------------------------------------------------
// SCENARIO 10: Cancelled Orders Cannot Generate Feedback Links or Verified Reviews
// ------------------------------------------------------------------------------
runTest('Scenario 10: Cancelled orders do not generate feedback links or verified reviews', () => {
  const cancelledOrder = createDeliveredOrder({
    orderNumber: 'SSF-20261216-CANCEL',
    customerId: 'cust-202',
    customerName: 'Ramesh Babu',
    mobile: '9123456789',
    email: 'ramesh@example.com',
    status: 'cancelled',
    items: [{ product_id: 'prod-avakaya', product_name_en: 'Andhra Avakaya', quantity: 5, unit_price: 320, total_price: 1600, status: 'active' }],
  });

  const generated = generateFeedbackRequestsForOrder(cancelledOrder);
  assert.strictEqual(generated.length, 0, 'Cancelled orders must not generate feedback requests');

  const eligibility = reviewSvc.verifyOrderOwnershipAndEligibility({
    order: cancelledOrder,
    productId: 'prod-avakaya',
    customerId: 'cust-202',
    customerMobile: '9123456789',
    existingReviews: dbReviews,
  });
  assert.strictEqual(eligibility.eligible, false);
  assert.strictEqual(eligibility.isVerifiedPurchase, false);
  assert.ok(eligibility.error.toLowerCase().includes('cancelled'));
});

// ------------------------------------------------------------------------------
// SCENARIO 11 & 12: Automated Highly Ordered Tagging & Automatic Removal
// ------------------------------------------------------------------------------
runTest('Scenario 11: Products meeting real order thresholds receive Highly Ordered, Best Seller, Top Rated & New Arrival badges', () => {
  const config = {
    autoClassificationEnabled: true,
    lookbackDays: 30,
    highlyOrderedMinUnits: 10,
    highlyOrderedMinUniqueOrders: 5,
    highlyOrderedMinUniqueCustomers: 3,
    topRatedMinRating: 4.5,
    topRatedMinReviews: 2,
    newArrivalDays: 30,
    eligibleOrderStatuses: ['delivered'],
  };

  // 5 delivered orders from 4 unique customers totaling 12 units of prod-basmati + 1 cancelled order of 50 units of prod-avakaya (MUST BE IGNORED!)
  const orders = [
    createDeliveredOrder({ orderNumber: 'O1', customerId: 'c1', customerName: 'A', mobile: '9000000001', email: 'a@x.com', daysAgo: 2, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 3, unit_price: 550, total_price: 1650 }] }),
    createDeliveredOrder({ orderNumber: 'O2', customerId: 'c2', customerName: 'B', mobile: '9000000002', email: 'b@x.com', daysAgo: 4, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 2, unit_price: 550, total_price: 1100 }] }),
    createDeliveredOrder({ orderNumber: 'O3', customerId: 'c3', customerName: 'C', mobile: '9000000003', email: 'c@x.com', daysAgo: 6, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 2, unit_price: 550, total_price: 1100 }] }),
    createDeliveredOrder({ orderNumber: 'O4', customerId: 'c4', customerName: 'D', mobile: '9000000004', email: 'd@x.com', daysAgo: 8, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 3, unit_price: 550, total_price: 1650 }] }),
    createDeliveredOrder({ orderNumber: 'O5', customerId: 'c1', customerName: 'A', mobile: '9000000001', email: 'a@x.com', daysAgo: 10, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 2, unit_price: 550, total_price: 1100 }] }),
    // Cancelled order should NEVER grant Highly Ordered badge
    createDeliveredOrder({ orderNumber: 'O-CANCEL', customerId: 'c9', customerName: 'X', mobile: '9000000009', email: 'x@x.com', daysAgo: 1, status: 'cancelled', items: [{ product_id: 'prod-avakaya', product_name_en: 'Andhra Avakaya', quantity: 50, unit_price: 320, total_price: 16000 }] }),
  ];

  const reviews = [
    { id: 'r1', productId: 'prod-basmati', rating: 5, reviewStatus: 'approved', isVerifiedPurchase: true },
    { id: 'r2', productId: 'prod-basmati', rating: 5, reviewStatus: 'approved', isVerifiedPurchase: true },
  ];

  const metrics = popularitySvc.computeAllProductPopularity(sampleProducts, orders, reviews, config, {});

  // prod-basmati: 12 units, 5 unique orders, 4 unique customers -> Highly Ordered + Best Seller + Top Rated
  assert.strictEqual(metrics['prod-basmati'].totalUnitsOrdered, 12);
  assert.strictEqual(metrics['prod-basmati'].uniqueOrdersCount, 5);
  assert.strictEqual(metrics['prod-basmati'].uniqueCustomersCount, 4);
  assert.strictEqual(metrics['prod-basmati'].isHighlyOrdered, true);
  assert.ok(metrics['prod-basmati'].activeBadges.includes('highly_ordered'));
  assert.ok(metrics['prod-basmati'].activeBadges.includes('best_seller'));
  assert.ok(metrics['prod-basmati'].activeBadges.includes('top_rated'));

  // prod-avakaya: cancelled order ignored -> 0 units, NO Highly Ordered badge
  assert.strictEqual(metrics['prod-avakaya'].totalUnitsOrdered, 0);
  assert.strictEqual(metrics['prod-avakaya'].isHighlyOrdered, false);
  assert.strictEqual(metrics['prod-avakaya'].activeBadges.length, 0);

  // prod-new-podi: created 5 days ago -> New Arrival
  assert.strictEqual(metrics['prod-new-podi'].isNewArrival, true);
  assert.ok(metrics['prod-new-podi'].activeBadges.includes('new_arrival'));
});

runTest('Scenario 12: Products no longer meeting thresholds automatically lose Highly Ordered badge', () => {
  const config = {
    autoClassificationEnabled: true,
    lookbackDays: 30,
    highlyOrderedMinUnits: 10,
    highlyOrderedMinUniqueOrders: 5,
    highlyOrderedMinUniqueCustomers: 3,
    topRatedMinRating: 4.5,
    topRatedMinReviews: 3,
    newArrivalDays: 30,
    eligibleOrderStatuses: ['delivered'],
  };

  // All orders aged past the 30-day window (45 days ago)
  const agedOrders = [
    createDeliveredOrder({ orderNumber: 'OLD1', customerId: 'c1', customerName: 'A', mobile: '9000000001', email: 'a@x.com', daysAgo: 45, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 10, unit_price: 550, total_price: 5500 }] }),
    createDeliveredOrder({ orderNumber: 'OLD2', customerId: 'c2', customerName: 'B', mobile: '9000000002', email: 'b@x.com', daysAgo: 46, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 5, unit_price: 550, total_price: 2750 }] }),
    createDeliveredOrder({ orderNumber: 'OLD3', customerId: 'c3', customerName: 'C', mobile: '9000000003', email: 'c@x.com', daysAgo: 47, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 5, unit_price: 550, total_price: 2750 }] }),
    createDeliveredOrder({ orderNumber: 'OLD4', customerId: 'c4', customerName: 'D', mobile: '9000000004', email: 'd@x.com', daysAgo: 48, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 5, unit_price: 550, total_price: 2750 }] }),
    createDeliveredOrder({ orderNumber: 'OLD5', customerId: 'c5', customerName: 'E', mobile: '9000000005', email: 'e@x.com', daysAgo: 49, items: [{ product_id: 'prod-basmati', product_name_en: 'Premium Basmati Rice', quantity: 5, unit_price: 550, total_price: 2750 }] }),
  ];

  const metrics = popularitySvc.computeAllProductPopularity(sampleProducts, agedOrders, [], config, {});
  assert.strictEqual(metrics['prod-basmati'].totalUnitsOrdered, 0);
  assert.strictEqual(metrics['prod-basmati'].isHighlyOrdered, false);
  assert.strictEqual(metrics['prod-basmati'].activeBadges.includes('highly_ordered'), false);

  // Also test disabling automatic classification globally
  const disabledMetrics = popularitySvc.computeAllProductPopularity(
    sampleProducts,
    agedOrders,
    [],
    { ...config, autoClassificationEnabled: false },
    {}
  );
  assert.strictEqual(disabledMetrics['prod-new-podi'].activeBadges.length, 0);
  assert.strictEqual(disabledMetrics['prod-new-podi'].classificationSource, 'disabled');
});

// ------------------------------------------------------------------------------
// SCENARIO 13: Security, Ownership, Token Expiry, Privacy & XSS Validation
// ------------------------------------------------------------------------------
runTest('Scenario 13: Unauthorized users cannot review another customer order; expired tokens, XSS & invalid ratings blocked', () => {
  // 1. Unauthorized customer attempting to review order1 (belongs to cust-101 / 9876543210 / kiran@example.com)
  const unauthCheck = reviewSvc.verifyOrderOwnershipAndEligibility({
    order: order1,
    productId: 'prod-avakaya',
    customerId: 'cust-hacker-999',
    customerMobile: '9999999999',
    customerEmail: 'attacker@evil.com',
    existingReviews: dbReviews,
  });
  assert.strictEqual(unauthCheck.eligible, false);
  assert.ok(unauthCheck.error.toLowerCase().includes('unauthorized'));

  // 2. Expired feedback token rejected
  const expiredReq = {
    id: 'fbr-exp',
    orderNumber: 'SSF-EXP',
    productId: 'prod-avakaya',
    uniqueToken: 'expired-token-123',
    requestStatus: 'sent',
    expiryDate: new Date(Date.now() - 86400000).toISOString(), // expired yesterday
  };
  const expCheck = reviewSvc.validateFeedbackToken(expiredReq, null);
  assert.strictEqual(expCheck.valid, false);
  assert.strictEqual(expCheck.reason, 'expired');

  // 3. Server-side rating validation (must be integer 1–5)
  assert.strictEqual(reviewSvc.validateReviewSubmission({ rating: 0, reviewTitle: 'Bad', reviewDescription: 'Too low rating value test', customerName: 'Test User' }).valid, false);
  assert.strictEqual(reviewSvc.validateReviewSubmission({ rating: 6, reviewTitle: 'Too High', reviewDescription: 'Too high rating value test', customerName: 'Test User' }).valid, false);
  assert.strictEqual(reviewSvc.validateReviewSubmission({ rating: 4.5, reviewTitle: 'Float', reviewDescription: 'Float rating value test', customerName: 'Test User' }).valid, false);

  // 4. XSS sanitization
  const xssAttempt = reviewSvc.validateReviewSubmission({
    rating: 5,
    reviewTitle: '<script>alert("xss")</script>Great Pickle',
    reviewDescription: '<img src=x onerror=alert(1)>Delicious traditional Andhra flavor and fresh aroma!',
    customerName: '<b>Padmasaikiran Vasili</b>',
  });
  assert.strictEqual(xssAttempt.valid, true);
  assert.strictEqual(xssAttempt.sanitizedTitle.includes('<script>'), false);
  assert.strictEqual(xssAttempt.sanitizedDescription.includes('onerror='), false);

  // 5. Privacy-conscious public customer name display
  assert.strictEqual(reviewSvc.formatPublicCustomerName('Padmasaikiran Vasili'), 'Padmasaikiran V.');
  assert.strictEqual(reviewSvc.formatPublicCustomerName('private.email@gmail.com'), 'Verified Customer');
  assert.strictEqual(reviewSvc.formatPublicCustomerName('+91 9876543210'), 'Verified Customer');
});

// ------------------------------------------------------------------------------
// BONUS: Sorting Verification (Recent, Highest, Lowest, Helpful)
// ------------------------------------------------------------------------------
runTest('Review Sorting: Most Recent, Highest Rating, Lowest Rating, Most Helpful', () => {
  const sampleRevs = [
    { id: 'a', rating: 3, helpfulCount: 2, createdAt: '2026-12-01T10:00:00Z' },
    { id: 'b', rating: 5, helpfulCount: 1, createdAt: '2026-12-10T10:00:00Z' },
    { id: 'c', rating: 1, helpfulCount: 15, createdAt: '2026-12-05T10:00:00Z' },
  ];
  assert.strictEqual(reviewSvc.sortReviews(sampleRevs, 'recent')[0].id, 'b');
  assert.strictEqual(reviewSvc.sortReviews(sampleRevs, 'highest')[0].id, 'b');
  assert.strictEqual(reviewSvc.sortReviews(sampleRevs, 'lowest')[0].id, 'c');
  assert.strictEqual(reviewSvc.sortReviews(sampleRevs, 'helpful')[0].id, 'c');
});

console.log('\n======================================================================');
console.log(`TEST SUMMARY: ${passedTests}/${totalTests} PASSED`);
console.log('======================================================================');

if (passedTests !== totalTests) {
  process.exit(1);
}
