'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  RefreshCw,
  Store,
  CreditCard,
  Tag,
  LogOut,
  ChevronRight,
  CircleHelp,
  FileBarChart,
  Users,
  Wrench,
  FileText,
  ScrollText,
  QrCode,
} from 'lucide-react';
import { ChangePasswordCard } from '@/components/portal/change-password-card';
import { ShopPageHeader } from '@/components/clear/shop-page-header';
import { CardSkeleton } from '@/components/shared/loading-skeleton';

/**
 * /shop/settings — website & account settings.
 *
 * IA restructure: the shop-management tabs that used to live here
 * (Profile, Business Hours, Payment, UPI QR, Shop QR) moved to
 * /shop/shop-profile ("Shop profile" in the left sidebar), which now
 * holds ALL shop options as one vertically-editable page. What remains
 * here is the account/website side of the portal:
 *
 *   1. Security — change password (ChangePasswordCard).
 *   2. Portal preferences — the two device-local ordering switches
 *      (localStorage keys unchanged: printshop:manual-phone-printing,
 *      printshop:hold-unpaid-orders).
 *   3. More — the mobile overflow menu. The bottom tab bar's "More" tab
 *      lands on this page, so the menu lives here (mobile has no
 *      sidebar); it now links to Shop profile too.
 *   4. Account & session — the signed-in email + sign out.
 *
 * Deep links: #security scrolls to the security card. The old hashes
 * for the moved sections (#profile, #hours, #payment, #upi-qr,
 * #shop-qr, #qr, #location) redirect to /shop/shop-profile#… so every
 * existing link keeps landing on the right content.
 */

interface ShopInfo {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  subscriptionTier: string;
}

export default function ShopSettingsPage() {
  const api = useApiClient();
  const router = useRouter();
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Settings · Printelyx';
  }, []);

  // Spec screen 30 ordering-rules toggles. There are NO server fields
  // for these (no "manual printing from phones" / "hold unpaid orders"
  // columns on the shop, and PATCH /api/v1/shops/me does not accept
  // them), so they persist on this device only (localStorage) and say
  // so. Default ON, matching the PDF (all toggles shown ON).
  const [manualPhonePrinting, setManualPhonePrinting] = useState(true);
  const [holdUnpaid, setHoldUnpaid] = useState(true);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const m = window.localStorage.getItem('printshop:manual-phone-printing');
    if (m !== null) setManualPhonePrinting(m === '1');
    const h = window.localStorage.getItem('printshop:hold-unpaid-orders');
    if (h !== null) setHoldUnpaid(h === '1');
  }, []);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem('printshop:manual-phone-printing', manualPhonePrinting ? '1' : '0');
  }, [manualPhonePrinting]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem('printshop:hold-unpaid-orders', holdUnpaid ? '1' : '0');
  }, [holdUnpaid]);

  // ── Deep-link support ────────────────────────────────────────────────
  // #security opens on the security card (scrolled into view once the
  // page settles). The hashes that used to select the shop-management
  // tabs now point at /shop/shop-profile sections — redirect there so
  // old links (setup checklist, bookmarks) keep working.
  const [hashSection, setHashSection] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = window.location.hash.replace(/^#/, '').toLowerCase();
    if (!raw) return;
    if (raw === 'security') {
      setHashSection('security');
      return;
    }
    // Sections that moved to /shop/shop-profile (same alias map the
    // shop-profile page uses — #qr is the shop-ordering QR).
    const moved: Record<string, string> = {
      profile: 'profile',
      hours: 'hours',
      payment: 'payment',
      'upi-qr': 'upi-qr',
      'shop-qr': 'shop-qr',
      qr: 'shop-qr',
      location: 'location',
    };
    const mapped = moved[raw];
    if (mapped) router.replace(`/shop/shop-profile#${mapped}`);
    // Unknown hashes are ignored — the page just opens at the top,
    // exactly the old behavior for unknown tab hashes.
  }, [router]);
  useEffect(() => {
    if (!hashSection || loading) return;
    const el = document.getElementById(hashSection);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setHashSection(null);
  }, [hashSection, loading]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const shopR = await api.request<{ data?: ShopInfo }>('GET', '/api/v1/shops/me');
      if (shopR.status === 200 && shopR.data?.data) {
        setShop(shopR.data.data);
      } else if (shopR.status === 401) {
        setError('Session expired. Please log in again.');
      } else {
        setError('Could not load shop info.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  // ── Render ──
  if (loading) {
    return (
      <div className="space-y-6">
        <ShopPageHeader
          title="Settings"
          description="Website & account settings for your Printelyx portal."
        />
        <div className="space-y-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  if (error && !shop) {
    return (
      <div className="space-y-6">
        <ShopPageHeader
          title="Settings"
          description="Website & account settings for your Printelyx portal."
        />
        <Card className="border-danger/30 bg-danger-soft">
          <CardHeader>
            <CardTitle className="text-base text-danger">Couldn't load settings</CardTitle>
            <CardDescription className="text-danger">{error}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => void load()} variant="outline" size="sm" className="min-h-[44px] gap-1.5">
              <RefreshCw className="size-4" /> Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <ShopPageHeader
        title="Settings"
        description="Website & account settings — security, portal preferences and your session. Shop details (identity, location, hours, payment, QR codes) live in Shop profile."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} className="min-h-[44px] gap-1.5">
            <RefreshCw className="size-4" /> Reload
          </Button>
        }
      />

      {error && (
        <Card className="border-warning/30 bg-warning-soft">
          <CardContent className="p-4 text-sm text-warning-foreground" role="status">
            <span aria-hidden="true">⚠ </span>
            {error}
          </CardContent>
        </Card>
      )}

      {/* ── Security (H16) — change password + account security ── */}
      <section id="security" className="scroll-mt-24">
        <ChangePasswordCard />
      </section>

      {/* ── Portal preferences (spec screen 30) ──
          Device-local ordering switches — same localStorage keys as
          before the restructure. */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Tag className="size-4 text-brand" aria-hidden="true" /> Portal preferences
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            How the portal handles orders on this device. These switches are saved on
            this device only — there is no server setting for them yet, so
            they do not change how the website treats orders.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex min-h-[48px] items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">Manual printing from phones</p>
              <p className="text-xs text-muted-foreground">
                Let the shop print phone orders by hand instead of auto-dispatch.
              </p>
            </div>
            <Switch
              checked={manualPhonePrinting}
              onCheckedChange={setManualPhonePrinting}
              aria-label="Manual printing from phones"
            />
          </div>
          <div className="flex min-h-[48px] items-center justify-between gap-3 border-t pt-4">
            <div>
              <p className="text-sm font-medium">Hold unpaid orders</p>
              <p className="text-xs text-muted-foreground">
                Keep unpaid orders on hold instead of queueing them for print.
              </p>
            </div>
            <Switch
              checked={holdUnpaid}
              onCheckedChange={setHoldUnpaid}
              aria-label="Hold unpaid orders"
            />
          </div>
        </CardContent>
      </Card>

      {/* ── More (spec screen 34) — the mobile overflow menu, as a card.
          The bottom tab bar's "More" tab lands on this page, so the menu
          lives here. Audit log has no shopkeeper API (only the admin
          /api/v1/admin/audit exists), so it is honestly marked coming soon. */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Store className="size-4 text-brand" aria-hidden="true" /> More
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Shop profile, pricing, reports, customers, walk-ins, QR, billing and help.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <ul>
            {[
              { href: '/shop/shop-profile', label: 'Shop profile', icon: <Store className="size-4" aria-hidden="true" /> },
              { href: '/shop/services', label: 'Pricing', icon: <Wrench className="size-4" aria-hidden="true" /> },
              { href: '/shop/reports', label: 'Reports', icon: <FileBarChart className="size-4" aria-hidden="true" /> },
              { href: '/shop/customers', label: 'Customers', icon: <Users className="size-4" aria-hidden="true" /> },
              { href: '/shop/walk-in', label: 'Print a file', icon: <FileText className="size-4" aria-hidden="true" /> },
              { href: '/shop/qr-poster', label: 'QR poster', icon: <QrCode className="size-4" aria-hidden="true" /> },
              { href: '/shop/billing', label: 'Billing', icon: <CreditCard className="size-4" aria-hidden="true" /> },
              { href: '/help', label: 'Help', icon: <CircleHelp className="size-4" aria-hidden="true" /> },
            ].map((item) => (
              <li key={item.href} className="border-b last:border-b-0">
                <Link
                  href={item.href}
                  className="flex min-h-[48px] items-center gap-3 px-4 py-2 text-sm font-medium hover:bg-muted"
                >
                  <span className="text-muted-foreground">{item.icon}</span>
                  <span className="flex-1">{item.label}</span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
            <li className="flex min-h-[48px] items-center gap-3 px-4 py-2 text-sm">
              <span className="text-muted-foreground">
                <ScrollText className="size-4" aria-hidden="true" />
              </span>
              <span className="flex-1">
                Audit log
                <span className="block text-xs text-muted-foreground">
                  Coming soon — no shopkeeper audit API exists yet.
                </span>
              </span>
              <Badge variant="outline">Soon</Badge>
            </li>
          </ul>
        </CardContent>
      </Card>

      {/* ── Account & session (the Clear shell's sidebar sign-out lives
          on desktop only — this card is the universal one) ── */}
      <Card className="bg-surface">
        <CardContent className="flex items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-sm font-medium">Account & session</p>
            <p className="text-xs text-muted-foreground truncate">
              Signed in as {api.email ?? shop?.name ?? 'shop owner'}
              {shop?.name ? ` · ${shop.name}` : ''}.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="min-h-[44px] gap-1.5"
            onClick={async () => {
              await api.logout();
              router.push('/shop/login');
            }}
          >
            <LogOut className="size-4" aria-hidden="true" /> Sign out
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
