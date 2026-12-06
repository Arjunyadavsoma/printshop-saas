// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { activeConsumerTab } from './consumer-tab-bar';
import { activeShopBottomTab } from './shop-shell';

/**
 * Bottom-nav active-state contracts (design-consistency workstream).
 *
 * Consumer tab bar: every consumer route maps to exactly one of the five
 * tabs, so the bar never shows no active destination — tracking and order
 * pages count as Orders (the Dec 2026 app-screen redesign lights up the
 * Orders tab on /o/* and /track, matching the Track-order reference screen),
 * shop pages fall back to Home, unknown public paths fall back to Home.
 *
 * Shopkeeper tab bar: the four dedicated tabs match their own section
 * (prefix match, so /shop/orders/123 still lights up Orders); every
 * other /shop/* page falls under "more", so the bar never shows no
 * active destination inside the portal.
 */
describe('activeConsumerTab', () => {
  it('maps the five tab roots', () => {
    expect(activeConsumerTab('/')).toBe('home');
    expect(activeConsumerTab('/find-a-shop')).toBe('shops');
    expect(activeConsumerTab('/scan')).toBe('scan');
    expect(activeConsumerTab('/orders')).toBe('orders');
    expect(activeConsumerTab('/profile')).toBe('account');
  });

  it('counts tracking + order pages as Orders', () => {
    expect(activeConsumerTab('/o/KJDNYN')).toBe('orders');
    expect(activeConsumerTab('/track')).toBe('orders');
    expect(activeConsumerTab('/track?token=KJDNYN')).toBe('orders');
    expect(activeConsumerTab('/s/arjun-print-hub')).toBe('home');
  });

  it('falls back to Home for unknown / null paths', () => {
    expect(activeConsumerTab('/about')).toBe('home');
    expect(activeConsumerTab('/pricing')).toBe('home');
    expect(activeConsumerTab(null)).toBe('home');
  });
});

describe('activeShopBottomTab', () => {
  it('maps the four dedicated tabs, including detail pages', () => {
    expect(activeShopBottomTab('/shop/dashboard')).toBe('/shop/dashboard');
    expect(activeShopBottomTab('/shop/orders')).toBe('/shop/orders');
    expect(activeShopBottomTab('/shop/orders/abc123')).toBe('/shop/orders');
    expect(activeShopBottomTab('/shop/payments')).toBe('/shop/payments');
    expect(activeShopBottomTab('/shop/devices')).toBe('/shop/devices');
  });

  it('falls back to "more" for every other shop page', () => {
    for (const p of [
      '/shop/customers',
      '/shop/services',
      '/shop/reports',
      '/shop/staff',
      '/shop/billing',
      '/shop/payment-verification',
      '/shop/print-jobs',
      '/shop/walk-in',
      '/shop/setup',
      '/shop/qr-poster',
      '/shop/settings',
      '/shop/settings#profile',
    ]) {
      expect(activeShopBottomTab(p)).toBe('more');
    }
  });

  it('returns null outside the shop portal', () => {
    expect(activeShopBottomTab('/')).toBeNull();
    expect(activeShopBottomTab('/admin')).toBeNull();
    expect(activeShopBottomTab('/profile')).toBeNull();
  });
});
