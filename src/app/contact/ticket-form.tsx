'use client';

import { useEffect, useState } from 'react';
import { Send, Search, CheckCircle2, Loader2 } from 'lucide-react';

/**
 * SupportTicketForm — the P0 ticketing surface on /contact.
 *
 * Client component (form state only). Talks to POST /api/v1/support/tickets
 * (rate-limited, honeypot-protected). On success it displays the ticket
 * reference and the ONE-TIME access token the customer must save — the
 * status lookup below requires both. No fabricated success states: the
 * server's response is the only source of truth.
 */

const CATEGORIES: { value: string; label: string }[] = [
  { value: 'order-issue', label: 'Order problem' },
  { value: 'payment-issue', label: 'Payment problem' },
  { value: 'upload-problem', label: 'Upload problem' },
  { value: 'app-problem', label: 'App or website problem' },
  { value: 'shop-question', label: 'Question about a shop' },
  { value: 'account-data', label: 'Account or data request' },
  { value: 'other', label: 'Something else' },
];

const STATUS_LABELS: Record<string, string> = {
  open: 'Open — we have your ticket',
  in_progress: 'In progress — someone is working on it',
  waiting_customer: 'Waiting for your reply',
  resolved: 'Resolved',
  closed: 'Closed',
};

type SubmitResult = {
  ticketRef: string;
  accessToken: string;
};

type LookupResult = {
  ticketRef: string;
  subject: string;
  status: string;
  createdAt: string;
  updatedAt: string;
};

const inputCls =
  'w-full min-h-[48px] rounded-[10px] border border-border bg-[var(--surface)] px-3.5 text-[15px] text-[var(--label)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]';

export function SupportTicketPanel() {
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    category: 'order-issue',
    orderRef: '',
    subject: '',
    description: '',
    company: '', // honeypot
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);

  const [lookup, setLookup] = useState({ ref: '', token: '' });

  // Prefill the status-lookup reference from ?ref=… — the ticket submit
  // response's statusUrl points back here with that param, so returning
  // users don't have to re-type it.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref) setLookup((l) => (l.ref ? l : { ...l, ref }));
  }, []);
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<LookupResult | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch('/api/v1/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setSubmitError(json.error?.message ?? 'Could not submit your ticket. Please try again.');
        return;
      }
      setResult({ ticketRef: json.data.ticket.ticketRef, accessToken: json.data.accessToken });
    } catch {
      setSubmitError('Network error — check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function checkStatus(e: React.FormEvent) {
    e.preventDefault();
    setLooking(true);
    setLookupError(null);
    setTicket(null);
    try {
      const res = await fetch(
        `/api/v1/support/tickets?ref=${encodeURIComponent(lookup.ref)}&token=${encodeURIComponent(lookup.token)}`,
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        setLookupError(json.error?.message ?? 'Ticket not found. Check the reference and access token.');
        return;
      }
      setTicket(json.data.ticket);
    } catch {
      setLookupError('Network error — check your connection and try again.');
    } finally {
      setLooking(false);
    }
  }

  if (result) {
    return (
      <div className="rounded-[14px] bg-[var(--surface)] p-4" role="status">
        <p className="flex items-center gap-2 text-[16px] font-semibold text-[var(--label)]">
          <CheckCircle2 className="size-5 text-[var(--leaf)]" aria-hidden="true" />
          Ticket received
        </p>
        <p className="mt-2 text-[15px] leading-[1.6] text-[var(--label-2)]">
          Your reference is <span className="font-bold text-[var(--label)]">{result.ticketRef}</span>.
          Save the access code below — you need it together with the reference to check status.
        </p>
        <div className="mt-3 rounded-[10px] bg-[var(--fill)] px-3.5 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
            Access code (shown once)
          </p>
          <p className="mt-1 break-all font-mono text-[14px] font-semibold text-[var(--label)]">
            {result.accessToken}
          </p>
        </div>
        <p className="mt-3 text-[14px] text-[var(--label-2)]">
          We reply by email. If email delivery is not configured on this deployment yet, our
          support team will review and work on your ticket.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[13px] font-semibold text-[var(--label-2)]">Name</span>
            <input
              className={inputCls}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              minLength={2}
              maxLength={120}
              autoComplete="name"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-semibold text-[var(--label-2)]">Email</span>
            <input
              className={inputCls}
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
              maxLength={200}
              autoComplete="email"
            />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[13px] font-semibold text-[var(--label-2)]">
              Phone <span className="font-normal text-[var(--label-3)]">(optional)</span>
            </span>
            <input
              className={inputCls}
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              maxLength={20}
              autoComplete="tel"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-semibold text-[var(--label-2)]">
              Order reference <span className="font-normal text-[var(--label-3)]">(optional)</span>
            </span>
            <input
              className={inputCls}
              value={form.orderRef}
              onChange={(e) => setForm({ ...form, orderRef: e.target.value })}
              maxLength={60}
              placeholder="e.g. PX-2481"
            />
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-[13px] font-semibold text-[var(--label-2)]">What is it about?</span>
          <select
            className={inputCls}
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[13px] font-semibold text-[var(--label-2)]">Subject</span>
          <input
            className={inputCls}
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            required
            minLength={4}
            maxLength={160}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[13px] font-semibold text-[var(--label-2)]">
            Describe the problem (at least 20 characters)
          </span>
          <textarea
            className={`${inputCls} min-h-[120px] py-3`}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            required
            minLength={20}
            maxLength={4000}
          />
        </label>
        {/* Honeypot — hidden from humans, catches bots */}
        <input
          type="text"
          name="company"
          value={form.company}
          onChange={(e) => setForm({ ...form, company: e.target.value })}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="pointer-events-none absolute -left-[9999px] size-0 opacity-0"
        />
        {submitError && (
          <p className="text-[14px] font-medium text-[var(--coral)]" role="alert">
            {submitError}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          aria-busy={submitting || undefined}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-6 text-[15px] font-semibold text-white transition-colors hover:bg-[var(--accent-press)] disabled:opacity-60 sm:w-auto"
        >
          {submitting ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="size-4" aria-hidden="true" />
          )}
          {submitting ? 'Sending…' : 'Submit ticket'}
        </button>
      </form>

      <div className="border-t border-border pt-5">
        <p className="text-[13px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
          Check an existing ticket
        </p>
        <form onSubmit={checkStatus} className="mt-2 grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
          <input
            className={inputCls}
            placeholder="Reference"
            value={lookup.ref}
            onChange={(e) => setLookup({ ...lookup, ref: e.target.value })}
            required
            aria-label="Ticket reference"
          />
          <input
            className={inputCls}
            placeholder="Access code"
            value={lookup.token}
            onChange={(e) => setLookup({ ...lookup, token: e.target.value })}
            required
            aria-label="Access code"
          />
          <button
            type="submit"
            disabled={looking}
            aria-busy={looking || undefined}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-border bg-[var(--surface)] px-5 text-[15px] font-semibold text-[var(--label)] transition-colors hover:border-[var(--accent-tint)] disabled:opacity-60"
          >
            {looking ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="size-4" aria-hidden="true" />
            )}
            {looking ? 'Checking…' : 'Check'}
          </button>
        </form>
        {lookupError && (
          <p className="mt-2 text-[14px] font-medium text-[var(--coral)]" role="alert">
            {lookupError}
          </p>
        )}
        {ticket && (
          <div className="mt-3 rounded-[10px] bg-[var(--surface)] px-3.5 py-3" role="status">
            <p className="text-[15px] font-semibold text-[var(--label)]">{ticket.subject}</p>
            <p className="mt-1 text-[14px] text-[var(--label-2)]">
              {ticket.ticketRef} · {STATUS_LABELS[ticket.status] ?? ticket.status}
            </p>
            <p className="mt-1 text-[13px] text-[var(--label-3)]">
              Updated {new Date(ticket.updatedAt).toLocaleString()}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
