import type { Metadata } from 'next';

/** /welcome is a post-login splash (auto-redirecting) — never indexed. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function WelcomeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
