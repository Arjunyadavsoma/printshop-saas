'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  AuthShell,
  AuthHeader,
  AuthBanner,
  AuthStrengthMeter,
  AuthPasswordChecklist,
  PrimaryAuthButton,
  StepIndicator,
} from '@/components/auth/auth-ui';
import {
  Store,
  Loader2,
  ArrowRight,
  ArrowLeft,
  Check,
  CheckCircle2,
  User,
  Wrench,
  ClipboardCheck,
  AlertCircle,
  Eye,
  EyeOff,
} from 'lucide-react';
import { validateShopLocation } from '@/lib/location/validation';
import { DetectLocationButton } from '@/components/clear/detect-location-button';

interface AccountStep {
  email: string;
  password: string;
  passwordConfirm: string;
  phone: string;
  name: string;
}
interface BusinessStep {
  shopName: string;
  slug: string;
  description: string;
  upiId: string;
  address: string;
  // Optional shop location — never required at registration; the
  // shopkeeper can add or change it later from Settings → Shop location.
  city: string;
  state: string;
  pincode: string;
  latitude: string;
  longitude: string;
  // Payment method selection during registration.
  // NOTE: 'split' (partial-UPI + partial-cash) was removed from the UI
  // (audit H6) — it was collected but never honored by the pricing /
  // checkout flow. The API zod enum still accepts 'split' for backward
  // compat with already-stored rows, but the UI no longer offers it.
  paymentMethods: 'upi' | 'cash' | 'both' | 'split';
  // Pamphlet / cover sheet — the fields stay on the type (and are sent
  // to the API as defaults) so the registration payload remains
  // compatible with the backend zod schema, but the UI no longer
  // collects them (audit H6: the feature was never implemented in the
  // pricing engine, so the collected values were dead). DB columns are
  // retained for backward compat with existing shops.
  pamphletEnabled: boolean;
  pamphletPricePaise: number;
  pamphletName: string;
}
type ServicesStep = string[];

interface WizardState {
  account: AccountStep;
  business: BusinessStep;
  services: ServicesStep;
}

const STORAGE_KEY = 'printshop_register_wizard';

const DEFAULT_STATE: WizardState = {
  account: { email: '', password: '', passwordConfirm: '', phone: '', name: '' },
  business: {
    shopName: '', slug: '', description: '', upiId: '', address: '',
    city: '', state: '', pincode: '', latitude: '', longitude: '',
    paymentMethods: 'both',
    pamphletEnabled: false,
    pamphletPricePaise: 1000, // ₹10 default
    pamphletName: 'Pamphlet / Cover Sheet',
  },
  services: ['bw_print', 'color_print'],
};

const SERVICE_OPTIONS: { key: string; label: string; description: string }[] = [
  { key: 'bw_print', label: 'B&W Printing', description: 'Black & white prints on A4 / Letter' },
  { key: 'color_print', label: 'Colour Printing', description: 'Full-colour prints on A4' },
  { key: 'a3_print', label: 'A3 Printing', description: 'Large-format prints (posters, plans)' },
  { key: 'scan', label: 'Scanning', description: 'Document scanning to PDF' },
  { key: 'laminate', label: 'Lamination', description: 'Laminating documents' },
  { key: 'binding', label: 'Binding', description: 'Spiral & comb binding' },
  { key: 'photo_print', label: 'Photo Prints', description: 'Photo-quality prints' },
  { key: 'document_print', label: 'Documents', description: 'Document printing + finishing' },
  { key: 'id_card', label: 'ID Cards', description: 'ID / visiting card printing' },
  { key: 'passport_photo', label: 'Passport Photos', description: 'Passport-size photo prints' },
];

const STEPS = [
  { id: 'account', label: 'Account', icon: User },
  { id: 'business', label: 'Business', icon: Store },
  { id: 'services', label: 'Services', icon: Wrench },
  { id: 'review', label: 'Review', icon: ClipboardCheck },
] as const;

type StepId = (typeof STEPS)[number]['id'];

function slugify(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function passwordStrength(p: string): { score: number; label: string } {
  let score = 0;
  if (p.length >= 8) score++;
  if (p.length >= 12) score++;
  if (/[A-Z]/.test(p)) score++;
  if (/[0-9]/.test(p)) score++;
  if (/[^a-zA-Z0-9]/.test(p)) score++;
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong', 'Excellent'];
  // The unified AuthStrengthMeter derives the segment color from the score.
  return { score, label: labels[score] ?? 'Too short' };
}

// Subscription-price note: this page says "no credit card, no commission"
// and states NO fee amount — deliberately. The codebase confirms only
// tier names (free/starter/pro/enterprise, packages/core enums) and the
// design PDF's Billing screen says "Flat monthly fee" with no ₹ amount
// anywhere. Do not invent a price here; a fee amount needs a product
// decision + a priced tier source first.
export default function ShopRegisterPage() {
  const api = useApiClient();
  const [step, setStep] = useState<StepId>('account');
  const [state, setState] = useState<WizardState>(DEFAULT_STATE);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // ── Finish-setup mode (Google sign-in UX fix, 2026-12-05) ──
  // A first-time Google shopkeeper lands here from the Clerk session
  // exchange (`/shop/register?mode=finish`) holding a valid owner JWT but
  // with NO shop. In this mode the wizard skips the account step (they are
  // already signed in — no email/password) and collects name + phone on
  // the business step instead. The submit omits email/password; the
  // register API's authenticated path creates ONLY the shop.
  const [finishMode, setFinishMode] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const wantsFinish =
      new URLSearchParams(window.location.search).get('mode') === 'finish';
    if (wantsFinish) setFinishMode(true);
  }, []);
  // Start on 'business' the moment finish mode engages (skip 'account').
  useEffect(() => {
    if (finishMode && step === 'account') setStep('business');
  }, [finishMode, step]);
  // Finish mode WITHOUT a session: the submit would fail with a confusing
  // "email and password required" error. Send the user to sign in with
  // Google first (the only way to reach this state legitimately is via a
  // Google sign-in whose exchange already stored the token).
  useEffect(() => {
    if (!finishMode || !api.ready) return;
    if (!api.token) {
      window.location.href = '/shop/login';
    }
  }, [finishMode, api.ready, api.token]);

  // Slug uniqueness probe state.
  const [slugStatus, setSlugStatus] = useState<'idle' | 'checking' | 'taken' | 'ok' | 'invalid'>('idle');

  // Error-display gating (diagnosis §4.2 fix): validation errors are
  // computed from state as before, but NOTHING is shown on first paint.
  // A field's error appears only after the field is blurred, or after the
  // user tries to continue from that step. `canAdvance` still uses the
  // raw errors, so the Continue button stays disabled until the step is
  // actually valid.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [attempted, setAttempted] = useState<Partial<Record<StepId, boolean>>>({});
  const markTouched = (field: string) =>
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  const showErr = (stepId: StepId, field: string) => Boolean(attempted[stepId] || touched[field]);

  // Show/hide toggle shared by both password fields.
  const [showPassword, setShowPassword] = useState(false);

  // Auto-fill slug from shop name (until the user manually edits the slug field).
  const [slugTouched, setSlugTouched] = useState(false);

  // NOTE: The auto-redirect ("if already authed, redirect to dashboard") was
  // REMOVED — it caused a bounce with expired tokens (token in localStorage →
  // redirect to /shop/dashboard → 401 → dashboard shows "session expired").
  // A logged-in user who visits /shop/register can navigate to /shop/dashboard
  // manually. The layout's auth gate handles the redirect for valid tokens.

  // Hydrate from localStorage so a refresh doesn't lose progress.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WizardState>;
        setState((prev) => ({
          account: { ...prev.account, ...(parsed.account ?? {}) },
          business: { ...prev.business, ...(parsed.business ?? {}) },
          services: parsed.services ?? prev.services,
        }));
      }
    } catch { /* ignore */ }

    // Auth-signup prefill (Screen 6): the consumer signup screen carries
    // its validated account fields via sessionStorage after the user taps
    // "Create Account". Apply them over the hydrated state and clear the
    // prefill so a later visit doesn't re-apply it. The wizard itself is
    // unchanged — same steps, same validation, same submit contract.
    try {
      const prefillRaw = sessionStorage.getItem('printelyx:signup-prefill');
      if (prefillRaw) {
        const pre = JSON.parse(prefillRaw) as { name?: string; email?: string; phone?: string; password?: string };
        setState((prev) => ({
          ...prev,
          account: {
            ...prev.account,
            name: pre.name ?? prev.account.name,
            email: pre.email ?? prev.account.email,
            phone: pre.phone ?? prev.account.phone,
            password: pre.password ?? prev.account.password,
            passwordConfirm: pre.password ?? prev.account.passwordConfirm,
          },
        }));
        sessionStorage.removeItem('printelyx:signup-prefill');
      }
    } catch { /* ignore */ }

    setHydrated(true);
  }, []);

  // Persist on every change (after hydration to avoid wiping).
  useEffect(() => {
    if (!hydrated) return;
    try {
      // SECURITY: strip password fields before persisting to localStorage.
      // Previously the FULL state (including password + passwordConfirm) was
      // saved to localStorage on every keystroke — a plaintext password leak.
      const { password, passwordConfirm, ...safeAccount } = state.account;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        account: safeAccount,
        business: state.business,
        services: state.services,
      }));
    } catch { /* ignore */ }
  }, [state, hydrated]);

  // Slug uniqueness probe — debounced.
  useEffect(() => {
    if (step !== 'business' && step !== 'review') return;
    const slug = state.business.slug.trim();
    if (!slug) { setSlugStatus('idle'); return; }
    if (!/^[a-z0-9-]+$/.test(slug) || slug.length < 2) { setSlugStatus('invalid'); return; }
    setSlugStatus('checking');
    const t = setTimeout(async () => {
      try {
        const r = await api.request<{ data?: { available?: boolean; reason?: string } }>(
          'GET',
          `/api/v1/auth/register/check-slug?slug=${encodeURIComponent(slug)}`,
        );
        if (r.status === 200 && r.data?.data) {
          setSlugStatus(r.data.data.available ? 'ok' : 'taken');
        } else {
          setSlugStatus('idle');
        }
      } catch {
        setSlugStatus('idle');
      }
    }, 450);
    return () => clearTimeout(t);
  }, [state.business.slug, step, api]);

  // Auto-fill slug from shop name as the user types (only if they haven't manually edited it).
  useEffect(() => {
    if (!slugTouched && state.business.shopName) {
      setState((s) => ({ ...s, business: { ...s.business, slug: slugify(s.business.shopName) } }));
    }
  }, [state.business.shopName, slugTouched]);

  const stepIndex = STEPS.findIndex((s) => s.id === step);

  // ── Per-step validation ──
  // In finish mode there is no account step — email/password are not
  // collected. Name + phone (still required by the API) are validated
  // against the BUSINESS step instead (the finish-mode business form
  // renders them).
  const accountErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!state.account.email) errs.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.account.email)) errs.email = 'Invalid email format';
    if (!state.account.password) errs.password = 'Password is required';
    else if (state.account.password.length < 8) errs.password = 'Password must be at least 8 characters';
    if (state.account.password !== state.account.passwordConfirm) errs.passwordConfirm = 'Passwords do not match';
    if (!state.account.phone) errs.phone = 'Phone is required';
    else if (!/^(\+91)?[6-9]\d{9}$/.test(state.account.phone.replace(/[\s-]/g, ''))) errs.phone = 'Invalid Indian mobile (+91XXXXXXXXXX)';
    if (!state.account.name.trim()) errs.name = 'Your name is required';
    return errs;
  }, [state.account]);

  // Finish mode: only name + phone from the account state are validated
  // (they render on the business step).
  const finishProfileErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!state.account.phone) errs.phone = 'Phone is required';
    else if (!/^(\+91)?[6-9]\d{9}$/.test(state.account.phone.replace(/[\s-]/g, ''))) errs.phone = 'Invalid Indian mobile (+91XXXXXXXXXX)';
    if (!state.account.name.trim()) errs.name = 'Your name is required';
    return errs;
  }, [state.account]);

  const businessErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!state.business.shopName.trim()) errs.shopName = 'Shop name is required';
    const slug = state.business.slug.trim();
    if (!slug) errs.slug = 'Slug is required';
    else if (!/^[a-z0-9-]+$/.test(slug) || slug.length < 2) errs.slug = 'Lowercase letters, digits, hyphens only';
    else if (slugStatus === 'taken') errs.slug = `The URL "/${slug}" is already in use`;
    if (!state.business.upiId.trim()) errs.upiId = 'UPI ID is required';
    else if (!/^[\w.\-]{2,}@[a-zA-Z][\w.\-]*$/.test(state.business.upiId)) errs.upiId = 'Invalid UPI VPA (e.g. shop@okaxis)';
    // Location is optional — but a filled-in value must be valid; an
    // invalid PIN / coordinate blocks advancing until fixed or cleared.
    const locErrs = validateShopLocation({
      pincode: state.business.pincode,
      latitude: state.business.latitude,
      longitude: state.business.longitude,
    });
    if (locErrs.pincode) errs.pincode = locErrs.pincode;
    if (locErrs.latitude) errs.latitude = locErrs.latitude;
    if (locErrs.longitude) errs.longitude = locErrs.longitude;
    return errs;
  }, [state.business, slugStatus]);

  const servicesValid = state.services.length > 0;

  const canAdvance = (() => {
    if (step === 'account') return Object.keys(accountErrors).length === 0;
    if (step === 'business')
      return (
        Object.keys(businessErrors).length === 0 &&
        // Finish mode renders name/phone here — they gate this step too.
        (!finishMode || Object.keys(finishProfileErrors).length === 0)
      );
    if (step === 'services') return servicesValid;
    return true;
  })();

  const advance = () => {
    if (!canAdvance) {
      // Show this step's errors now that the user tried to continue.
      setAttempted((prev) => ({ ...prev, [step]: true }));
      return;
    }
    const idx = STEPS.findIndex((s) => s.id === step);
    if (idx < STEPS.length - 1) setStep(STEPS[idx + 1].id);
  };
  const back = () => {
    const idx = STEPS.findIndex((s) => s.id === step);
    if (idx > 0) {
      // Finish mode has no account step — never navigate back into it.
      let prev = STEPS[idx - 1].id;
      if (finishMode && prev === 'account') prev = 'business';
      setStep(prev);
    }
  };

  const toggleService = (key: string) => {
    setState((s) => ({
      ...s,
      services: s.services.includes(key)
        ? s.services.filter((k) => k !== key)
        : [...s.services, key],
    }));
  };

  const submit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const r = await api.request<{
        data?: {
          accessToken?: string;
          refreshToken?: string;
          user?: { id: string; email: string; role: string; shopId: string };
          shop?: { id: string; name: string; slug: string };
        };
        error?: { code?: string; message?: string };
      }>('POST', '/api/v1/auth/register', {
        body: {
          // Finish-setup mode: the owner is already authenticated (their
          // Bearer JWT travels in the Authorization header automatically
          // via useApiClient) — email/password are omitted and the API's
          // authenticated path creates ONLY the shop.
          ...(finishMode
            ? {}
            : {
                email: state.account.email,
                password: state.account.password,
              }),
          phone: state.account.phone.replace(/[\s-]/g, ''),
          name: state.account.name,
          shopName: state.business.shopName,
          slug: state.business.slug,
          description: state.business.description,
          upiId: state.business.upiId,
          address: state.business.address,
          // Optional location — sent only when filled in; coordinates
          // typed here are unverified (locationVerified=false server-side).
          city: state.business.city.trim() || undefined,
          state: state.business.state.trim() || undefined,
          pincode: state.business.pincode.trim() || undefined,
          latitude: state.business.latitude.trim() === '' ? undefined : Number(state.business.latitude),
          longitude: state.business.longitude.trim() === '' ? undefined : Number(state.business.longitude),
          services: state.services,
          paymentMethods: state.business.paymentMethods,
          pamphletEnabled: state.business.pamphletEnabled,
          pamphletPricePaise: state.business.pamphletEnabled ? state.business.pamphletPricePaise : 0,
          pamphletName: state.business.pamphletEnabled ? state.business.pamphletName : null,
        },
      });
      const inner = r.data?.data;
      if ((r.status !== 200 && r.status !== 201) || !inner?.accessToken) {
        const msg = r.data?.error?.message ?? `Registration failed (HTTP ${r.status})`;
        setError(msg);
        // If slug/email conflict, jump to the right step. In finish mode
        // there is no account step — an email conflict cannot happen (the
        // account exists by definition), so only SLUG_TAKEN applies.
        if (!finishMode && r.data?.error?.code === 'EMAIL_TAKEN') setStep('account');
        if (r.data?.error?.code === 'SLUG_TAKEN') setStep('business');
        // Already has a shop (e.g. finished setup in another tab) — go to
        // the dashboard instead of showing a dead-end error.
        if (r.data?.error?.code === 'SHOP_EXISTS') {
          window.location.href = '/shop/dashboard';
          return;
        }
        return;
      }
      // Persist auth + redirect. Store BOTH access + refresh tokens (the old
      // code discarded the refresh token → 15min expiry with no refresh).
      api.setAuth(
        inner.accessToken,
        inner.refreshToken ?? '',
        inner.user?.role ?? 'owner',
        inner.user?.email ?? state.account.email,
      );
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
      // Use a full-page navigation (not router.replace) to avoid any RSC
      // transition race — the new AuthContext is shared via React Context,
      // but a hard navigation guarantees the dashboard mounts fresh with the
      // new token already in localStorage + context state.
      window.location.href = '/shop/dashboard';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };


  // ── Render ──
  const visibleSteps = finishMode ? STEPS.filter((s) => s.id !== 'account') : STEPS;
  const activeIndex = visibleSteps.findIndex((s) => s.id === step);

  return (
    <AuthShell
      tone="shop"
      portal="For print shops"
      wide
      colWide
      panel={{
        eyebrow: 'For print shops',
        // Sprint 3 (plan §5.6): real product surface replaces the AI-3D PNG.
        preview: 'shop-dashboard',
        highlights: [
          { icon: Store, text: 'Your public shop page and QR — instantly' },
          { icon: CheckCircle2, text: 'UPI payments straight to your bank' },
          { icon: ClipboardCheck, text: 'Manage orders, jobs and printers from one dashboard' },
        ],
        copyright: 'For print shops',
      }}
    >
      <AuthHeader
        icon={<Store />}
        title="Start your print shop"
        subtitle="Set up in four quick steps — no credit card, 0% commission on orders (shop plans may apply)."
      />

      {/* A real <form> so Enter advances the wizard (implicit submit → our
          handler) and password managers recognise the fields. */}
      <form
        className="au-form"
        style={{ gap: 22, paddingTop: 26 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (submitting) return;
          if (step === 'review') void submit();
          else advance();
        }}
      >
        {/* Horizontal stepper — active + completed steps fill with the
            shopkeeper accent; upcoming steps stay muted. */}
        <StepIndicator steps={visibleSteps} activeIndex={activeIndex} />

        {/* Sprint 3 (plan §5.6): "Step 1 of 4 · ~3 minutes" — set the
            expectation right at the top of the wizard. */}
        <p className="au-hint" style={{ textAlign: 'center', padding: 0, marginTop: -10 }}>
          Step {activeIndex + 1} of {visibleSteps.length} · about 3 minutes total
        </p>

        {/* Sprint 3 (plan §5.6): the what-you'll-need checklist on the FIRST
            step — a shopkeeper who starts unprepared bounces; telling them
            the four things up front prevents the dead end. */}
        {step === 'account' && !finishMode && (
          <div className="au-card" style={{ padding: '12px 14px' }}>
            <p className="au-hint" style={{ padding: 0, fontWeight: 700 }}>Have these ready:</p>
            <ul className="au-pass-rules" style={{ marginTop: 6 }}>
              <li data-met>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                <span>Your shop&apos;s name</span>
              </li>
              <li data-met>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                <span>Shop location (area + PIN code)</span>
              </li>
              <li data-met>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                <span>Your UPI ID (payments go straight to you)</span>
              </li>
              <li data-met>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                <span>Mobile number for the shop</span>
              </li>
            </ul>
          </div>
        )}

        {/* Step content */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {step === 'account' && (
            <>
              <StepHeading icon={<User />} title="Account details" desc="Your sign-in credentials. The email becomes your login — pick something you check often." />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id="name"
                  label="Your name"
                  value={state.account.name}
                  onChange={(v) => setState((s) => ({ ...s, account: { ...s.account, name: v } }))}
                  onBlur={() => markTouched('name')}
                  error={showErr('account', 'name') ? accountErrors.name : undefined}
                  placeholder="e.g. Priya Sharma"
                  disabled={submitting}
                />
                <Field
                  id="phone"
                  label="Phone (Indian mobile)"
                  value={state.account.phone}
                  onChange={(v) => setState((s) => ({ ...s, account: { ...s.account, phone: v } }))}
                  onBlur={() => markTouched('phone')}
                  error={showErr('account', 'phone') ? accountErrors.phone : undefined}
                  placeholder="e.g. 98765 43210"
                  disabled={submitting}
                />
              </div>
              <Field
                id="email"
                label="Email"
                type="email"
                value={state.account.email}
                onChange={(v) => setState((s) => ({ ...s, account: { ...s.account, email: v } }))}
                onBlur={() => markTouched('email')}
                error={showErr('account', 'email') ? accountErrors.email : undefined}
                placeholder="e.g. owner@myprintshop.com"
                disabled={submitting}
                autoComplete="email"
              />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="au-field">
                  <Field
                    id="password"
                    label="Password"
                    type={showPassword ? 'text' : 'password'}
                    value={state.account.password}
                    onChange={(v) => setState((s) => ({ ...s, account: { ...s.account, password: v } }))}
                    onBlur={() => markTouched('password')}
                    error={showErr('account', 'password') ? accountErrors.password : undefined}
                    placeholder="Create a password"
                    disabled={submitting}
                    autoComplete="new-password"
                    trailing={
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-controls="password"
                        className="au-input-action"
                      >
                        {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                      </button>
                    }
                  />
                  {state.account.password && (
                    <AuthStrengthMeter
                      score={passwordStrength(state.account.password).score}
                      label={`Password strength: ${passwordStrength(state.account.password).label}`}
                    />
                  )}
                  {/* P0-4: live requirements checklist — replaces the removed
                      "e.g. MyShop@2026" example-password placeholder. */}
                  <AuthPasswordChecklist password={state.account.password} />
                </div>
                <Field
                  id="passwordConfirm"
                  label="Confirm password"
                  type={showPassword ? 'text' : 'password'}
                  value={state.account.passwordConfirm}
                  onChange={(v) => setState((s) => ({ ...s, account: { ...s.account, passwordConfirm: v } }))}
                  onBlur={() => markTouched('passwordConfirm')}
                  error={showErr('account', 'passwordConfirm') ? accountErrors.passwordConfirm : undefined}
                  placeholder="Re-enter your password"
                  disabled={submitting}
                  autoComplete="new-password"
                  trailing={
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-controls="passwordConfirm"
                      className="au-input-action"
                    >
                      {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                    </button>
                  }
                />
              </div>
              <p className="au-hint">At least 8 characters.</p>
            </>
          )}

          {step === 'business' && (
            <>
              <StepHeading
                icon={<Store />}
                title={finishMode ? 'Finish setting up your shop' : 'Business profile'}
                desc={
                  finishMode
                    ? 'You\u2019re signed in with Google \u2014 one last step: tell us about your shop.'
                    : 'What customers see when they scan your shop QR.'
                }
              />
              {/* Finish mode: the owner row exists (Google sign-in) but
                  carries no name/phone — collect them here on the
                  business step. */}
              {finishMode && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field
                    id="name"
                    label="Your name"
                    value={state.account.name}
                    onChange={(v) => setState((s) => ({ ...s, account: { ...s.account, name: v } }))}
                    onBlur={() => markTouched('name')}
                    error={showErr('business', 'name') ? finishProfileErrors.name : undefined}
                    placeholder="e.g. Priya Sharma"
                    disabled={submitting}
                  />
                  <Field
                    id="phone"
                    label="Phone (Indian mobile)"
                    value={state.account.phone}
                    onChange={(v) => setState((s) => ({ ...s, account: { ...s.account, phone: v } }))}
                    onBlur={() => markTouched('phone')}
                    error={showErr('business', 'phone') ? finishProfileErrors.phone : undefined}
                    placeholder="e.g. 98765 43210"
                    disabled={submitting}
                  />
                </div>
              )}
              {/* Shop name + URL slug side by side on >=640px */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id="shopName"
                  label="Shop name"
                  value={state.business.shopName}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, shopName: v } }))}
                  onBlur={() => markTouched('shopName')}
                  error={showErr('business', 'shopName') ? businessErrors.shopName : undefined}
                  placeholder="e.g. Sharma Xerox & Print Hub"
                  disabled={submitting}
                />
                <div className="au-field">
                  <label htmlFor="slug" className="au-label">Shop URL slug</label>
                  <div style={{ display: 'flex', alignItems: 'stretch', gap: 8 }}>
                    <code style={{ display: 'inline-flex', alignItems: 'center', flex: 'none', borderRadius: 'var(--au-r-input)', background: 'var(--au-input-bg)', padding: '0 12px', font: '500 12px ui-monospace, SFMono-Regular, Menlo, monospace', color: 'var(--au-ink-3)' }}>
                      /shops/
                    </code>
                    <div className="au-input-wrap" style={{ flex: 1 }}>
                      <input
                        id="slug"
                        value={state.business.slug}
                        onChange={(e) => {
                          setSlugTouched(true);
                          setState((s) => ({ ...s, business: { ...s.business, slug: e.target.value.toLowerCase() } }));
                        }}
                        onBlur={() => markTouched('slug')}
                        placeholder="e.g. sharma-print"
                        disabled={submitting}
                        aria-invalid={Boolean(showErr('business', 'slug') && businessErrors.slug)}
                        className={`au-input${showErr('business', 'slug') && businessErrors.slug ? ' au-error' : ''}`}
                      />
                    </div>
                  </div>
                  {slugStatus === 'checking' && (
                    <span className="au-hint" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Checking availability…
                    </span>
                  )}
                  {slugStatus === 'ok' && (
                    <span className="au-hint" style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--au-success)' }}>
                      <CheckCircle2 className="size-3" aria-hidden="true" /> URL is available.
                    </span>
                  )}
                  {slugStatus === 'taken' && (
                    <span className="au-error-text">
                      <AlertCircle aria-hidden="true" /> This URL is already taken — pick another.
                    </span>
                  )}
                  {slugStatus === 'invalid' && (
                    <span className="au-error-text">
                      <AlertCircle aria-hidden="true" /> Lowercase letters, digits and hyphens only.
                    </span>
                  )}
                  {showErr('business', 'slug') && businessErrors.slug && slugStatus === 'idle' && (
                    <span className="au-error-text" role="alert">
                      <AlertCircle aria-hidden="true" /> {businessErrors.slug}
                    </span>
                  )}
                  {state.business.slug && slugStatus !== 'invalid' && (
                    <span className="au-hint" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      Preview: /shops/{state.business.slug}
                    </span>
                  )}
                </div>
              </div>
              <div className="au-field">
                <label htmlFor="description" className="au-label">Description (optional)</label>
                <textarea
                  id="description"
                  value={state.business.description}
                  onChange={(e) => setState((s) => ({ ...s, business: { ...s.business, description: e.target.value } }))}
                  placeholder="e.g. A short bio shown on your public shop page."
                  rows={3}
                  disabled={submitting}
                  maxLength={2000}
                  className="au-textarea"
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id="upiId"
                  label="UPI ID (where customers pay you)"
                  value={state.business.upiId}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, upiId: v } }))}
                  onBlur={() => markTouched('upiId')}
                  error={showErr('business', 'upiId') ? businessErrors.upiId : undefined}
                  placeholder="e.g. myshop@okaxis"
                  disabled={submitting}
                />
                <Field
                  id="address"
                  label="Address (optional)"
                  required={false}
                  value={state.business.address}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, address: v } }))}
                  onBlur={() => markTouched('address')}
                  error={undefined}
                  placeholder="e.g. Shop 12, MG Road, Bengaluru"
                  disabled={submitting}
                />
              </div>

              {/* Optional location — helps customers find the shop. Never
                  required; invalid values are flagged, not silently kept. */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field
                  id="city"
                  label="City (optional)"
                  required={false}
                  value={state.business.city}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, city: v } }))}
                  onBlur={() => markTouched('city')}
                  error={undefined}
                  placeholder="e.g. Bengaluru"
                  disabled={submitting}
                />
                <Field
                  id="state"
                  label="State (optional)"
                  required={false}
                  value={state.business.state}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, state: v } }))}
                  onBlur={() => markTouched('state')}
                  error={undefined}
                  placeholder="e.g. Karnataka"
                  disabled={submitting}
                />
                <Field
                  id="pincode"
                  label="PIN code (optional)"
                  required={false}
                  value={state.business.pincode}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, pincode: v.replace(/\D/g, '').slice(0, 6) } }))}
                  onBlur={() => markTouched('pincode')}
                  error={showErr('business', 'pincode') ? businessErrors.pincode : undefined}
                  placeholder="e.g. 560001"
                  disabled={submitting}
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id="latitude"
                  label="Latitude (optional)"
                  value={state.business.latitude}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, latitude: v } }))}
                  onBlur={() => markTouched('latitude')}
                  error={showErr('business', 'latitude') ? businessErrors.latitude : undefined}
                  placeholder="e.g. 12.9716"
                  disabled={submitting}
                />
                <Field
                  id="longitude"
                  label="Longitude (optional)"
                  value={state.business.longitude}
                  onChange={(v) => setState((s) => ({ ...s, business: { ...s.business, longitude: v } }))}
                  onBlur={() => markTouched('longitude')}
                  error={showErr('business', 'longitude') ? businessErrors.longitude : undefined}
                  placeholder="e.g. 77.5946"
                  disabled={submitting}
                />
              </div>
              <div>
                <DetectLocationButton
                  disabled={submitting}
                  onDetected={(loc) =>
                    setState((s) => ({
                      ...s,
                      business: {
                        ...s.business,
                        latitude: String(loc.lat.toFixed(6)),
                        longitude: String(loc.lng.toFixed(6)),
                      },
                    }))
                  }
                />
              </div>
              <p className="au-hint" style={{ lineHeight: 1.6 }}>
                Location is optional — leave it blank and add it later from Settings. Coordinates entered here are saved as unverified; use “Find on map” in Settings for verified coordinates. Detect location works only while you are at the shop — it fills in your device&apos;s current position.
              </p>

              {/* Payment method selection — audit H6: 'split' option removed
                  (was collected but never honored by the pricing/checkout
                  flow). The three remaining options cover every supported
                  payment path: 'upi' (online only), 'cash' (cash on pickup
                  only), 'both' (customer chooses at checkout). */}
              <div className="au-field">
                <span className="au-label">Payment methods you accept</span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    { val: 'upi', label: 'UPI only', desc: 'Online payment via UPI app' },
                    { val: 'cash', label: 'Cash only', desc: 'Pay at pickup' },
                    { val: 'both', label: 'UPI + Cash', desc: 'Customer chooses' },
                  ].map((opt) => {
                    const selected = state.business.paymentMethods === opt.val;
                    return (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => setState((s) => ({ ...s, business: { ...s.business, paymentMethods: opt.val as 'upi' | 'cash' | 'both' | 'split' } }))}
                        className={`au-option${selected ? ' on' : ''}`}
                        style={{ display: 'block', textAlign: 'center' }}
                        aria-pressed={selected}
                      >
                        <span className="au-option-title" style={{ display: 'block' }}>{opt.label}</span>
                        <span className="au-option-desc" style={{ display: 'block' }}>{opt.desc}</span>
                      </button>
                    );
                  })}
                </div>
                <span className="au-hint" style={{ lineHeight: 1.6 }}>
                  You can change this later from Settings → Payments. You can also skip payment provider setup (PhonePe/Paytm) — customers pay via your UPI ID + you verify manually.
                </span>
              </div>

              {/* Pamphlet / cover sheet — audit H6: the editable form was
                  removed (the feature was never implemented in the pricing
                  engine, so the collected price/name values were dead). The
                  database columns + API schema are kept for backward compat
                  with existing shops. The placeholder defaults are still
                  sent in the registration payload so the backend zod schema
                  doesn't reject the request. */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, border: '1.5px dashed var(--au-divider)', borderRadius: 'var(--au-r-card)', padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="au-label" style={{ fontSize: 12 }}>Pamphlet / cover sheet</span>
                  <span className="au-chip">Coming soon</span>
                </div>
                <p className="au-hint" style={{ lineHeight: 1.6 }}>
                  A folder/cover where printed pages are kept. This feature isn&apos;t available yet &mdash; your shop will be created without it, and you&apos;ll be able to add it later from Settings once it&apos;s ready.
                </p>
              </div>
            </>
          )}

          {step === 'services' && (
            <>
              <StepHeading
                icon={<Wrench />}
                title="Services you offer"
                desc="Pick at least one. You can change these later from Settings. The selected services appear on your public shop page."
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {SERVICE_OPTIONS.map((opt) => {
                  const checked = state.services.includes(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => toggleService(opt.key)}
                      aria-pressed={checked}
                      className={`au-option${checked ? ' on' : ''}`}
                    >
                      <span className="au-option-check" aria-hidden="true">
                        {checked && <Check className="size-3" />}
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span className="au-option-title" style={{ display: 'block' }}>{opt.label}</span>
                        <span className="au-option-desc" style={{ display: 'block' }}>{opt.description}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {state.services.length === 0 && (
                <span className="au-error-text" role="alert">
                  <AlertCircle aria-hidden="true" /> Pick at least one service to continue.
                </span>
              )}
            </>
          )}

          {step === 'review' && (
            <>
              <StepHeading
                icon={<ClipboardCheck />}
                title="Review &amp; create"
                desc="Confirm the details below. You can edit any of this later from Settings."
              />

              <ReviewBlock title={finishMode ? 'You' : 'Account'}>
                <ReviewRow label="Name" value={state.account.name} />
                {/* In finish mode the email is the Google account the
                    owner signed in with — read it from the auth context
                    (state.account.email was never collected). */}
                <ReviewRow label="Email" value={finishMode ? (api.email ?? 'Your Google account') : state.account.email} />
                <ReviewRow label="Phone" value={state.account.phone} />
                {finishMode && (
                  <p className="au-hint">Signed in with Google — no password needed.</p>
                )}
              </ReviewBlock>
              <ReviewBlock title="Business">
                <ReviewRow label="Shop name" value={state.business.shopName} />
                <ReviewRow label="URL" value={`/shops/${state.business.slug}`} />
                <ReviewRow label="UPI ID" value={state.business.upiId} />
                {state.business.address && <ReviewRow label="Address" value={state.business.address} />}
                {state.business.city && <ReviewRow label="City" value={state.business.city} />}
                {state.business.state && <ReviewRow label="State" value={state.business.state} />}
                {state.business.pincode && <ReviewRow label="PIN code" value={state.business.pincode} />}
                {(state.business.latitude || state.business.longitude) && (
                  <ReviewRow label="Coordinates" value={`${state.business.latitude}, ${state.business.longitude}`} />
                )}
                {state.business.description && <ReviewRow label="Description" value={state.business.description} />}
              </ReviewBlock>
              <ReviewBlock title="Services">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {state.services.map((k) => {
                    const opt = SERVICE_OPTIONS.find((o) => o.key === k);
                    return (
                      <span key={k} className="au-chip">
                        {opt?.label ?? k}
                      </span>
                    );
                  })}
                </div>
              </ReviewBlock>

              {error && <AuthBanner kind="error">{error}</AuthBanner>}
            </>
          )}
        </div>

        {/* Footer — action row with Back + Continue/Submit */}
        <div style={{ display: 'flex', alignItems: 'stretch', gap: 12, borderTop: '1.5px solid var(--au-divider)', paddingTop: 20 }}>
          <button
            type="button"
            onClick={back}
            disabled={stepIndex === 0 || (finishMode && step === 'business') || submitting}
            className="au-provider-btn"
            style={{ width: 'auto', flex: 'none', paddingInline: 22 }}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back
          </button>
          <div style={{ flex: 1 }}>
            {step !== 'review' ? (
              <div>
                <PrimaryAuthButton onClick={advance} disabled={!canAdvance || submitting} type="button">
                  Continue <ArrowRight className="size-4" aria-hidden="true" />
                </PrimaryAuthButton>
                {/* Sprint 3 (plan §5.6): Continue disabled WITH a visible
                    reason — a dead grey button reads as broken; one line
                    says exactly what's missing. */}
                {!canAdvance && (
                  <p className="au-hint" style={{ padding: 0, marginTop: 8, textAlign: 'center' }} aria-live="polite">
                    Fill the remaining fields on this step to continue.
                  </p>
                )}
              </div>
            ) : (
              <PrimaryAuthButton onClick={() => void submit()} disabled={submitting} type="button">
                {submitting ? (
                  <>
                    <span className="au-spinner" aria-hidden="true" />
                    Creating shop…
                  </>
                ) : (
                  <>
                    <Check className="size-4" aria-hidden="true" />
                    Create my shop
                  </>
                )}
              </PrimaryAuthButton>
            )}
          </div>
        </div>
      </form>

      <div className="au-footer">
        Already have an account?{' '}
        <Link href="/shop/login" className="au-link">Sign in</Link>
        {' · '}
        <Link href="/" className="au-link">Customer app</Link>
      </div>
    </AuthShell>
  );
}

function StepHeading({ icon, title, desc }: { icon: React.ReactNode; title: string; desc: string }) {
  return (
    <div>
      <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, font: '700 20px var(--au-font)', color: 'var(--au-ink)', letterSpacing: '-0.01em' }}>
        <span style={{ color: 'var(--au-accent)', display: 'inline-flex' }}>{icon}</span>
        {title}
      </h2>
      <p className="au-hint" style={{ marginTop: 4, lineHeight: 1.55 }}>{desc}</p>
    </div>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  placeholder,
  type = 'text',
  disabled,
  autoComplete,
  trailing,
  required = true,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Marks the field touched so its error may be shown (blur-gating). */
  onBlur?: () => void;
  error?: string;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  autoComplete?: string;
  /** Optional trailing control (e.g. password show/hide eye). */
  trailing?: React.ReactNode;
  /** Renders the shared required-field asterisk (design-system convention).
      Pass false for genuinely optional fields. */
  required?: boolean;
}) {
  return (
    <div className="au-field">
      <label htmlFor={id} className="au-label">{label}{required && <span className="req" aria-hidden="true">*</span>}</label>
      <div className={`au-input-wrap${trailing ? ' has-action' : ''}`}>
        <input
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete={autoComplete}
          aria-invalid={Boolean(error)}
          className={`au-input${error ? ' au-error' : ''}`}
        />
        {trailing}
      </div>
      {error && (
        <span className="au-error-text" role="alert">
          <AlertCircle aria-hidden="true" /> {error}
        </span>
      )}
    </div>
  );
}

function ReviewBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="au-review">
      <p className="au-review-title">{title}</p>
      <dl style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: 0 }}>{children}</dl>
    </div>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="au-review-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
