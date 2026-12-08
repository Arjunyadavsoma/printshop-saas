import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoShell } from '@/components/clear/info-shell';

export const metadata: Metadata = {
  title: 'About Printelyx',
  description:
    'What Printelyx does: order printing from local print shops — upload documents, pay the shop directly by UPI, and track until pickup.',
  alternates: { canonical: '/about' },
};

/**
 * /about — real, honest product explanation. No invented company facts
 * (no founding date, headcount, customer counts, testimonials or awards —
 * none of those exist to cite). Every statement describes verified product
 * behavior: upload pipeline, direct-UPI payments with no order commission,
 * 24-hour post-pickup file deletion, live tracking, shop subscriptions.
 */

const SECTIONS: { heading: string; body: string }[] = [
  {
    heading: 'What Printelyx does',
    body: 'Printelyx connects you to local print shops. You find a shop, upload your documents, choose print options, pay the shop directly, and collect your prints with a pickup code — with live status at every step.',
  },
  {
    heading: 'How customers use it',
    body: 'Upload a PDF, Word, PowerPoint or Excel file (or photos), pick black-and-white, colour or mixed printing, set copies and paper size, and see the exact price before paying. Payment goes straight to the shop by UPI. Every order gets a tracking page and a support ticket option if something goes wrong.',
  },
  {
    heading: 'How local shops participate',
    body: 'Shops register, set their per-page rates, and receive orders through a dashboard or the PrintEXE desktop app for Windows. Shops keep every rupee of the order price — Printelyx takes 0% commission on orders. Shops may optionally subscribe to a Printelyx plan for platform features; subscriptions are billed to the shop, never added to customer prices.',
  },
  {
    heading: 'How payments work',
    body: 'You pay the shop directly by UPI — the money goes from your account to the shop\u2019s account. Printelyx never holds your money and never sees your card details or UPI PIN. For order support, your tracking page shows the shop\u2019s phone number.',
  },
  {
    heading: 'How documents are handled',
    body: 'Your files are used to fulfil your order only. They are transmitted over encrypted connections, printed by the shop you chose, and deleted after pickup — 24 hours after collection at the latest. You can request deletion from your order page at any time.',
  },
  {
    heading: 'What Printelyx is not',
    body: 'Printelyx is not a print shop and does not print anything itself. Ready times depend entirely on the shop — size, paper stock and workload all matter. The tracking page shows live status, so you always know where your order stands.',
  },
];

export default function AboutPage() {
  return (
    <InfoShell>
      <p className="text-sm font-semibold text-[var(--label-2)]">Printelyx</p>
      <h1 className="mt-2 type-page">About</h1>
      <p className="mt-2 type-body">
        A direct line from your phone to your local print shop.
      </p>

      <div className="mt-6 overflow-hidden rounded-[14px] bg-[var(--surface)]">
        {SECTIONS.map((s, i, arr) => (
          <div
            key={s.heading}
            className={`px-4 py-4 ${i < arr.length - 1 ? 'border-b border-border' : ''}`}
          >
            <p className="text-[16px] font-semibold text-[var(--label)]">{s.heading}</p>
            <p className="mt-1 text-[15px] leading-[1.6] text-[var(--label-2)]">{s.body}</p>
          </div>
        ))}
      </div>

      <div className="mt-4 overflow-hidden rounded-[14px] bg-[var(--surface)]">
        <Link href="/help" className="flex items-center justify-between gap-3 px-4 py-4">
          <span>
            <span className="block text-[16px] font-semibold text-[var(--label)]">Questions?</span>
            <span className="mt-0.5 block text-[15px] leading-[1.5] text-[var(--label-2)]">
              Visit Help, open a support ticket, or call your shop from your order page.
            </span>
          </span>
          <span className="text-[var(--label-2)]" aria-hidden="true">›</span>
        </Link>
      </div>

      <p className="mt-6 text-[15px] leading-[1.6] text-[var(--label-2)]">
        See <Link href="/pricing" className="text-[var(--accent)] underline">typical prices</Link>,{' '}
        <Link href="/how-it-works" className="text-[var(--accent)] underline">how ordering works</Link>, or{' '}
        <Link href="/find-a-shop" className="text-[var(--accent)] underline">find a shop near you</Link>.
      </p>
    </InfoShell>
  );
}
