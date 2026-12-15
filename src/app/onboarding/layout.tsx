import type { Metadata } from 'next';

/** /onboarding is an in-app PWA onboarding screen — never indexed. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
