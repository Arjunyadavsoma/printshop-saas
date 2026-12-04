import { Accordion } from '@/components/clear/accordion';

/**
 * FAQSection — nine questions, every answer reflecting ACTUAL product
 * behaviour verified in the codebase:
 *
 *  - Formats: .pdf .jpg .jpeg .png .webp .heic .docx .pptx .xlsx
 *    (clear/upload-dropzone DEFAULT_ACCEPT).
 *  - B&W / Colour / Mix presets with per-page colour selection
 *    (CustomerOrderFlowV2).
 *  - Pricing: shop per-page rates + live total before payment.
 *  - Tracking: /track, pickup code, Placed → Collected lifecycle.
 *  - Shopkeeper: /shop/register wizard; PrintEXE is the Windows
 *    companion; customers need NO software (browser/PWA only).
 *
 * Uses the Clear Accordion (WAI-ARIA pattern, keyboard operable,
 * reduced-motion aware) in self-managed mode.
 */

export const FAQ_ITEMS: { q: string; a: string }[] = [
  {
    q: 'What is Printelyx?',
    a: 'Printelyx is a local printing marketplace. You find nearby print shops, upload your documents, choose print options like black-and-white or colour, pay the shop directly by UPI, and collect your prints with a pickup code.',
  },
  {
    q: 'How do I find a nearby print shop?',
    a: 'Open "Find a print shop" and allow location access to see shops sorted by distance, or search by shop name. You can filter by services and shops that are open right now.',
  },
  {
    q: 'Which document formats can I upload?',
    a: 'PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx) and images (.jpg, .png, .webp, .heic). Multi-page documents get a page-by-page preview before you order.',
  },
  {
    q: 'Can I choose black-and-white or colour printing?',
    a: 'Yes. Every document offers three modes: all black-and-white, all colour, or Mix mode, where you select exactly which pages print in colour and which in black-and-white.',
  },
  {
    q: 'Can I see pricing before placing an order?',
    a: 'Always. Each shop lists its per-page rates upfront, and your exact total — including every option you picked — updates live before you pay anything.',
  },
  {
    q: 'How can I track my order?',
    a: 'Every order has a tracking page showing its progress: placed, paid, printing and ready for pickup. When it is ready, show your pickup code at the shop counter to collect.',
  },
  {
    q: 'How can a print shop join Printelyx?',
    a: 'Register your shop with "Explore Printelyx for shops" — a short wizard sets up your account, shop profile, services and pricing. There is no commission: customers pay you directly by UPI.',
  },
  {
    q: 'What is PrintEXE?',
    a: 'PrintEXE is the Windows companion app for shopkeepers. It connects your shop PC and printers to your online queue, so orders sent through Printelyx print on your own machines.',
  },
  {
    q: 'Do I need to install software to order as a customer?',
    a: 'No. Ordering works entirely in your browser — on your phone or computer. PrintEXE is only for shopkeepers running the printers.',
  },
];

export function FAQSection() {
  return (
    <section aria-labelledby="faq-heading" className="border-t border-[var(--hairline)] bg-[var(--surface)]">
      <div className="mx-auto w-full max-w-[820px] px-4 py-16 sm:py-20 lg:px-8">
        <div className="text-center">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
            FAQ
          </p>
          <h2
            id="faq-heading"
            className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)] sm:text-[34px]"
          >
            Questions, answered
          </h2>
        </div>

        <div className="mt-10 divide-y divide-[var(--hairline)] rounded-2xl border border-[var(--hairline)] bg-white">
          {FAQ_ITEMS.map((item) => (
            <Accordion key={item.q} title={item.q}>
              <p className="pb-1 text-[14.5px] leading-relaxed text-[var(--label-2)]">{item.a}</p>
            </Accordion>
          ))}
        </div>

        <p className="mt-6 text-center text-[14px] text-[var(--label-2)]">
          Still unsure?{' '}
          <a
            href="/help"
            className="font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
          >
            Visit the help centre
          </a>
          .
        </p>
      </div>
    </section>
  );
}

export default FAQSection;
