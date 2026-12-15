import type { Metadata } from 'next';

/**
 * /find-a-shop segment layout — the page is a client component ('use client')
 * and cannot export metadata itself. The discovery surface is the site's
 * primary shop-finding entry (and the JSON-LD SearchAction target), so it
 * gets a real title/description/canonical (same audit class as /help).
 */
export const metadata: Metadata = {
  title: 'Find a Print Shop',
  description: 'Browse print shops near you: open now, services, prices and directions — pick the closest one and order in seconds.',
  alternates: { canonical: '/find-a-shop' },
};

export default function FindAShopLayout({ children }: { children: React.ReactNode }) {
  return children;
}
