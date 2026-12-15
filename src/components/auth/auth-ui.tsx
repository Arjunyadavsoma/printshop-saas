'use client';

import { type ReactNode, type InputHTMLAttributes, type ButtonHTMLAttributes, useId, useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, Mail, Phone, User, AlertCircle, CheckCircle2, Info, ArrowRight, ArrowLeft } from 'lucide-react';
import { GoogleMark } from '@/components/clear/provider-marks';
import { MorphIcon } from '@/components/interactions/morph-icon';
import { AuthPanelPreview, type AuthPreviewKind } from '@/components/auth/auth-panel-preview';

/**
 * Printelyx unified auth UI kit — v2.
 *
 * ONE component family for every authentication surface (customer,
 * shopkeeper). Presentation only — every interactive screen wires
 * these components to the EXISTING API clients, no new auth backend.
 *
 * The shell is themed per portal via `tone`:
 *   consumer — Sky Deep #1D4ED8 (customer app)
 *   shop     — Violet #5B4BC4 (shopkeeper portal)
 *
 * Layout: mobile centered column with a compact brand header; desktop
 * (≥1024px) split screen — form pane left, brand panel right.
 */

export type AuthTone = 'consumer' | 'shop';

/* ── Brand panel configuration ─────────────────────────────────────── */

export interface AuthPanelHighlight {
  icon: React.ComponentType<{ className?: string }>;
  text: string;
}

export interface AuthPanelConfig {
  /** Small uppercase label under the wordmark (e.g. "For print shops"). */
  eyebrow: string;
  /** Panel headline (shop panels). */
  headline?: string;
  /** Highlight rows under the headline (shop panels). */
  highlights?: AuthPanelHighlight[];
  /** Sprint 3 (plan §5.6): render a REAL product surface (HTML mock from
   *  the live class vocabulary) instead of an AI-3D illustration PNG —
   *  'order-tracking' for customer surfaces, 'shop-dashboard' for shop
   *  surfaces. Takes precedence over `illustration`. */
  preview?: AuthPreviewKind;
  /** Legacy 3D illustration src — being retired (plan: no AI-3D panels). */
  illustration?: string;
  illustrationAlt?: string;
  /** Text after "© {year} Printelyx ·". */
  copyright?: string;
}

function BrandPanel({ config }: { config: AuthPanelConfig }) {
  return (
    <aside className="au-split" aria-hidden="true">
      <div className="au-panel">
        <div className="au-panel-top">
          <span className="au-mark-lg">P</span>
          <div>
            <p className="au-panel-wordmark">Printelyx</p>
            <p className="au-panel-eyebrow">{config.eyebrow}</p>
          </div>
        </div>
        <div className="au-panel-mid">
          {/* Identity v2: a panel may pair the 3D illustration with compact
              highlights below it (shopkeeper pages) — consumer panels keep
              the illustration alone.
              Sprint 3 (plan §5.6 "real over rendered"): the `preview` HTML
              mock of the actual product surface REPLACES the AI-3D PNG —
              zero image payload, no pop-in, always on-brand. */}
          {config.preview && <AuthPanelPreview kind={config.preview} />}
          {!config.preview && config.illustration && (
            <img src={config.illustration} alt={config.illustrationAlt ?? ''} />
          )}
          {!config.preview && !config.illustration && config.headline && (
            <h2 className="au-panel-headline">{config.headline}</h2>
          )}
          {config.highlights && (
            <ul className="au-panel-highlights">
              {config.highlights.map(({ icon: Icon, text }) => (
                <li key={text}>
                  <span className="au-panel-chip">
                    <Icon className="size-4" />
                  </span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="au-panel-bottom">
          © {new Date().getFullYear()} Printelyx{config.copyright ? ` · ${config.copyright}` : ''}
        </p>
      </div>
    </aside>
  );
}

/* ── Screen container ───────────────────────────────────────────────── */

interface AuthShellProps {
  children: ReactNode;
  /** Portal accent theme. Defaults to 'consumer'. */
  tone?: AuthTone;
  /** Mobile brand-header eyebrow, e.g. 'For print shops'. Omit to hide. */
  portal?: string;
  /** Back button (top-left circular button). Omit to hide. */
  onBack?: () => void;
  /** Brand panel (desktop right pane). Omit for a centered solo pane. */
  panel?: AuthPanelConfig;
  /** Legacy prop — converted to an illustration panel. */
  illustration?: string;
  illustrationAlt?: string;
  /** Wide form pane (register wizard). */
  wide?: boolean;
  /** Wide centered column on mobile (register wizard). */
  colWide?: boolean;
  /** Under-card back link. */
  backHref?: string;
  backLabel?: string;
  /** Content pinned to the bottom of the form pane. */
  bottom?: ReactNode;
}

export function AuthShell({
  children,
  tone = 'consumer',
  portal,
  onBack,
  panel,
  illustration,
  illustrationAlt = '',
  wide,
  colWide,
  backHref,
  backLabel,
  bottom,
}: AuthShellProps) {
  // Legacy `illustration` prop → panel config.
  const panelConfig: AuthPanelConfig | undefined = panel ?? (illustration
    ? { eyebrow: portal ?? 'Customer app', illustration, illustrationAlt, copyright: 'Print anything, pick it up nearby' }
    : undefined);

  return (
    <div data-auth data-tone={tone} className="au-screen safe">
      {/* Mobile / form pane */}
      <div
        className={`au-form-pane${wide ? ' au-pane-wide' : ''}${panelConfig ? '' : ' au-pane-solo'}`}
      >
        <div className={`au-col${colWide ? ' au-col-wide' : ''}`}>
          {onBack && (
            <div className="au-topbar">
              <button type="button" className="au-back" onClick={onBack} aria-label="Go back">
                <ArrowLeft strokeWidth={2.25} aria-hidden="true" />
              </button>
            </div>
          )}

          {portal && (
            <div className="au-brand">
              <span className="au-brand-mark" aria-hidden="true">P</span>
              <div>
                <p className="au-brand-name">Printelyx</p>
                <p className="au-brand-portal">{portal}</p>
              </div>
            </div>
          )}

          {children}

          {backHref && (
            <Link href={backHref} className="au-back-link">
              <ArrowLeft strokeWidth={2.25} aria-hidden="true" />
              {backLabel ?? 'Back'}
            </Link>
          )}

          {bottom && <div className="au-pane-foot">{bottom}</div>}
        </div>
      </div>
      {/* Desktop brand panel */}
      {panelConfig && <BrandPanel config={panelConfig} />}
    </div>
  );
}

/**
 * In-column illustration (mobile). Automatically hidden at the desktop
 * split breakpoint when the shell carries a brand panel.
 */
export function AuthIllustration({ src, alt = '', hideOnDesktop = false }: { src: string; alt?: string; hideOnDesktop?: boolean }) {
  return (
    <div className="au-illustration">
      <img src={src} alt={alt} className={hideOnDesktop ? 'lg:!hidden' : undefined} />
    </div>
  );
}

/* ── Header ─────────────────────────────────────────────────────────── */

export function AuthHeader({
  title,
  subtitle,
  icon,
}: { title: string; subtitle?: string; icon?: ReactNode }) {
  return (
    <div className="au-header">
      {icon && <div className="au-icon-tile" aria-hidden="true">{icon}</div>}
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </div>
  );
}

/* ── Text field ─────────────────────────────────────────────────────── */

interface AuthTextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  label: string;
  icon?: 'mail' | 'phone' | 'user' | 'lock' | ReactNode;
  error?: string | null;
  hint?: string;
}

function iconFor(icon: AuthTextFieldProps['icon']): ReactNode {
  if (typeof icon !== 'string') return icon;
  switch (icon) {
    case 'mail': return <Mail strokeWidth={2} aria-hidden="true" />;
    case 'phone': return <Phone strokeWidth={2} aria-hidden="true" />;
    case 'user': return <User strokeWidth={2} aria-hidden="true" />;
    case 'lock': return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    );
    default: return null;
  }
}

export function AuthTextField({ label, icon, error, hint, id, ...inputProps }: AuthTextFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const errorId = `${fieldId}-error`;
  const iconNode = icon ? iconFor(icon) : null;
  return (
    <div className="au-field">
      <label className="au-label" htmlFor={fieldId}>
        {label}<span className="req" aria-hidden="true">*</span>
      </label>
      <div className={`au-input-wrap${iconNode ? ' has-icon' : ''}`}>
        {iconNode && <span className="au-input-icon">{iconNode}</span>}
        <input
          id={fieldId}
          className={`au-input${error ? ' au-error' : ''}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          {...inputProps}
        />
      </div>
      {error ? (
        <span className="au-error-text" id={errorId} role="alert">
          <AlertCircle aria-hidden="true" /> {error}
        </span>
      ) : hint ? (
        <span className="au-hint">{hint}</span>
      ) : null}
    </div>
  );
}

/* ── Password field (visibility toggle) ─────────────────────────────── */

interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'type'> {
  label: string;
  error?: string | null;
  hint?: string;
}

export function PasswordField({ label, error, hint, id, ...inputProps }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className="au-field">
      <label className="au-label" htmlFor={fieldId}>
        {label}<span className="req" aria-hidden="true">*</span>
      </label>
      <div className="au-input-wrap has-icon has-action">
        <span className="au-input-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </span>
        <input
          id={fieldId}
          type={visible ? 'text' : 'password'}
          className={`au-input${error ? ' au-error' : ''}`}
          aria-invalid={error ? true : undefined}
          autoComplete={inputProps.autoComplete ?? 'current-password'}
          {...inputProps}
        />
        <button
          type="button"
          className="au-input-action"
          onClick={() => setVisible(v => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
        >
          <MorphIcon
            state={visible ? 'b' : 'a'}
            iconA={<Eye strokeWidth={2} />}
            iconB={<EyeOff strokeWidth={2} />}
          />
        </button>
      </div>
      {error ? (
        <span className="au-error-text" role="alert"><AlertCircle aria-hidden="true" /> {error}</span>
      ) : hint ? (
        <span className="au-hint">{hint}</span>
      ) : null}
    </div>
  );
}

/* ── Primary button ─────────────────────────────────────────────────── */

interface PrimaryAuthButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  children: ReactNode;
}

export function PrimaryAuthButton({ loading, children, disabled, ...btnProps }: PrimaryAuthButtonProps) {
  return (
    <button type="submit" className="au-btn" disabled={disabled || loading} aria-busy={loading || undefined} {...btnProps}>
      {loading ? <span className="au-spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/* ── Provider button (Continue with Google / email) ─────────────────── */

interface ProviderButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode;
  /** Optional "Soon" pill (provider not yet available). */
  badge?: string;
}

export function ProviderButton({ icon, badge, children, ...btnProps }: ProviderButtonProps) {
  return (
    <button type="button" className="au-provider-btn" {...btnProps}>
      {icon}
      <span>{children}</span>
      {badge && <span className="au-soon" aria-hidden="true">{badge}</span>}
    </button>
  );
}

/* ── Onboarding pagination ──────────────────────────────────────────── */

export function OnboardingPagination({
  count, active, onSelect,
}: { count: number; active: number; onSelect?: (i: number) => void }) {
  return (
    <div className="au-dots" role="tablist" aria-label="Onboarding pages">
      {Array.from({ length: count }).map((_, i) => (
        <button
          key={i}
          type="button"
          role="tab"
          className={`au-dot${i === active ? ' on' : ''}`}
          aria-selected={i === active}
          aria-label={`Page ${i + 1} of ${count}`}
          onClick={() => onSelect?.(i)}
        />
      ))}
    </div>
  );
}

/* ── Divider ────────────────────────────────────────────────────────── */

export function AuthDivider({ label }: { label: string }) {
  return (
    <div className="au-divider"><span>{label}</span></div>
  );
}

/* ── Footer (swap link) ─────────────────────────────────────────────── */

export function AuthFooter({ question, actionLabel, onAction }: { question: string; actionLabel: string; onAction: () => void }) {
  return (
    <div className="au-footer">
      {question}{' '}
      <button type="button" className="au-link" onClick={onAction}>{actionLabel}</button>
    </div>
  );
}

/* ── Banner ─────────────────────────────────────────────────────────── */

export function AuthBanner({ kind, children }: { kind: 'error' | 'info' | 'success'; children: ReactNode }) {
  const Icon = kind === 'error' ? AlertCircle : kind === 'success' ? CheckCircle2 : Info;
  return (
    <div className={`au-banner ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/* ── Password strength meter ────────────────────────────────────────── */

export function AuthStrengthMeter({ score, label }: { score: number; label: string }) {
  // score 0–5 → segment fill class (≤1 red, 2–3 amber, ≥4 green)
  const fillFor = (i: number) => {
    if (i >= score) return '';
    return score <= 1 ? 'f1' : score <= 3 ? 'f2' : 'f3';
  };
  return (
    <div className="au-strength" aria-live="polite">
      <div className="au-strength-bar" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={`au-strength-fill ${fillFor(i)}`} />
        ))}
      </div>
      <span className="au-strength-label">{label}</span>
    </div>
  );
}

/* ── Step indicator (wizard) ────────────────────────────────────────── */

export interface AuthStep {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export function StepIndicator({ steps, activeIndex }: { steps: readonly AuthStep[]; activeIndex: number }) {
  return (
    <ol className="au-steps" aria-label="Progress">
      {steps.map((step, i) => {
        const done = i < activeIndex;
        const active = i === activeIndex;
        const Icon = step.icon;
        return (
          <li key={step.id} className="contents" style={{ display: 'contents' }}>
            {i > 0 && (
              <span
                className={`au-step-connector${i <= activeIndex ? ' done' : ''}`}
                aria-hidden="true"
              />
            )}
            <div className={`au-step${active ? ' active' : ''}${done ? ' done' : ''}`}>
              <span className="au-step-node" aria-current={active ? 'step' : undefined}>
                {done ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                ) : Icon ? (
                  <Icon className="size-[15px]" aria-hidden="true" />
                ) : (
                  i + 1
                )}
              </span>
              <span className="au-step-label">{step.label}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ── Next (circular) button — onboarding ────────────────────────────── */

export function NextButton({ onClick, label = 'Next', disabled }: { onClick: () => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" className="au-next" onClick={onClick} aria-label={label} disabled={disabled}>
      <ArrowRight strokeWidth={2.25} aria-hidden="true" />
    </button>
  );
}

/* ══════════════════════════════════════════════════════════════════════
 * CANONICAL v3 API LAYER
 *
 * The named component surface requested by the unified-auth spec. Every
 * component below is a thin, documented extension of the SAME design
 * system above — identical tokens, geometry and CSS. There is no second
 * visual language: these are aliases and small composites so consumer
 * and shopkeeper screens compose one kit under canonical names.
 * ══════════════════════════════════════════════════════════════════════ */

/* ── AuthPageLayout / AuthResponsiveShell — canonical names for AuthShell ── */
/** Canonical page layout (alias of AuthShell — same props, same system). */
export const AuthPageLayout = AuthShell;
/** Canonical responsive shell (alias of AuthShell — mobile column, desktop split). */
export const AuthResponsiveShell = AuthShell;

/* ── AuthBrand — standalone brand header (P mark + wordmark + portal) ── */
export function AuthBrand({ portal }: { portal?: string }) {
  return (
    <div className="au-brand">
      <span className="au-brand-mark" aria-hidden="true">P</span>
      <div>
        <p className="au-brand-name">Printelyx</p>
        {portal && <p className="au-brand-portal">{portal}</p>}
      </div>
    </div>
  );
}

/* ── AuthCard — bordered content surface (grouped sub-sections) ─────── */
export function AuthCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`au-card${className ? ` ${className}` : ''}`}>{children}</div>;
}

/* ── AuthTabs — segmented control (view/role switching within one page) ── */
export interface AuthTabItem {
  id: string;
  label: string;
}
export function AuthTabs({
  items, active, onSelect, label,
}: { items: readonly AuthTabItem[]; active: string; onSelect: (id: string) => void; label: string }) {
  return (
    <div className="au-tabs" role="tablist" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          className={`au-tab${item.id === active ? ' on' : ''}`}
          aria-selected={item.id === active}
          onClick={() => onSelect(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/* ── PasswordVisibilityToggle — the standalone show/hide control ────── */
export function PasswordVisibilityToggle({
  visible, onToggle,
}: { visible: boolean; onToggle: (next: boolean) => void }) {
  return (
    <button
      type="button"
      className="au-input-action"
      onClick={() => onToggle(!visible)}
      aria-label={visible ? 'Hide password' : 'Show password'}
      aria-pressed={visible}
    >
      <MorphIcon
        state={visible ? 'b' : 'a'}
        iconA={<Eye strokeWidth={2} />}
        iconB={<EyeOff strokeWidth={2} />}
      />
    </button>
  );
}

/* ── PasswordStrengthIndicator — canonical name for the strength meter ── */
/** Canonical password strength indicator (alias of AuthStrengthMeter). */
export const PasswordStrengthIndicator = AuthStrengthMeter;

/* ── GoogleAuthButton — provider row with the official Google mark ──── */

interface GoogleAuthButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type'> {
  label?: string;
  /** Optional "Soon" pill — provider not yet configured. */
  badge?: string;
}
export function GoogleAuthButton({ label = 'Continue with Google', badge, ...props }: GoogleAuthButtonProps) {
  return (
    <ProviderButton icon={<GoogleMark />} badge={badge} type="button" {...props}>
      {label}
    </ProviderButton>
  );
}

/* ── AuthErrorMessage / AuthSuccessMessage — canonical banners ──────── */
/** Canonical inline error message (role=alert). */
export function AuthErrorMessage({ children }: { children: ReactNode }) {
  return <AuthBanner kind="error">{children}</AuthBanner>;
}
/** Canonical inline success message (role=status). */
export function AuthSuccessMessage({ children }: { children: ReactNode }) {
  return <AuthBanner kind="success">{children}</AuthBanner>;
}

/* ── AuthLoadingState — centered spinner + message ──────────────────── */
export function AuthLoadingState({ message = 'Loading…' }: { message?: string }) {
  return (
    <div className="au-loading" role="status" aria-live="polite">
      <span className="au-spinner dark" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

/* ── AuthLegalLinks — consistent privacy/terms row ──────────────────── */
export function AuthLegalLinks({ className }: { className?: string }) {
  return (
    <p className={`au-legal${className ? ` ${className}` : ''}`}>
      <Link href="/privacy" className="au-link">Privacy</Link>
      <span aria-hidden="true">·</span>
      <Link href="/terms" className="au-link">Terms</Link>
    </p>
  );
}

/* ── P0-4: password requirements checklist (ticks live) ─────────────── */

/**
 * Live password requirements — P0-4 fix for the "e.g. MyShop@2026"
 * placeholder, which suggested an example password (a trust leak: real
 * users copy examples into production accounts). The field now shows a
 * neutral "Create a password" placeholder, and this checklist replaces
 * the suggestion with the actual rules, each ticking as the customer
 * types. Plain Indian English per the design system voice.
 */
export function AuthPasswordChecklist({ password }: { password: string }) {
  // Mirrors the server policy (src/lib/auth/password-policy.ts, BE-002):
  // at least 10 characters and at least two character classes. Keeping the
  // client list in sync prevents the "passes client, fails server" trap.
  const classes =
    (/[a-z]/.test(password) ? 1 : 0) +
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
  const checks: Array<{ label: string; met: boolean }> = [
    { label: 'At least 10 characters', met: password.length >= 10 },
    { label: 'Two of: uppercase, lowercase, numbers, symbols', met: classes >= 2 },
  ];
  return (
    <ul className="au-pass-rules" aria-label="Password requirements">
      {checks.map((c) => (
        <li key={c.label} data-met={c.met || undefined}>
          <svg
            width="12" height="12" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
          <span>{c.label}</span>
        </li>
      ))}
    </ul>
  );
}

/* Re-export the Sprint 3 mobile brand-banner preview so auth pages keep a
 * single import surface (auth-ui). */
export { AuthPanelPreviewMobile } from '@/components/auth/auth-panel-preview';
