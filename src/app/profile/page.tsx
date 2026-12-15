'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ConsumerPage } from '@/components/clear/consumer-page';
import { TintedButton } from '@/components/clear/button';
import { StatusPill } from '@/components/clear/status-pill';
import { GoogleMark } from '@/components/clear/provider-marks';
import { useApiClient } from '@/components/portal/use-api-client';
import { mapToPill, statusLabel } from '@/lib/customer/order-status-mapping';
import { formatINRFromPaise } from '@platform/utils';
import {
  CustomerGoogleButton,
  CustomerSessionSync,
  CustomerSignOutButton,
} from './clerk-customer-signin';

/**
 * /profile — "Profile" consumer tab.
 *
 * Customers sign in with Google (Clerk) — the same sign-in shopkeepers
 * use, but minting a separate customer identity (see
 * `clerk-customer-signin.tsx`). Google sign-in IS the signup: the
 * customer account is created on first sign-in. Guest ordering is
 * untouched — you don't need an account to print, and signing in never
 * gates an order.
 *
 * What a signed-in customer gets here:
 *   - identity card: name/email, how the account is signed in
 *     (Google-linked vs email+password — `googleLinked` from
 *     GET /api/v1/customer/me), member-since date;
 *   - editable name/phone (PATCH /api/v1/customer/me), prefilled at
 *     checkout;
 *   - recent order history (GET /api/v1/customer/orders?limit=5) with
 *     the same StatusPill language as the tracking page, linking to
 *     /o/[token] and to the full list at /orders;
 *   - sign-out (clears both the Clerk session and the app JWT).
 *
 * No new endpoints: everything on this page reads the two existing
 * customer APIs. Shared consumer shell (ConsumerPage).
 */
const cardClass = 'rounded-[22px] border border-[var(--hairline)] bg-[var(--surface)] px-4 py-1';
const cardPadClass = 'rounded-[22px] border border-[var(--hairline)] bg-[var(--surface)] p-4';

const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

type CustomerProfile = {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  googleLinked?: boolean;
  hasPassword?: boolean;
  createdAt?: string;
};

type AccountOrder = {
  token: string;
  orderNumber: string | null;
  shopName: string | null;
  status: string;
  totalAmountPaise: number;
  placedAt: string;
};

function formatMemberSince(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatPlacedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ProfilePage() {
  const api = useApiClient();
  const signedInAsCustomer = Boolean(api.ready && api.token && api.role === 'customer');
  const signedInAsShopkeeper = Boolean(api.ready && api.token && api.role && api.role !== 'customer');

  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [recentOrders, setRecentOrders] = useState<AccountOrder[] | null>(null);
  const [ordersError, setOrdersError] = useState(false);

  useEffect(() => {
    if (!signedInAsCustomer) return;
    let cancelled = false;
    setProfileLoading(true);
    void (async () => {
      try {
        const r = await api.request<{ data?: CustomerProfile; error?: { message?: string } }>(
          'GET',
          '/api/v1/customer/me',
        );
        if (cancelled) return;
        if (r.status === 200 && r.data?.data) {
          setProfile(r.data.data);
          setName(r.data.data.name ?? '');
          setPhone(r.data.data.phone ?? '');
        } else {
          setProfileError(r.data?.error?.message ?? 'Could not load your profile.');
        }
      } catch (cause) {
        if (!cancelled) setProfileError(cause instanceof Error ? cause.message : 'Network error');
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedInAsCustomer, api]);

  useEffect(() => {
    if (!signedInAsCustomer) {
      setRecentOrders(null);
      setOrdersError(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const r = await api.request<{ data?: { orders?: AccountOrder[] }; error?: { message?: string } }>(
          'GET',
          '/api/v1/customer/orders?limit=5',
        );
        if (!cancelled && r.status === 200 && r.data?.data) {
          setRecentOrders(r.data.data.orders ?? []);
        } else if (!cancelled) {
          setOrdersError(true);
          setRecentOrders([]);
        }
      } catch {
        // Order history is a bonus on top of the profile — a failed fetch
        // leaves the profile usable and the page links to /orders instead.
        if (!cancelled) {
          setOrdersError(true);
          setRecentOrders([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedInAsCustomer, api]);

  const saveProfile = async () => {
    setSaving(true);
    setSaved(false);
    setProfileError(null);
    try {
      const r = await api.request<{ data?: CustomerProfile; error?: { message?: string } }>(
        'PATCH',
        '/api/v1/customer/me',
        { body: { name: name.trim() || null, phone: phone.trim() || null } },
      );
      if (r.status !== 200 || !r.data?.data) {
        setProfileError(r.data?.error?.message ?? 'Could not save your details.');
        return;
      }
      setProfile(r.data.data);
      setSaved(true);
    } catch (cause) {
      setProfileError(cause instanceof Error ? cause.message : 'Network error');
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async () => {
    setPasswordError(null);
    setPasswordChanged(false);
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    setChangingPassword(true);
    try {
      const r = await api.request<{ data?: { changed?: boolean }; error?: { message?: string } }>(
        'POST',
        '/api/v1/customer/password',
        { body: { oldPassword, newPassword } },
      );
      if (r.status !== 200 || !r.data?.data?.changed) {
        setPasswordError(r.data?.error?.message ?? 'Could not change your password.');
        return;
      }
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordChanged(true);
      setProfile((prev) => (prev ? { ...prev, hasPassword: true } : prev));
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : 'Network error');
    } finally {
      setChangingPassword(false);
    }
  };

  const email = profile?.email ?? api.email ?? '';
  const displayName = profile?.name ?? '';
  const initial = (displayName.trim().charAt(0) || email.trim().charAt(0) || '?').toUpperCase();
  const memberSince = formatMemberSince(profile?.createdAt);

  return (
    <ConsumerPage>
      <h1 className="type-hero">Profile</h1>
      <p className="type-sub mt-2">Your account, orders and shops in one place.</p>

      {!api.ready ? (
        <div className={`${cardPadClass} mt-6`} role="status" aria-label="Loading your profile">
          <div className="flex items-center gap-3">
            <div className="size-12 shrink-0 animate-pulse rounded-full bg-[var(--surface-muted)]" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2" aria-hidden="true">
              <div className="h-4 w-2/5 animate-pulse rounded bg-[var(--surface-muted)]" />
              <div className="h-3 w-3/5 animate-pulse rounded bg-[var(--surface-muted)]" />
            </div>
          </div>
          <div className="mt-4 h-3 w-full animate-pulse rounded bg-[var(--surface-muted)]" aria-hidden="true" />
          <div className="mt-2 h-3 w-4/5 animate-pulse rounded bg-[var(--surface-muted)]" aria-hidden="true" />
        </div>
      ) : signedInAsCustomer ? (
        <>
          <div className={`${cardPadClass} mt-6`}>
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent-tint)] text-lg font-bold text-[var(--accent-tint-text)]"
              >
                {initial}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-semibold text-[var(--label)]">
                  {displayName || 'Your account'}
                </p>
                <p className="truncate text-sm text-[var(--label-2)]">{email}</p>
                {memberSince && (
                  <p className="mt-0.5 text-sm text-[var(--label-2)]">Member since {memberSince}</p>
                )}
              </div>
            </div>

            {/* Account linking state — Google-linked vs email sign-in. */}
            {profileLoading ? (
              <div className="mt-4 h-8 w-44 animate-pulse rounded-full bg-[var(--surface-muted)]" aria-hidden="true" />
            ) : profile?.googleLinked ? (
              <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--label)]">
                <GoogleMark /> Signed in with Google
              </p>
            ) : (
              <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--label)]">
                Signed in with email
              </p>
            )}
            <p className="mt-3 text-sm text-[var(--label-2)]">
              Your name and phone are prefilled at checkout, so you don&apos;t have to type them every time.
            </p>
            <label className="mt-4 block text-sm font-semibold text-[var(--label)]">
              Name
              <input
                type="text"
                value={name}
                maxLength={120}
                disabled={profileLoading || saving}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="mt-1.5 block w-full rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2.5 text-sm font-normal text-[var(--label)] outline-none focus:border-[var(--accent)] disabled:opacity-50"
              />
            </label>
            <label className="mt-3 block text-sm font-semibold text-[var(--label)]">
              Phone
              <input
                type="tel"
                inputMode="numeric"
                value={phone}
                maxLength={10}
                disabled={profileLoading || saving}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                placeholder="10-digit mobile number"
                className="mt-1.5 block w-full rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2.5 text-sm font-normal text-[var(--label)] outline-none focus:border-[var(--accent)] disabled:opacity-50"
              />
            </label>
            {profileError && (
              <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{profileError}</p>
            )}
            {saved && (
              <p className="mt-3 text-sm text-[var(--label-2)]">Saved.</p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <TintedButton type="button" size="compact" disabled={saving || profileLoading} onClick={() => void saveProfile()}>
                {saving ? 'Saving…' : 'Save details'}
              </TintedButton>
              {clerkEnabled && <CustomerSignOutButton />}
              {!clerkEnabled && (
                /* Email-password customers (the 2026-12-07 account-separation
                   path) need a sign-out too — CustomerSignOutButton only
                   renders under Clerk, and without this an email customer
                   could never end their session. */
                <TintedButton
                  type="button"
                  size="compact"
                  onClick={() => {
                    // Await the server-side refresh-token revocation before
                    // navigating (a bare void + immediate navigation could
                    // cancel the in-flight request). Same pattern as
                    // CustomerSignOutButton, minus the Clerk call.
                    void api.logout().finally(() => {
                      window.location.href = '/profile';
                    });
                  }}
                >
                  Sign out
                </TintedButton>
              )}
            </div>
          </div>


          {/* Change / set password — customer twin of shop settings. */}
          <div className={`${cardPadClass} mt-4`}>
            <p className="text-base font-semibold text-[var(--label)]">
              {profile?.hasPassword ? 'Change password' : 'Set a password'}
            </p>
            <small className="mt-0.5 block text-sm text-[var(--label-2)]">
              {profile?.hasPassword
                ? 'Enter your current password, then choose a new one. Other devices will be signed out.'
                : 'Add a password so you can also sign in with your email, not only Google.'}
            </small>
            {profile?.hasPassword && (
              <label className="mt-4 block text-sm font-semibold text-[var(--label)]">
                Current password
                <input type="password" autoComplete="current-password" value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  className="mt-1.5 block w-full rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2.5 text-sm font-normal text-[var(--label)] outline-none focus:border-[var(--accent)]" />
              </label>
            )}
            <label className="mt-3 block text-sm font-semibold text-[var(--label)]">
              New password
              <input type="password" autoComplete="new-password" value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)} placeholder="At least 8 characters"
                className="mt-1.5 block w-full rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2.5 text-sm font-normal text-[var(--label)] outline-none focus:border-[var(--accent)]" />
            </label>
            <label className="mt-3 block text-sm font-semibold text-[var(--label)]">
              Confirm new password
              <input type="password" autoComplete="new-password" value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5 block w-full rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2.5 text-sm font-normal text-[var(--label)] outline-none focus:border-[var(--accent)]" />
            </label>
            {passwordError && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{passwordError}</p>}
            {passwordChanged && <p className="mt-3 text-sm text-[var(--label-2)]">Password updated.</p>}
            <div className="mt-4">
              <TintedButton type="button" size="compact" disabled={changingPassword} onClick={() => void changePassword()}>
                {changingPassword ? 'Updating…' : profile?.hasPassword ? 'Change password' : 'Set password'}
              </TintedButton>
            </div>
          </div>

          {/* Recent order history — same StatusPill language as tracking. */}
          <div className={`${cardClass} mt-4`}>
            <div className="r"><span>Recent orders<small>Your latest orders, on any device.</small></span></div>
            {recentOrders === null ? (
              <div className="r" role="status" aria-label="Loading your recent orders">
                <span className="text-[var(--label-2)]">Loading your orders…</span>
              </div>
            ) : recentOrders.length === 0 ? (
              <div className="r">
                <span>
                  {ordersError ? 'Could not load recent orders' : 'No orders yet'}
                  <small>
                    {ordersError
                      ? 'Your full order list is still available on the orders page.'
                      : 'Orders you place while signed in will show up here.'}
                  </small>
                </span>
              </div>
            ) : (
              recentOrders.map((o) => (
                <div key={o.token} className="r">
                  <Link href={`/o/${o.token}`} className="min-w-0 flex-1">
                    <span>
                      {o.orderNumber ? `Order ${o.orderNumber}` : o.shopName}
                      <small>
                        {o.shopName}
                        {o.totalAmountPaise != null ? ` · ${formatINRFromPaise(o.totalAmountPaise)}` : ''}
                        {formatPlacedAt(o.placedAt) ? ` · ${formatPlacedAt(o.placedAt)}` : ''}
                      </small>
                    </span>
                  </Link>
                  <span className="v">
                    <StatusPill status={mapToPill(o.status)} label={statusLabel(o.status)} />
                  </span>
                </div>
              ))
            )}
            <Link href="/orders" className="r"><span>View all orders</span><span className="v">›</span></Link>
          </div>
        </>
      ) : signedInAsShopkeeper ? (
        <div className={`${cardPadClass} mt-6`}>
          <p className="text-base font-semibold text-[var(--label)]">Signed in as a shopkeeper</p>
          <small className="mt-0.5 block text-sm text-[var(--label-2)]">{api.email ?? ''}</small>
          <p className="mt-3 text-sm text-[var(--label-2)]">
            This browser is signed in to a shop account. Customer sign-in is separate — your shop orders and your personal print orders live under different accounts, even with the same Google account.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/shop/dashboard" className="flex min-h-[48px] items-center justify-center rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white">
              Go to shop dashboard
            </Link>
          </div>
        </div>
      ) : (
        <div className={`${cardPadClass} mt-6`}>
          <p className="text-base font-semibold text-[var(--label)]">Sign in to your customer account</p>
          <small className="mt-0.5 block text-sm text-[var(--label-2)]">Keep your orders in one place across devices.</small>
          <p className="mt-3 text-sm text-[var(--label-2)]">
            Signing in keeps your orders in one place across devices and prefills your details at checkout. You don&apos;t need an account to print — every order you place is saved on this device and tracked with its own link.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            {clerkEnabled ? (
              <>
                <CustomerGoogleButton />
                <CustomerSessionSync />
              </>
            ) : (
              /* Email sign-in path (2026-12-07 account separation): with
                 Clerk unconfigured the signed-out profile previously showed
                 a dead end ("Google sign-in isn't set up"). Customers can
                 always sign in (or create an account) with email + password
                 via the consumer auth pages. */
              <Link
                href="/auth/login"
                className="flex min-h-[48px] items-center justify-center rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white"
              >
                Sign in with email
              </Link>
            )}
            <Link
              href="/auth/signup"
              className="flex min-h-[48px] items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-6 text-sm font-semibold text-[var(--label)]"
            >
              Create a customer account
            </Link>
          </div>
        </div>
      )}

      <div className={`${cardClass} mt-4`}>
        <div className="r"><span>Your activity<small>Orders and shops you&apos;ve used.</small></span></div>
        <Link href="/orders" className="r"><span>Your orders</span><span className="v">›</span></Link>
        <Link href="/find-a-shop" className="r"><span>Shops near you</span><span className="v">›</span></Link>
      </div>

      <div className={`${cardClass} mt-4`}>
        <div className="r"><span>For shopkeepers<small>You run a shop? This is your sign-in.</small></span></div>
        <Link href="/shop/login" className="r"><span>Shopkeeper login</span><span className="v">›</span></Link>
        <Link href="/shop/register" className="r"><span>Register your shop</span><span className="v">›</span></Link>
      </div>

      <p className="mt-4 px-2 text-sm text-[var(--label-2)]">
        Questions? <Link href="/help" className="text-[var(--accent)]">Help centre</Link>
      </p>
    </ConsumerPage>
  );
}
