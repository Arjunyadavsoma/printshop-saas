import type { Metadata } from 'next';
import { MarketingHeader } from '@/components/homepage/marketing-header';
import { HeroSection } from '@/components/homepage/hero-section';
import { HowItWorksSection } from '@/components/homepage/how-it-works';
import { BenefitsSection } from '@/components/homepage/benefits';
import { ProductShowcase } from '@/components/homepage/showcase';
import { ShopkeeperSection } from '@/components/homepage/shopkeeper';
import { FAQSection } from '@/components/homepage/faq';
import { TrustStrip } from '@/components/homepage/trust-strip';
import { SiteFooter } from '@/components/clear/site-footer';
import { ConsumerTabBar } from '@/components/clear/consumer-tab-bar';

/**
 * Printelyx public marketing homepage.
 *
 * Server-rendered (only the mobile menu and the FAQ accordions carry
 * client JS). Section order per the homepage specification:
 *   header → hero → how it works → benefits (#why-printelyx) →
 *   product showcase → shopkeeper (#for-shops) → FAQ → trust strip →
 *   footer (the shared SiteFooter used by every public page)
 *   → ConsumerTabBar: flat bottom bar on mobile, 88px left rail on
 *   desktop (lg) — the same desktop navigation as every consumer app
 *   screen (/orders, /track, /scan, /find-a-shop, /o/*, /s/*, /profile).
 *
 * CTA budget: the hero carries the customer CTA (plus the shopkeeper
 * entry), the shopkeeper section carries its own single register CTA,
 * and the footer link set covers everything else — no separate closing
 * CTA section (removed in the human-design pass; hero + footer cover it).
 *
 * Desktop coexistence: the rail owns the five app tabs (Home · Shops ·
 * Scan · Orders · Account); the MarketingHeader keeps the marketing
 * links (How it works, For print shops, Why Printelyx, Help) and the
 * auth CTAs — none of which the rail duplicates. The canvas pads left
 * (`lg:pl-[88px]`) so the sticky header and content never hide behind
 * the fixed rail.
 *
 * Every CTA targets a real, verified route:
 *   /find-a-shop  /shop/register  /shop/login  /auth/login
 *   /how-it-works /pricing       /help        /console
 */

const SITE_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://printelyx.cc.cd';

export const metadata: Metadata = {
  title: 'Printelyx — Find Local Print Shops and Order Printing Online',
  description:
    'Discover nearby print shops, upload documents, choose printing options and track your print orders with Printelyx.',
  alternates: { canonical: '/' },
  openGraph: {
    title: 'Printelyx — Find Local Print Shops and Order Printing Online',
    description:
      'Discover nearby print shops, upload documents, choose printing options and track your print orders with Printelyx.',
    url: '/',
    type: 'website',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Printelyx — local printing marketplace' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Printelyx — Find Local Print Shops and Order Printing Online',
    description:
      'Discover nearby print shops, upload documents, choose printing options and track your print orders with Printelyx.',
    images: ['/og.png'],
  },
};

/** Truthful structured data: Organization + WebSite with the real search
 *  entry point (find-a-shop reads ?q=). No invented aggregate ratings. */
const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'Printelyx',
      url: SITE_URL,
      logo: `${SITE_URL}/og.png`,
      description:
        'Local printing marketplace connecting customers with nearby print shops.',
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: SITE_URL,
      name: 'Printelyx',
      publisher: { '@id': `${SITE_URL}/#organization` },
      potentialAction: {
        '@type': 'SearchAction',
        target: {
          '@type': 'EntryPoint',
          urlTemplate: `${SITE_URL}/find-a-shop?q={search_term_string}`,
        },
        'query-input': 'required name=search_term_string',
      },
    },
  ],
};

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <script
        type="application/ld+json"
        // Static, developer-authored JSON — no user input is interpolated.
        // suppressHydrationWarning: browsers normalise script text nodes
        // before React hydrates, which would otherwise raise a false
        // positive mismatch on this node.
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />

      {/* Skip link — first focusable element on the page */}
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-[var(--accent)] px-4 py-2.5 text-[15px] font-semibold text-[var(--on-accent)] focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>

      <MarketingHeader />

      <main id="main" className="flex-1 scroll-mt-16">
        <HeroSection />
        <HowItWorksSection />
        <BenefitsSection />
        <ProductShowcase />
        <ShopkeeperSection />
        <FAQSection />
        <TrustStrip />
      </main>

      <SiteFooter />
      {/* Mobile bottom navigation, same as every other consumer page.
          The footer already carries 84px of bottom padding on mobile,
          so it clears the 64px tab bar. Desktop: the MarketingHeader
          above is the horizontal top nav — no second header needed. */}
      <ConsumerTabBar />
    </div>
  );
}
