// ============================================================
// Enterprise Unified Notification Service (Requirements 16, 17, 20, 23, 24, 29, 32)
// Coordinates Email & SMS, Deduplication Protection,
// Non-blocking Failure Handling
// ============================================================
import type { DbOrder, NotificationEvent, OrderRefundRecord, OrderItem, CustomerCancellationRequest } from '@/services/supabase';
import type { StoreSettings } from '@/hooks/useSettingsStore';
import { EmailService } from './emailService';
import { SmsService } from './smsService';
import { supabase, isSupabaseConfigured } from './supabase';

// In-memory deduplication cache: `${orderNumber}:${event}:${hash}` -> timestamp
const deduplicationCache = new Map<string, number>();
const DEDUPLICATION_WINDOW_MS = 10000; // 10 seconds

export const NotificationService = {
  /**
   * Checks and sets deduplication key to prevent repeated notifications on duplicate webhooks or quick clicks
   */
  isDuplicateEvent(orderNumber: string, event: NotificationEvent, signature = ''): boolean {
    const key = `${orderNumber}:${event}:${signature}`;
    const now = Date.now();
    const lastSent = deduplicationCache.get(key);

    if (lastSent && now - lastSent < DEDUPLICATION_WINDOW_MS) {
      return true;
    }

    deduplicationCache.set(key, now);
    // Cleanup old keys
    if (deduplicationCache.size > 500) {
      for (const [k, time] of deduplicationCache.entries()) {
        if (now - time > 60000) deduplicationCache.delete(k);
      }
    }

    return false;
  },

  /**
   * Notifies customer of Item Removal & Partial Refund via Email & SMS
   */
  async notifyItemRemoved({
    order,
    item,
    refundAmount,
    reason,
    settings,
  }: {
    order: DbOrder;
    item: OrderItem;
    refundAmount: number;
    reason: string;
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    if (this.isDuplicateEvent(order.order_number, 'ORDER_ITEM_REMOVED', item.product_id)) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    // 1. Email (non-blocking)
    try {
      const emailRes = await EmailService.sendOrderItemRemoved(order, item, refundAmount, reason, settings);
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Item removal email notice:', err);
    }

    // 2. SMS (non-blocking)
    try {
      const smsRes = await SmsService.sendOrderEventSms(
        'ORDER_ITEM_REMOVED',
        order,
        {
          productName: item.product_name_en,
          removalReason: reason,
          refundAmount,
          refundStatus: refundAmount > 0 ? 'Initiated' : 'N/A',
        },
        settings
      );
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Item removal SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Notifies customer of Full Order Cancellation via Email & SMS
   */
  async notifyOrderCancelled({
    order,
    reason,
    refundAmount,
    settings,
  }: {
    order: DbOrder;
    reason: string;
    refundAmount: number;
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    if (this.isDuplicateEvent(order.order_number, 'FULL_ORDER_CANCELLED', reason)) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    // 1. Email
    try {
      const emailRes = await EmailService.sendOrderCancellation(order, reason, refundAmount, settings);
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Order cancellation email notice:', err);
    }

    // 2. SMS
    try {
      const smsRes = await SmsService.sendOrderEventSms(
        'FULL_ORDER_CANCELLED',
        order,
        {
          cancellationReason: reason,
          refundAmount,
          refundStatus: refundAmount > 0 ? 'Initiated' : 'N/A',
        },
        settings
      );
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Order cancellation SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Notifies customer of Refund Milestone (Initiated / Completed / Failed)
   */
  async notifyRefundUpdate({
    order,
    refund,
    settings,
  }: {
    order: DbOrder;
    refund: OrderRefundRecord;
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    const event: NotificationEvent =
      refund.status === 'success'
        ? 'REFUND_COMPLETED'
        : refund.status === 'failed'
        ? 'REFUND_FAILED'
        : refund.type === 'full'
        ? 'FULL_REFUND_INITIATED'
        : 'PARTIAL_REFUND_INITIATED';

    if (this.isDuplicateEvent(order.order_number, event, refund.id)) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    // 1. Email
    try {
      const emailRes = await EmailService.sendRefundUpdate(order, refund, settings);
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Refund notification email notice:', err);
    }

    // 2. SMS
    try {
      const smsRes = await SmsService.sendOrderEventSms(
        event,
        order,
        {
          refundAmount: refund.amount,
          refundReason: refund.reason,
          refundId: refund.provider_refund_id || refund.id,
          refundStatus: refund.status,
        },
        settings
      );
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Refund notification SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Notifies customer of Courier Dispatch & Tracking ID
   */
  async notifyOrderDispatched({
    order,
    settings,
  }: {
    order: DbOrder;
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    if (this.isDuplicateEvent(order.order_number, 'ORDER_DISPATCHED', order.tracking_id || '')) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    try {
      const emailRes = await EmailService.sendOrderStatusUpdate(order, settings);
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Dispatch email notice:', err);
    }

    try {
      const smsRes = await SmsService.sendOrderEventSms('ORDER_DISPATCHED', order, {}, settings);
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Dispatch SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Notifies customer and admin when a customer cancellation request is filed
   */
  async notifyCancellationRequested({
    order,
    request,
    settings,
  }: {
    order: DbOrder;
    request: CustomerCancellationRequest;
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    if (this.isDuplicateEvent(order.order_number, 'CANCELLATION_REQUESTED', request.status)) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    try {
      const emailRes = await EmailService.sendCancellationRequested(order, request, settings);
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Cancellation request email notice:', err);
    }

    try {
      const smsRes = await SmsService.sendOrderEventSms(
        'CANCELLATION_REQUESTED',
        order,
        {
          refundAmount: request.estimated_refund_amount,
          refundReason: request.reason,
        },
        settings
      );
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Cancellation request SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Notifies customer when a customer cancellation request is rejected
   */
  async notifyCancellationRejected({
    order,
    request,
    settings,
  }: {
    order: DbOrder;
    request: CustomerCancellationRequest;
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    if (this.isDuplicateEvent(order.order_number, 'CANCELLATION_REJECTED', request.status)) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    try {
      const emailRes = await EmailService.sendCancellationRejected(order, request, settings);
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Cancellation rejected email notice:', err);
    }

    try {
      const smsRes = await SmsService.sendOrderEventSms(
        'CANCELLATION_REJECTED',
        order,
        {
          refundReason: request.rejection_reason || 'Order in dispatch process',
        },
        settings
      );
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Cancellation rejected SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Notifies customer when a Payment is added / received (Section 8)
   */
  async notifyPaymentReceived({
    order,
    payment,
    breakdown,
    settings,
  }: {
    order: DbOrder;
    payment: {
      amount: number;
      payment_method: string;
      reference?: string;
      payment_date?: string;
      notes?: string;
    };
    breakdown?: {
      adjustedOrderTotal: number;
      totalAmountReceived: number;
      balanceAmount: number;
      paymentStatus: string;
    };
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    const isFull = breakdown ? breakdown.paymentStatus === 'FULLY PAID' : false;
    const event: NotificationEvent = isFull ? 'FULLY_PAID' : 'PAYMENT_RECEIVED';

    if (this.isDuplicateEvent(order.order_number, event, payment.reference || String(payment.amount))) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    // 1. Email
    try {
      const emailRes = await EmailService.sendPaymentConfirmation(
        order,
        {
          amount: payment.amount,
          payment_method: payment.payment_method,
          reference: payment.reference,
          payment_date: payment.payment_date,
          notes: payment.notes,
          total_paid: breakdown?.totalAmountReceived,
          amount_due: breakdown?.balanceAmount,
          payment_status: breakdown?.paymentStatus,
        },
        settings
      );
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Payment confirmation email notice:', err);
    }

    // 2. SMS
    try {
      const totalAmt = breakdown?.adjustedOrderTotal ?? order.total;
      const totalPaid = breakdown?.totalAmountReceived ?? payment.amount;
      const balance = breakdown?.balanceAmount ?? Math.max(0, totalAmt - totalPaid);

      const smsRes = await SmsService.sendOrderEventSms(
        event,
        order,
        {
          paymentAmount: payment.amount,
          totalAmount: totalAmt,
          totalPaid,
          balanceAmount: balance,
        },
        settings
      );
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Payment confirmation SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Notifies customer when a Refund is processed (Section 8)
   */
  async notifyRefundProcessed({
    order,
    refund,
    settings,
  }: {
    order: DbOrder;
    refund: OrderRefundRecord;
    settings: StoreSettings;
  }): Promise<{ emailSent: boolean; smsSent: boolean }> {
    if (this.isDuplicateEvent(order.order_number, 'REFUND_PROCESSED', refund.id)) {
      return { emailSent: false, smsSent: false };
    }

    let emailSent = false;
    let smsSent = false;

    // 1. Email
    try {
      const emailRes = await EmailService.sendRefundUpdate(order, refund, settings);
      emailSent = emailRes.success;
    } catch (err) {
      console.warn('Refund notification email notice:', err);
    }

    // 2. SMS
    try {
      const smsRes = await SmsService.sendOrderEventSms(
        'REFUND_PROCESSED',
        order,
        {
          refundAmount: refund.amount,
          refundReference: refund.provider_refund_id || refund.id,
          refundReason: refund.reason,
        },
        settings
      );
      smsSent = smsRes.success;
    } catch (err) {
      console.warn('Refund notification SMS notice:', err);
    }

    return { emailSent, smsSent };
  },

  /**
   * Dispatches automated post-order product feedback request across Email, SMS, and WhatsApp.
   */
  async notifyProductFeedbackRequest({
    order,
    productId,
    productName,
    productImage,
    feedbackUrl,
    expiryDate,
    settings,
  }: {
    order: DbOrder;
    productId: string;
    productName: string;
    productImage?: string | null;
    feedbackUrl: string;
    expiryDate: string;
    settings: StoreSettings;
  }): Promise<{
    emailSent: boolean;
    smsSent: boolean;
    whatsappSent: boolean;
    channelsSent: Array<'email' | 'sms' | 'whatsapp'>;
  }> {
    if (this.isDuplicateEvent(order.order_number, 'FEEDBACK_REQUEST', productId)) {
      return { emailSent: false, smsSent: false, whatsappSent: false, channelsSent: [] };
    }

    let emailSent = false;
    let smsSent = false;
    let whatsappSent = false;
    const channelsSent: Array<'email' | 'sms' | 'whatsapp'> = [];

    // 1. Email Channel
    if (order.customer_email) {
      try {
        const emailRes = await EmailService.sendFeedbackRequest({
          to: order.customer_email,
          customerName: order.customer_name || 'Valued Customer',
          orderNumber: order.order_number,
          productName,
          productImage,
          feedbackUrl,
          expiryDate,
          settings,
        });
        emailSent = emailRes.success;
        if (emailSent) channelsSent.push('email');
      } catch (err) {
        console.warn('Feedback request email notice:', err);
      }
    }

    // 2. SMS Channel (if enabled in Admin SMS settings)
    try {
      if (settings.sms?.enabled) {
        const smsRes = await SmsService.sendOrderEventSms(
          'FEEDBACK_REQUEST',
          order,
          {
            productName,
            feedbackUrl,
          },
          settings
        );
        smsSent = smsRes.success;
        if (smsSent) channelsSent.push('sms');
      }
    } catch (err) {
      console.warn('Feedback request SMS notice:', err);
    }

    // 3. WhatsApp Channel (via existing whatsapp-notification Supabase Edge Function if available)
    const whatsappPhone = order.customer_whatsapp || order.customer_mobile;
    if (whatsappPhone && isSupabaseConfigured()) {
      try {
        const brand = settings.businessName || 'Sudha Swagruha Foods';
        const message =
          `Thank you for shopping with ${brand}!\n\n` +
          `We hope you enjoy your purchase of *${productName}* (Order #${order.order_number}).\n\n` +
          `Please share your experience and help other customers make better purchasing decisions.\n\n` +
          `Rate Your Product here: ${feedbackUrl}`;

        const { data, error } = await supabase.functions.invoke('whatsapp-notification', {
          body: { phone: whatsappPhone, message },
        });
        if (!error && data?.success) {
          whatsappSent = true;
          channelsSent.push('whatsapp');
        }
      } catch (err) {
        console.warn('Feedback request WhatsApp notice:', err);
      }
    }

    return { emailSent, smsSent, whatsappSent, channelsSent };
  },
};

