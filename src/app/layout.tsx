import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible, Nunito, JetBrains_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import "./clear.css";
import "./auth.css";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/components/portal/auth-context";
import { PWARegister } from "@/components/pwa/pwa-register";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { ThemeProvider } from "next-themes";
import { ClerkProvider } from "@clerk/nextjs";
import { isClerkEnabled } from "@/lib/clerk";

/**
 * SKYLEARn typography — Printelyx UI transformation.
 *
 * Body: Atkinson Hyperlegible — the spec's non-negotiable dyslexia-friendly
 *   body face (open apertures, distinct b/d/p/q, weighted bottoms). Weights
 *   400/700 are the full released range; UI `font-semibold` (600) resolves to
 *   the nearest available weight (700) rather than a synthetic blur.
 * Display: Nunito — the spec's first fallback for Hubot Sans (a commercial
 *   Monotype face we cannot redistribute). Nunito shares the rounded
 *   terminals and warmth with the full 200–1000 weight range.
 * Mono: JetBrains Mono — timers, scores, codes, tabular data.
 *
 * Exposed canonically as --font-body / --font-display / --font-mono-skylearn,
 * plus legacy aliases --font-inter (body) and --font-manrope (display) so all
 * existing Clear CSS var(--font-instrument)/var(--font-manrope) references
 * resolve to the Skylearn faces without per-file edits.
 */
const atkinson = Atkinson_Hyperlegible({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-body",
  display: "swap",
  fallback: ["Nunito Sans", "Inter", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
});

const nunito = Nunito({
  subsets: ["latin"],
  // Variable mode (no `weight`): Nunito is a variable font (wght 200–1000),
  // so one @font-face per subset covers every weight. Requesting six
  // discrete static instances hit a Turbopack next/font import-map
  // failure in CI ("next/font/google queries have exactly one entry") —
  // variable mode avoids it and is strictly more flexible.
  variable: "--font-display",
  display: "swap",
  fallback: ["Quicksand", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  // Variable mode (no `weight`): JetBrains Mono is a variable font
  // (wght 100–800) so one @font-face per subset covers every weight.
  // Requesting four discrete static instances hit the SAME Turbopack
  // next/font import-map failure in CI ("next/font/google queries have
  // exactly one entry") that Nunito's statics did above — variable mode
  // is the known fix (this failure was blocking the production bundle
  // build in site-audit CI).
  variable: "--font-mono-skylearn",
  display: "swap",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'https://printelyx.cc.cd'),
  title: {
    default: "Printelyx — Local Printing Marketplace",
    template: "%s · Printelyx",
  },
  description:
    "Scan a shop QR, upload files, choose print options, pay via UPI (0% commission), and track your order until pickup.",
  applicationName: "Printelyx",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-source.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    type: "website",
    siteName: "Printelyx",
    title: "Printelyx — Local Printing Marketplace",
    description:
      "Scan a shop QR, upload files, choose print options, pay via UPI (0% commission), and track your order until pickup.",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Printelyx — print without the queue" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Printelyx — Local Printing Marketplace",
    description: "Scan a shop QR, upload files, and pay the print shop directly by UPI. 0% commission.",
    images: ["/og.png"],
  },
  appleWebApp: { capable: true, title: "Printelyx", statusBarStyle: "default" },
  formatDetection: { telephone: false, address: false, email: false },
};

export const viewport: Viewport = {
  // Single light entry: the Clear design has no dark mode (the PDF is
  // light-only and .ref-* hardcodes light colours), so the browser chrome
  // must never advertise a dark theme.
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#3B82F6" }],
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Native bridges for the Printelyx Companion Android app. */}
        <Script src="/native-bridges.js" strategy="beforeInteractive" />
        {/*
          No theme-init script: the previous script added the `dark` class
          whenever the OS preferred dark mode (or a stored 'dark' theme
          existed), which painted the ground outside the light-only
          `.ref-*` / Clear surfaces near-black (#0B0B0D). The Clear design
          has no dark mode, so dark must never be auto-enabled.
        */}
      </head>
      <body
        suppressHydrationWarning
        className={`${atkinson.variable} ${nunito.variable} ${jetbrainsMono.variable} antialiased bg-background text-foreground`}
        style={{
          // Legacy aliases: Clear CSS references var(--font-inter) and
          // var(--font-instrument); both now resolve to the Skylearn body
          // face (Atkinson Hyperlegible). Display face is --font-display.
          ['--font-inter' as string]: 'var(--font-body)',
          ['--font-instrument' as string]: 'var(--font-body)',
        } as React.CSSProperties}
      >
        <AuthProvider>
          {/*
            Light is forced: `forcedTheme="light"` makes next-themes ignore
            both the OS preference and any stored 'dark' choice, and renders
            any ThemeToggle inert. A manual dark toggle cannot work without
            breaking the light-only Clear design (light-only `.ref-*`
            surfaces inside a dark app), so there is no working toggle by
            design. Revisit only if a real dark mode is designed — the
            `.dark` token block in globals.css is kept for that day.
          */}
          <ThemeProvider attribute="class" forcedTheme="light" disableTransitionOnChange>
            {/*
              Clerk (Google sign-in) is mounted only when its publishable
              key is set — the ONLY thing ClerkProvider needs client-side.
              (Previously gated on `isClerkEnabled()`, i.e. publishable AND
              secret keys; but client auth pages gate on the publishable
              key alone, so a half-configured deploy — publishable set,
              secret missing — mounted Clerk components WITHOUT a provider
              and crashed /shop/login. Server-only paths (sso-callback,
              webhook routes) keep using isClerkEnabled(), which requires
              both keys.) Without the publishable key the tree renders
              exactly as before: the JWT email+password login is the only
              sign-in, and no Clerk SDK code runs. Clerk is an additional
              way in during the migration, not a replacement — the JWT
              session behind `withAuth` is unchanged.
            */}
            {process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? (
              <ClerkProvider>{children}</ClerkProvider>
            ) : (
              children
            )}
          </ThemeProvider>
        </AuthProvider>
        <Toaster />
        <PWARegister />
        {/* Sprint 5 (plan §5.11): install prompt timed after the first
            successful order — the component gates itself to customer
            surfaces + the completed-order flag. */}
        <InstallPrompt />
      </body>
    </html>
  );
}
