import type { Metadata } from 'next';

/** /scan segment layout — client page, metadata lives here. */
export const metadata: Metadata = {
  title: 'Scan QR',
  description: 'Scan a shop QR code to open its print order page instantly.',
  alternates: { canonical: '/scan' },
};

export default function ScanLayout({ children }: { children: React.ReactNode }) {
  return children;
}
