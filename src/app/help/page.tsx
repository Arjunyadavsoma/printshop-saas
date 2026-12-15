'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Clock, MessageCircle, Search } from 'lucide-react';

import {
  hasSupportEmail,
  hasSupportWhatsApp,
  supportMailto,
  supportWhatsAppLink,
} from '@/lib/customer/support-config';
import { InfoShell } from '@/components/clear/info-shell';

/**
 * /help — Sprint 3 (plan §5.7) help centre: search top, category nav
 * (Ordering / Payments / For print shops / PrintEXE), articles as a FAQ
 * accordion (all collapsed by default, 56px rows), and a "Still need
 * help?" card with email/WhatsApp + hours + response expectation + a
 * Track link for order issues.
 *
 * Answers are the product's real behaviour; support controls render only
 * when configured (NEXT_PUBLIC_SUPPORT_EMAIL /
 * NEXT_PUBLIC_SUPPORT_WHATSAPP).
 */

interface FaqItem {
  q: string;
  a: string;
  /** Category key for the nav chips. */
  cat: CatKey;
}

type CatKey = 'ordering' | 'payments' | 'shops' | 'printexe';

const CATEGORIES: { key: CatKey | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'ordering', label: 'Ordering' },
  { key: 'payments', label: 'Payments' },
  { key: 'shops', label: 'For print shops' },
  { key: 'printexe', label: 'PrintEXE' },
];

const FAQ_ITEMS: FaqItem[] = [
  // ── Ordering ──
  {
    q: 'How do I track my order?',
    a: 'Open the tracking link from your receipt, or use "Track an order" and paste your order link, or your order number plus the phone you used. The page shows the live step — Order placed, Payment confirmed, Printing, Ready for pickup — and your pickup code.',
    cat: 'ordering',
  },
  {
    q: 'When will my prints be ready?',
    a: 'Ready times depend on the shop, the order size and how busy they are — small jobs are often ready quickly, larger ones take longer. The tracking page shows the live step, so you always know exactly where your order is.',
    cat: 'ordering',
  },
  {
    q: 'Can I cancel?',
    a: 'Yes, before printing starts. Tap "Cancel order" on the tracking page. After that, paper and ink are used.',
    cat: 'ordering',
  },
  {
    q: 'What does "Urgent" mean?',
    a: 'Urgent orders go ahead of the queue; the shop may charge a small surcharge. Use it only when you truly need prints right now.',
    cat: 'ordering',
  },
  {
    q: 'Are my files private?',
    a: 'Files are deleted 24 hours after pickup, 7 days at most. See the Privacy page for the full policy.',
    cat: 'ordering',
  },
  {
    q: 'What if my prints are wrong?',
    a: 'If the shop printed the wrong pages, wrong colour, or missed pages, ask the shop to reprint them at no charge. If the shop will not fix it, contact Printelyx support from the Contact page with your order number and payment UTR.',
    cat: 'ordering',
  },
  {
    q: 'What if I cannot find my order?',
    a: 'Open the link from your receipt, or check My orders on this device. The UTR is on your UPI app\'s payment receipt.',
    cat: 'ordering',
  },

  // ── Payments ──
  {
    q: 'How do I pay?',
    a: 'Tap your UPI app, then enter the 12-digit UTR. You pay the shop directly — Printelyx never touches your money.',
    cat: 'payments',
  },
  {
    q: 'Is my payment safe?',
    a: 'You pay the shop directly by UPI — Printelyx takes no commission from your payment and never sees your card or UPI PIN. (Shops may subscribe to a Printelyx plan; that is between the shop and Printelyx and never added to your price at checkout.)',
    cat: 'payments',
  },
  {
    q: 'I paid but it says pending',
    a: 'The shop verifies your UTR manually — usually within 1–2 minutes. You can call the shop from your order page or re-enter the UTR if it was rejected.',
    cat: 'payments',
  },

  // ── For print shops ──
  {
    q: 'How does my shop join Printelyx?',
    a: 'Register with "Register your shop" — a short wizard (about 3 minutes) sets up your account, shop profile, services and pricing. There is no commission: customers pay you directly by UPI.',
    cat: 'shops',
  },
  {
    q: 'Does Printelyx charge my shop commission?',
    a: 'No. Customers pay your shop directly by UPI, to your own UPI ID. Optional paid plans add analytics, more devices and delivery tracking — print sales are always 0% commission.',
    cat: 'shops',
  },
  {
    q: 'Do I need a computer at the shop?',
    a: 'A computer is optional. The shopkeeper portal works on any phone or tablet. If you want orders to print automatically on your own printers, install the PrintEXE agent below on a Windows PC.',
    cat: 'shops',
  },

  // ── PrintEXE ──
  {
    q: 'What is PrintEXE?',
    a: 'PrintEXE is the small Windows program for shopkeepers. It connects your shop PC and printers to your online queue, so every paid order prints automatically on your own machines — no browser tab, no clicks.',
    cat: 'printexe',
  },
  {
    q: 'Is PrintEXE safe to install?',
    a: 'It connects outward only and works behind any firewall — no ports are opened on your shop PC. Every release lists its version, file size and SHA-256 checksum on the download page so you can verify it before installing.',
    cat: 'printexe',
  },
  {
    q: 'How do I pair PrintEXE with my shop?',
    a: 'Open your Shop dashboard → Devices → Add device, copy the pairing ticket, then run the agent on the PC with that ticket. The Devices page shows it online from then on.',
    cat: 'printexe',
  },
];

function FaqRow({ item, open, onToggle }: { item: FaqItem; open: boolean; onToggle: () => void }) {
  return (
    <div className="border-b border-border last:border-b-0">
      <button
        type="button"
        className="flex w-full min-h-[56px] cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="text-[16px] font-medium text-[var(--label)]">{item.q}</span>
        <span className="shrink-0 text-[18px] text-[var(--label-2)]" aria-hidden="true">
          {open ? '−' : '+'}
        </span>
      </button>
      {open && (
        <p className="px-4 pb-4 text-[15px] leading-[1.55] text-[var(--label-2)]">{item.a}</p>
      )}
    </div>
  );
}

export default function HelpPage() {
  // Sprint 3: all FAQ collapsed by default (plan §5.7) + search + category.
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [cat, setCat] = useState<CatKey | 'all'>('all');
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FAQ_ITEMS
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => cat === 'all' || item.cat === cat)
      .filter(({ item }) => !q || item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q));
  }, [cat, query]);

  return (
    <InfoShell>
      <p className="text-sm font-semibold text-[var(--label-2)]">Printelyx</p>
      <h1 className="mt-2 type-page">Help centre</h1>
      <p className="mt-2 type-body">Search the answers, or browse by topic.</p>

      {/* Search — top, filters questions AND answers live. */}
      <div className="relative mt-6">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-[var(--label-3)]" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search help — try &quot;pending&quot; or &quot;files&quot;"
          aria-label="Search help articles"
          className="h-12 w-full rounded-[14px] border border-border bg-[var(--surface)] pl-11 pr-4 text-[15px] text-[var(--label)] placeholder:text-[var(--label-3)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-tint)]"
        />
      </div>

      {/* Category nav chips — a filter-button group (no tab panels), so
          toggle-button semantics apply, not tablist. */}
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Help topics">
        {CATEGORIES.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={cat === c.key}
            onClick={() => setCat(c.key)}
            className={[
              'inline-flex min-h-[36px] items-center rounded-full px-4 text-[13px] font-semibold transition-colors',
              cat === c.key
                ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]'
                : 'border border-border bg-[var(--surface)] text-[var(--label-2)] hover:text-[var(--label)]',
            ].join(' ')}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Articles — the FAQ accordion, collapsed by default. */}
      <div className="mt-4 overflow-hidden rounded-[14px] bg-[var(--surface)]" aria-live="polite">
        {visible.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[15px] font-bold text-[var(--label)]">
              {query.trim() === '' ? 'No articles in this category yet' : <>No articles matched &quot;{query.trim()}&quot;</>}
            </p>
            <p className="mx-auto mt-1 max-w-[320px] text-[13px] leading-relaxed text-[var(--label-2)]">
              Try a different word, clear the search, or contact us below — we reply fast.
            </p>
          </div>
        ) : (
          visible.map(({ item, idx }) => (
            <FaqRow
              key={item.q}
              item={item}
              open={openIdx === idx}
              onToggle={() => setOpenIdx(openIdx === idx ? null : idx)}
            />
          ))
        )}
      </div>

      {/* Still need help? — email/WhatsApp + hours + response expectation
          (plan §5.7) + Track shortcut for order issues. */}
      <div className="mt-6 overflow-hidden rounded-[14px] bg-[var(--surface)]">
        <div className="border-b border-border px-4 py-4">
          <p className="text-[16px] font-semibold text-[var(--label)]">Still need help?</p>
          <p className="mt-0.5 text-[15px] leading-[1.5] text-[var(--label-2)]">
            Real people, Indian hours.{' '}
            {hasSupportEmail()
              ? 'Email us and we usually reply within one working day.'
              : 'Reach us on WhatsApp and we usually reply within one working day.'}
          </p>
        </div>
        {hasSupportEmail() && (
          <a
            href={supportMailto('Printelyx customer report', 'Describe what happened. If about an order, include your order number and the phone number you used at checkout.')}
            className="flex min-h-[48px] items-center justify-between gap-3 border-b border-border px-4 text-[15px] font-medium text-[var(--label)]"
          >
            Email support
            <span className="text-[var(--label-2)]" aria-hidden="true">›</span>
          </a>
        )}
        {hasSupportWhatsApp() && (
          <a
            href={supportWhatsAppLink()}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-[48px] items-center justify-between gap-3 border-b border-border px-4 text-[15px] font-medium text-[var(--label)]"
          >
            <span className="inline-flex items-center gap-2">
              <MessageCircle className="size-4 text-[var(--label-2)]" aria-hidden="true" />
              WhatsApp support
            </span>
            <span className="text-[var(--label-2)]" aria-hidden="true">›</span>
          </a>
        )}
        <a
          href="/track"
          className="flex min-h-[48px] items-center justify-between gap-3 border-b border-border px-4 text-[15px] font-medium text-[var(--label)]"
        >
          Order problem? Track it first
          <span className="text-[var(--label-2)]" aria-hidden="true">›</span>
        </a>
        <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-[var(--label-2)]">
          <Clock className="size-3.5" aria-hidden="true" />
          Support hours: 9 AM – 9 PM IST, every day.
        </p>
      </div>

      <p className="mt-4 text-[13px] text-[var(--label-2)]">
        Shopkeepers can also read the{' '}
        <Link href="/download-app" className="font-semibold text-[var(--accent)] underline-offset-4 hover:underline">
          PrintEXE pairing walkthrough
        </Link>
        .
      </p>
    </InfoShell>
  );
}
