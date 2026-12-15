'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ConsumerTabBar } from '@/components/clear/consumer-tab-bar';
import { SiteFooter } from '@/components/clear/site-footer';
import { BrandMark } from '@/components/clear/brand-mark';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Download,
  Camera,
  Smartphone,
  Bell,
  ShieldCheck,
  QrCode,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Printer,
} from 'lucide-react';


/** Extract the SHA-256 checksum from the release body (if present). */

const FEATURES = [
  {
    icon: Camera,
    title: 'Native camera scanning',
    description: 'Scan physical documents directly with your phone camera — no browser file picker.',
  },
  {
    icon: Smartphone,
    title: 'Direct UPI payment',
    description: 'Checkout launches your installed UPI app (PhonePe, GPay, Paytm) via native Android Intent.',
  },
  // CL-026: the download page previously PROMISED push notifications
  // ("Get a push notification when your prints are ready") — no FCM
  // sender exists server-side, so no user could ever receive one. The
  // card is now honest about the roadmap instead of selling a shipped
  // feature that isn't.
  {
    icon: Bell,
    title: 'Order updates (coming soon)',
    description:
      'Order-status updates open straight to the live tracking page. Push notifications are in development and will arrive in a future release.',
  },
  // CL-004/CL-026: "Secure token storage" oversold what the app actually
  // does (app-private Preferences, not an encrypted keystore). The claim
  // now describes the real property without the security over-promise.
  {
    icon: ShieldCheck,
    title: 'On-device token storage',
    description:
      'Sign-in stays signed in: your token lives in the app\u2019s private storage on your phone — never in browser localStorage.',
  },
];

const GITHUB_OWNER = 'Arjunyadavsoma';
const GITHUB_REPO = 'printshop-saas';

// AUDIT P1-10: the release lookup used to fetch the GitHub API from the
// browser, which the site's CSP blocks (connect-src) — two console errors
// on every visit and a dead "Fetching the latest build…" state. GitHub's
// stable releases/latest URL reaches the newest APK via a normal
// navigation (no API fetch), so the page links there directly and always
// renders.
const RELEASE_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

export function DownloadAppClient() {
  const releasePageUrl = RELEASE_PAGE_URL; // stable releases/latest URL (navigation, no fetch)
  // The QR code encodes the stable releases/latest URL so a phone camera
  // lands on the newest APK. It is a pre-generated static asset
  // (public/download-qr.png) — the previous api.qrserver.com image failed
  // to load wherever that third-party service is unreachable and logged
  // console errors on the page.
  const qrUrl = '/download-qr.png';

  return (
    <div className="flex min-h-screen flex-col bg-page">
      <header className="border-b border-border bg-[var(--surface)]">
        <div className="mx-auto flex min-h-[64px] max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6">
          {/* P0-6: the one BrandMark lockup — identical to every header. */}
          <BrandMark disc={32} />
          <nav className="flex items-center gap-4 text-sm sm:gap-5" aria-label="Main">
            <Link href="/how-it-works" className="text-muted-foreground hover:text-foreground">
              How it works
            </Link>
            <Link href="/pricing" className="text-muted-foreground hover:text-foreground">
              Pricing
            </Link>
            <Link href="/help" className="text-muted-foreground hover:text-foreground">
              Help
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:py-16">
        {/* Header — Sprint 3 (plan §5.8): the page is FOR PRINT SHOPS, and
            customers are told clearly they don't need an app to order. */}
        <div className="text-center space-y-4 mb-10">
          <div className="inline-flex items-center gap-2.5">
            <div className="inline-flex size-16 items-center justify-center rounded-2xl bg-brand text-brand-foreground shadow-lg">
              <span className="text-2xl font-bold">P</span>
            </div>
          </div>
          <p className="text-sm font-semibold tracking-tight text-muted-foreground">Printelyx</p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
            Companion apps for print shops
          </h1>
          <p className="text-lg text-muted-foreground max-w-xl mx-auto">
            Tools for running your shop: the Android companion (camera scanning, UPI payment,
            live order tracking) and the Windows agent that prints every paid order on your
            shop PC.
          </p>
          <div className="mx-auto max-w-xl rounded-xl border border-border bg-[var(--surface)] px-4 py-3 text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">Ordering as a customer?</span>{' '}
            You don&apos;t need to install anything — ordering works in your browser at{' '}
            <Link href="/find-a-shop" className="font-medium text-brand hover:underline">printelyx.cc.cd</Link>.
          </div>
          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Smartphone className="size-4" aria-hidden="true" />
            <span>Android 7.0 or newer</span>
            <span aria-hidden="true">·</span>
            <span>~8 MB APK</span>
          </div>
        </div>

        {/* Download card */}
        <Card className="border-border bg-surface shadow-sm mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Download className="size-5 text-brand" aria-hidden="true" />
              Download the Android app
            </CardTitle>
            <CardDescription>
              Latest checked release · Android 7.0 or newer · about 8 MB. The
              version number, file size and SHA-256 checksum are listed on the
              release page — verify them before installing.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {(
              <>
                <div className="flex flex-col sm:flex-row gap-6 items-start">
                  {/* QR code */}
                  {/* QR code — the white tile is intentional: a QR code
                      needs a white background to scan, in either theme.
                      (Diagnosis §4.1 flagged bg-white here; changing it
                      to the dark surface token would break scanning.) */}
                  {qrUrl && (
                    <div className="flex flex-col items-center gap-2 shrink-0">
                      <div className="size-60 rounded-lg border border-border bg-white p-3 flex items-center justify-center">
                        <img
                          src={qrUrl}
                          alt="QR code linking to the APK download"
                          width={240}
                          height={240}
                          className="size-full object-contain"
                        />
                      </div>
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <QrCode className="size-3" aria-hidden="true" />
                        Scan to download on your phone
                      </p>
                    </div>
                  )}

                  {/* Download button + metadata */}
                  <div className="flex-1 space-y-3 w-full">
                    <a href={releasePageUrl} target="_blank" rel="noopener noreferrer">
                      <Button
                        className="w-full min-h-[48px] gap-2 bg-brand text-brand-foreground hover:bg-brand-hover"
                        size="lg"
                      >
                        <Download className="size-5" aria-hidden="true" />
                        Download APK
                      </Button>
                    </a>
                    <div className="space-y-1 text-sm text-muted-foreground">
                      <p className="flex items-center gap-2">
                        <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
                        Source: <span className="font-medium text-foreground">GitHub Releases (latest build)</span>
                      </p>
                      <p className="flex items-center gap-2">
                        <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
                        Integrity: <span className="font-medium text-foreground">compare the checksum on the release page</span>
                      </p>
                    </div>
                    <Link
                      href={releasePageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
                    >
                      View release notes and checksum on GitHub
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Install instructions */}
        <Card className="border-border bg-surface shadow-sm mb-6">
          <CardHeader>
            <CardTitle>Install instructions</CardTitle>
            <CardDescription>
              This app is distributed outside the Play Store for now, so Android
              asks you to allow the install once. Every release lists its
              version, size and SHA-256 checksum — verify it on the release
              page if you want extra assurance before installing.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3">
              {[
                { step: 'Download the APK', detail: 'Tap "Download APK" above or scan the QR code with your phone camera.' },
                { step: 'Open the downloaded file', detail: 'Tap the notification or find it in your Downloads folder.' },
                { step: 'Allow install from this source', detail: 'Android will prompt "For your security, your phone is not allowed to install unknown apps from this source." Tap Settings → enable "Allow from this source".' },
                { step: 'Install', detail: 'Tap "Install" and wait ~10 seconds for the installation to complete.' },
                { step: 'Open Printelyx Companion', detail: 'Find it in your app drawer. The app loads your print shop\'s web app with native camera + UPI + live order tracking.' },
              ].map((item, i) => (
                <li key={i} className="flex gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground text-sm font-bold">
                    {i + 1}
                  </span>
                  <div className="space-y-0.5 pt-0.5">
                    <p className="text-sm font-medium text-foreground">{item.step}</p>
                    <p className="text-sm text-muted-foreground">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>

        {/* PrintEXE Desktop Agent (Windows) — the shop PC print daemon */}
        <Card className="border-border bg-surface shadow-sm mb-6" id="desktop-agent">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Printer className="size-5 text-brand" aria-hidden="true" />
              PrintEXE Desktop Agent — Windows
            </CardTitle>
            <CardDescription>
              Run this once on the shop PC and every paid order prints automatically on your printers — no browser tab, no clicks. Connects outbound-only; works behind any firewall.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <a href="/api/v1/downloads/native-printer" download>
              <Button
                className="w-full min-h-[48px] gap-2 bg-brand text-brand-foreground hover:bg-brand-hover"
                size="lg"
              >
                <Download className="size-5" aria-hidden="true" />
                Download Desktop Agent (ZIP)
              </Button>
            </a>
            <ol className="space-y-3">
              {[
                { step: 'Install Node.js 22+', detail: 'One-time setup. Download from nodejs.org and run the installer.' },
                { step: 'Extract the ZIP', detail: 'Move the native-printer folder somewhere permanent, e.g. C:\\Printelyx\\native-printer, then run npm install inside it.' },
                { step: 'Pair with your shop', detail: 'Open your Shop dashboard → Devices → Add device and copy the pairing ticket. On the PC run: node index.js cloud --ticket=PASTE_TICKET --api=https://your-printelyx-site' },
                { step: 'Leave it running', detail: 'It stays connected to your shop PC, picks up new paid orders within seconds, checks every file for errors, and reports print results back to your live queue board.' },
              ].map((item, i) => (
                <li key={i} className="flex gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground text-sm font-bold">
                    {i + 1}
                  </span>
                  <div className="space-y-0.5 pt-0.5">
                    <p className="text-sm font-medium text-foreground">{item.step}</p>
                    <p className="text-sm text-muted-foreground">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="text-xs text-muted-foreground">
              On Linux/macOS you can run the same agent with Bun: see mini-services/print-agent in the repository. macOS and Linux use the system CUPS printer queue.
            </p>
          </CardContent>
        </Card>

        {/* Features */}
        <div className="grid gap-4 sm:grid-cols-2 mb-10">
          {FEATURES.map((f) => (
            <Card key={f.title} className="border-border bg-surface">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
                    <f.icon className="size-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-foreground">{f.title}</p>
                    <p className="text-sm text-muted-foreground">{f.description}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Footer link back to the app */}
        <div className="text-center">
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
          >
            <ArrowRight className="size-3" aria-hidden="true" />
            Back to the web app
          </Link>
        </div>
      </main>
      {/* P0-6 / Sprint 1: the shared SiteFooter — same lockup, same link
          groups as every public page (replaced the bare link-row footer). */}
      <SiteFooter />
      {/* Mobile bottom navigation, same as every other public page. The
          shared SiteFooter's mobile padding clears the 64px tab bar. */}
      <ConsumerTabBar />
    </div>
  );
}
