import { Check, FileText, MapPin, Printer, Store } from 'lucide-react';

/**
 * AuthPanelPreview — Sprint 3 (plan §5.6): replaces the AI-3D illustration
 * panels with REAL product surfaces, rebuilt in HTML/CSS from the live
 * interface's own class vocabulary (same approach as the homepage
 * HeroVisual: "real over rendered"). A phone frame holds a miniature of:
 *
 *   'order-tracking' — the customer /o/[token] tracking screen (status
 *                      pill, 4-step timeline, file row, total + pickup code)
 *   'shop-dashboard'  — the shopkeeper "Today" counter view (orders +
 *                      revenue chips, live queue card, printer online row)
 *
 * Benefits over the old PNG 3D renders: zero image payload, zero pop-in
 * (no aspect-ratio reserve needed), crisp at every DPI, on-brand tokens
 * automatically, and the customer sees the actual product before signing
 * up. Decorative (aria-hidden) — the BrandPanel wrapper owns the copy.
 */

function Frame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div
      style={{
        width: 'min(100%, 300px)',
        margin: '0 auto',
        borderRadius: 18,
        border: '1px solid rgba(148, 163, 184, 0.35)',
        background: 'var(--au-panel-grad)',
        overflow: 'hidden',
        boxShadow: '0 12px 32px -18px rgba(15, 23, 42, 0.35)',
      }}
      data-au-preview-frame
    >
      {/* Browser-bar hint — reads as "this is the app", not clip-art */}
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 5,
          padding: '9px 12px',
          borderBottom: '1px solid rgba(148, 163, 184, 0.28)',
          background: 'rgba(255, 255, 255, 0.55)',
        }}
      >
        <span style={{ width: 7, height: 7, borderRadius: 999, background: '#CBD5E1' }} />
        <span style={{ width: 7, height: 7, borderRadius: 999, background: '#CBD5E1' }} />
        <span style={{ width: 7, height: 7, borderRadius: 999, background: '#CBD5E1' }} />
        <span
          style={{
            flex: 1, marginLeft: 6, height: 14, borderRadius: 999,
            background: 'rgba(148, 163, 184, 0.25)',
            display: 'flex', alignItems: 'center',
            padding: '0 8px',
            color: 'var(--au-panel-ink-2)',
            fontSize: 8.5, letterSpacing: 0.2,
            whiteSpace: 'nowrap', overflow: 'hidden',
          }}
        >
          {label}
        </span>
      </div>
      {children}
    </div>
  );
}

const row = (extra?: React.CSSProperties): React.CSSProperties => ({
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  gap: 8, padding: '10px 14px', ...extra,
});

const pillTint: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4,
  padding: '2px 8px', borderRadius: 999,
  background: 'rgba(29, 78, 216, 0.10)', color: '#1D4ED8',
  fontSize: 9.5, fontWeight: 700, whiteSpace: 'nowrap',
};

/** The customer order-tracking screen mini (login + signup panels). */
export function OrderTrackingPreview() {
  const step = (status: 'done' | 'current' | 'future') => {
    if (status === 'done') {
      return (
        <span style={{ width: 18, height: 18, borderRadius: 999, background: '#1D4ED8', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <Check style={{ width: 10, height: 10, color: '#fff' }} strokeWidth={3.5} />
        </span>
      );
    }
    if (status === 'current') {
      return (
        <span style={{ width: 18, height: 18, borderRadius: 999, border: '2px solid #1D4ED8', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <span style={{ width: 6, height: 6, borderRadius: 999, background: '#1D4ED8' }} />
        </span>
      );
    }
    return <span style={{ width: 18, height: 18, borderRadius: 999, border: '2px solid #CBD5E1', background: '#fff', flex: 'none' }} />;
  };
  const track = (status: 'done' | 'current' | 'future', label: string, when?: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
      {step(status)}
      <span style={{ fontSize: 10.5, color: status === 'future' ? 'var(--au-panel-ink-3)' : 'var(--au-panel-ink)', fontWeight: status === 'current' ? 700 : 500 }}>
        {label}
        {when && <span style={{ color: 'var(--au-panel-ink-3)', fontWeight: 400 }}> · {when}</span>}
      </span>
    </div>
  );
  return (
    <Frame label="printelyx.cc.cd/o/track">
      <div style={{ padding: '12px 14px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--au-panel-ink)' }}>Order PX-2481</span>
          <span style={pillTint}>Printing</span>
        </div>

        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
          {track('done', 'Placed', '2:04 PM')}
          {track('done', 'Paid · UPI to shop')}
          {track('current', 'Printing now')}
          {track('future', 'Ready for pickup')}
        </div>

        <div style={{ marginTop: 10, borderTop: '1px solid rgba(148, 163, 184, 0.28)', paddingTop: 9, display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <FileText style={{ width: 12, height: 12, color: 'var(--au-panel-ink-2)' }} />
            <span style={{ fontSize: 10, color: 'var(--au-panel-ink-2)', flex: 1, overflow: 'hidden', whiteSpace: 'nowrap' }}>
              project-report.pdf · 24 pages
            </span>
            <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--au-panel-ink)' }}>₹60</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <MapPin style={{ width: 12, height: 12, color: 'var(--au-panel-ink-2)' }} />
            <span style={{ fontSize: 10, color: 'var(--au-panel-ink-2)', flex: 1, overflow: 'hidden', whiteSpace: 'nowrap' }}>
              Arjun Print Hub · 1.2 km
            </span>
            <span style={{ fontSize: 9, color: '#15803D', fontWeight: 600 }}>Paid by UPI</span>
          </div>
        </div>

        <div style={{ marginTop: 10, display: 'flex', gap: 5, justifyContent: 'center' }}>
          {[2, 4, 8, 1].map((d, i) => (
            <span
              key={i}
              style={{
                width: 34, height: 42, borderRadius: 8,
                border: '1px solid rgba(148, 163, 184, 0.4)', background: '#fff',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 18, fontWeight: 700, color: 'var(--au-panel-ink)',
                fontFamily: 'var(--font-display, inherit)',
              }}
            >
              {d}
            </span>
          ))}
        </div>
        <p style={{ textAlign: 'center', marginTop: 6, fontSize: 8.5, color: 'var(--au-panel-ink-3)' }}>
          Show this code at the counter
        </p>
      </div>
    </Frame>
  );
}

/** The shopkeeper "Today at the counter" mini (shop login + register panels). */
export function ShopDashboardPreview() {
  const queueRow = (name: string, pages: string, pill: string, paid: string) => (
    <div style={row({ borderTop: '1px solid rgba(148, 163, 184, 0.22)' })}>
      <span style={{ fontSize: 10.5, color: 'var(--au-panel-ink)', fontWeight: 600, flex: 1, overflow: 'hidden', whiteSpace: 'nowrap' }}>
        {name} <span style={{ color: 'var(--au-panel-ink-3)', fontWeight: 400 }}>· {pages}</span>
      </span>
      <span style={{ ...pillTint, background: paid === 'yes' ? 'rgba(21, 128, 61, 0.10)' : 'rgba(180, 83, 9, 0.10)', color: paid === 'yes' ? '#15803D' : '#B45309' }}>
        {pill}
      </span>
    </div>
  );
  return (
    <Frame label="printelyx.cc.cd/shop/dashboard">
      <div style={{ padding: '12px 14px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--au-panel-ink)' }}>Today at the counter</span>
          <span style={{ ...pillTint, background: 'rgba(21, 128, 61, 0.10)', color: '#15803D' }}>Live</span>
        </div>

        <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
          {[
            { v: '12', l: 'Orders' },
            { v: '₹840', l: 'Collected' },
          ].map((s) => (
            <div key={s.l} style={{ borderRadius: 10, border: '1px solid rgba(148, 163, 184, 0.3)', background: 'rgba(255,255,255,0.6)', padding: '9px 11px' }}>
              <p style={{ fontSize: 8.5, color: 'var(--au-panel-ink-3)', fontWeight: 600, letterSpacing: 0.4, margin: 0 }}>{s.l.toUpperCase()}</p>
              <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--au-panel-ink)', margin: '2px 0 0' }}>{s.v}</p>
            </div>
          ))}
        </div>

        <div style={{ marginTop: 9, borderRadius: 10, border: '1px solid rgba(148, 163, 184, 0.3)', background: 'rgba(255,255,255,0.6)', overflow: 'hidden' }}>
          <div style={row({ borderBottom: '1px solid rgba(148, 163, 184, 0.22)' })}>
            <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--au-panel-ink)' }}>Queue</span>
            <span style={{ fontSize: 9.5, color: 'var(--au-panel-ink-3)' }}>about 15 min</span>
          </div>
          {queueRow('PX-2481 · paid', '24 pages', 'Printing', 'yes')}
          {queueRow('PX-2480 · paid', '6 pages', 'Ready', 'yes')}
          {queueRow('PX-2479', '12 pages', 'Payment', 'no')}
        </div>

        <div style={{ marginTop: 9, display: 'flex', alignItems: 'center', gap: 7, fontSize: 10, color: 'var(--au-panel-ink-2)' }}>
          <Printer style={{ width: 12, height: 12 }} />
          <span style={{ flex: 1 }}>HP LaserJet — counter</span>
          <span style={{ ...pillTint, background: 'rgba(21, 128, 61, 0.10)', color: '#15803D' }}>
            <Store style={{ width: 9, height: 9 }} /> 1 online
          </span>
        </div>
      </div>
    </Frame>
  );
}

export type AuthPreviewKind = 'order-tracking' | 'shop-dashboard';

/** Render the named preview (used by BrandPanel via AuthPanelConfig.preview). */
export function AuthPanelPreview({ kind }: { kind: AuthPreviewKind }) {
  return kind === 'shop-dashboard' ? <ShopDashboardPreview /> : <OrderTrackingPreview />;
}

/**
 * AuthPanelPreviewMobile — the mobile brand-banner slot that previously
 * held the AI-3D illustration PNG (hideOnDesktop pattern). Renders the
 * same real product surface, compact, hidden on desktop (the split panel
 * owns the desktop story). Decorative.
 */
export function AuthPanelPreviewMobile({ kind }: { kind: AuthPreviewKind }) {
  return (
    <div className="au-illustration">
      <div className="lg:hidden">
        <AuthPanelPreview kind={kind} />
      </div>
    </div>
  );
}
