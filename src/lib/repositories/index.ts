export { BaseRepository } from './base.repository';
export { ShopRepository } from './shop.repository';
export { UserRepository } from './user.repository';
export { CustomerAccountRepository } from './customer-account.repository';
export { OrderRepository } from './order.repository';
export { FileRepository } from './file.repository';
export { AuditLogRepository } from './audit-log.repository';
export { PrintJobRepository } from './print-job.repository';
export { PrintAgentRepository } from './print-agent.repository';
export { PlatformSettingRepository } from './platform-setting.repository';
export type { PlatformSettingRow } from './platform-setting.repository';

// Product build (docs/DATA-MODEL.md): printers, pricing, direct payments,
// timeline events, notifications.
export {
  PrinterRepository,
  PriceRuleRepository,
  AddonRepository,
  PaymentRepository,
  OrderEventRepository,
  NotificationRepository,
  productRepos,
} from './product.repository';
export type {
  PrinterRow,
  PriceRuleRow,
  AddonRow,
  PaymentRow,
  OrderEventRow,
  NotificationRow,
} from './product.repository';

// Subscription catalogue (Phase E) — the class lives with the subscription
// domain (src/lib/subscriptions/*) per the roadmap; the SINGLETON is
// registered here so every route resolves the same lazy-adapter instance
// (tests re-route it via setContainerForTesting like every other repo).
export { PlanCatalogueRepository } from '@/lib/subscriptions/catalogue.repository';
export type { PlanRow, PlanVersionRow, PlanPriceRow, PriceInput } from '@/lib/subscriptions/catalogue.repository';
export { PromotionsRepository } from '@/lib/subscriptions/promotions.repository';
export type {
  CampaignRow,
  CouponRow,
  CouponRedemptionRow,
  ShopContractRow,
  PriceQuoteSnapshotRow,
} from '@/lib/subscriptions/promotions.repository';
export { SubscriptionBillingRepository } from '@/lib/subscriptions/billing/subscription.repository';
export type {
  ShopSubscriptionRow,
  SubscriptionPaymentRow,
  SubscriptionWebhookEventRow,
  SubscriptionInvoiceRow,
} from '@/lib/subscriptions/billing/subscription.repository';

import { ShopRepository } from './shop.repository';
import { UserRepository } from './user.repository';
import { CustomerAccountRepository } from './customer-account.repository';
import { OrderRepository } from './order.repository';
import { FileRepository } from './file.repository';
import { AuditLogRepository } from './audit-log.repository';
import { SupportTicketRepository } from './support.repository';
import { PrintJobRepository } from './print-job.repository';
import { PrintAgentRepository } from './print-agent.repository';
import { PlatformSettingRepository } from './platform-setting.repository';
import { productRepos } from './product.repository';
import { PlanCatalogueRepository } from '@/lib/subscriptions/catalogue.repository';
import { PromotionsRepository } from '@/lib/subscriptions/promotions.repository';
import { SubscriptionBillingRepository } from '@/lib/subscriptions/billing/subscription.repository';

/** Lazy singleton repos — one per table. Routes import these. The adapter is
 *  resolved lazily from the container on each call, so setContainerForTesting
 *  (in tests) re-routes these to an in-memory db. */
export const repos = {
  shops: new ShopRepository('shop'),
  users: new UserRepository('user'),
  customerAccounts: new CustomerAccountRepository('customerAccount'),
  orders: new OrderRepository('order'),
  files: new FileRepository('printFile'),
  audit: new AuditLogRepository('auditLog'),
  supportTickets: new SupportTicketRepository('supportTicket'),
  printJobs: new PrintJobRepository('printJob'),
  printAgents: new PrintAgentRepository('printAgent'),
  // Platform settings stub (Phase D.5) — key-value feature flags.
  platformSettings: new PlatformSettingRepository(),
  // Subscription catalogue (Phase E): Plan / PlanVersion / PlanPrice.
  plans: new PlanCatalogueRepository(),
  // Pricing & promotions (Phase F): campaigns, coupons, redemptions,
  // shop contracts, price-quote snapshots (single lazy-adapter instance,
  // same pattern as plans).
  promotions: new PromotionsRepository(),
  // Billing lifecycle (Phase G): ShopSubscription, SubscriptionPayment,
  // SubscriptionWebhookEvent, SubscriptionInvoice + the invoice counter
  // (single lazy-adapter instance, same pattern as plans/promotions).
  subscriptions: new SubscriptionBillingRepository(),
  ...productRepos,
};
