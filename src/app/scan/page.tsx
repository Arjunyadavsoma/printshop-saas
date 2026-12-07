'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Camera, ChevronRight, Keyboard, VideoOff } from 'lucide-react';
import { AppScreen } from '@/components/clear/app-screen';
import { AppCard, ChevronRow, IconTile } from '@/components/clear/app-ui';
import { extractOrderToken, extractShopSlug } from '@/lib/scan-tokens';
import jsQR from 'jsqr';

/**
 * /scan — "Scan QR" consumer tab (Dec 2026 app-screen redesign, reference:
 * Scan QR@2x).
 *
 * Point the camera at a shop's QR code and go straight to its upload page.
 * Decoding uses jsQR (pure JS, canvas frame grab). Manual-entry fallback
 * for denied camera permission and desktop use — the reference's
 * "Enter a shop or order code" card expands inline to the real form.
 *
 * Camera logic and copy are unchanged from the previous design; only the
 * canvas changed: dark square viewport with white viewfinder brackets and
 * a "Camera is off" pill, plus the full-width "Open camera" CTA.
 */

export default function ScanPage() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'live' | 'denied' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const go = useCallback((slug: string) => { stop(); router.push(`/s/${slug}`); }, [router, stop]);
  const goToOrder = useCallback((token: string) => { stop(); router.push(`/o/${token}`); }, [router, stop]);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setCameraState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        // The <video> element is always mounted, but if the component
        // unmounted during the getUserMedia await, clean up the stream
        // and reset state — otherwise the camera stays "starting" forever
        // with the stream running in the background.
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setCameraState('idle');
        return;
      }
      video.srcObject = stream;
      await video.play();
      setCameraState('live');
      const canvas = canvasRef.current ?? document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) { setCameraState('error'); setCameraError('This browser blocked canvas decoding. Use manual entry below.'); return; }
      let busy = false;
      const tick = () => {
        if (!streamRef.current || !videoRef.current) return;
        if (!busy && videoRef.current.readyState >= 2) {
          busy = true;
          const vw = videoRef.current.videoWidth || 640;
          const vh = videoRef.current.videoHeight || 480;
          const scale = Math.min(1, 640 / Math.max(vw, vh));
          canvas.width = Math.round(vw * scale);
          canvas.height = Math.round(vh * scale);
          ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
          const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
          if (code?.data) {
            // Order QRs first: a bare 6-char token also matches the slug
            // shape, and the /o/ path (or uppercase) is what marks it an
            // order — see src/lib/scan-tokens.ts.
            const token = extractOrderToken(code.data);
            if (token) { goToOrder(token); return; }
            const slug = extractShopSlug(code.data);
            if (slug) { go(slug); return; }
          }
          busy = false;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (cause) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      const name = (cause as { name?: string })?.name;
      if (name === 'NotAllowedError') { setCameraState('denied'); setCameraError('Camera permission was denied. Allow camera access in your browser settings, or use manual entry below.'); }
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') { setCameraState('error'); setCameraError('No camera was found on this device. Use manual entry below.'); }
      else if (name === 'NotReadableError') { setCameraState('error'); setCameraError('The camera is already in use by another app. Close it and try again, or use manual entry below.'); }
      else { setCameraState('error'); setCameraError('Could not start the camera. Use manual entry below.'); }
    }
  }, [go, goToOrder]);

  useEffect(() => stop, [stop]);

  const submitManual = (e?: React.FormEvent) => {
    e?.preventDefault();
    const token = extractOrderToken(manual);
    if (token) { setManualError(null); goToOrder(token); return; }
    const slug = extractShopSlug(manual);
    if (slug) { setManualError(null); go(slug); return; }
    setManualError('That does not look like a Printelyx shop link, order link, or code. Paste the full link (…/s/shop-name or …/o/order-token) or the shop code.');
  };

  const live = cameraState === 'live';

  return (
    <AppScreen
      title="Scan QR"
      subtitle="Point your camera at the poster on the shop counter."
      desktopWidthClass="lg:max-w-[1000px]"
    >
      {/* Desktop (lg+): camera viewport on the left, manual entry + CTA
          vertically centered on the right (balances the square viewport).
          Mobile keeps the exact mockup order (viewport → error → manual →
          link → CTA) — the wrappers are display:contents below lg, so the
          children flow exactly as before. */}
      <div className="lg:grid lg:grid-cols-2 lg:gap-8">
        <div className="contents lg:block">
      {/* ── Camera viewport — dark square with white viewfinder brackets ── */}
      {/* The <video> element is ALWAYS mounted (hidden until live): the
          camera pipeline needs videoRef.current DURING 'starting' to attach
          the getUserMedia stream — conditionally rendering it only when
          'live' left the ref null, so startCamera() bailed at its
          `if (!video) return` guard and the UI was stuck on "Starting the
          camera…" forever with the stream running (reported 2026-12-07).
          The spinner / off states overlay on top of the hidden video. */}
      <div className="relative mt-5 aspect-square w-full overflow-hidden rounded-[24px] bg-[#111214]">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`size-full object-cover${live ? '' : ' invisible'}`}
          aria-label="Camera preview"
        />
        {!live && (
          <div className="absolute inset-0 flex items-center justify-center">
            {cameraState === 'starting' && (
              <div className="flex flex-col items-center gap-3" role="status">
                <span className="size-8 animate-spin rounded-full border-[3px] border-white/25 border-t-white" aria-hidden="true" />
                <span className="text-[15px] text-white/80">Starting the camera…</span>
              </div>
            )}
          </div>
        )}

        {/* Viewfinder corner brackets — inset frame, only the 4 corners drawn */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-[12%]">
          <span className="absolute left-0 top-0 size-11 rounded-tl-[16px] border-l-[5px] border-t-[5px] border-white" />
          <span className="absolute right-0 top-0 size-11 rounded-tr-[16px] border-r-[5px] border-t-[5px] border-white" />
          <span className="absolute bottom-0 left-0 size-11 rounded-bl-[16px] border-b-[5px] border-l-[5px] border-white" />
          <span className="absolute bottom-0 right-0 size-11 rounded-br-[16px] border-b-[5px] border-r-[5px] border-white" />
        </div>

        {/* Status pill — "Camera is off" per the reference */}
        {!live && cameraState !== 'starting' && (
          <span className="absolute bottom-6 left-1/2 inline-flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#3C3F44]/90 px-4 py-2 text-[13px] font-medium text-white">
            <VideoOff className="size-4" aria-hidden="true" />
            Camera is off
          </span>
        )}
      </div>

      {/* Camera permission / hardware errors — real guidance under the viewport */}
      {cameraError && (
        <p className="mt-3 px-1 text-[13px] leading-relaxed text-[var(--label-2)]" role="alert">
          {cameraError}
        </p>
      )}
        </div>

        <div className="contents lg:flex lg:flex-col lg:justify-center">
      {/* ── Enter a shop or order code — expands the real manual-entry form ── */}
      <AppCard className="mt-4 lg:mt-0">
        <ChevronRow
          onClick={() => { setManualOpen((v) => !v); setManualError(null); }}
          expanded={manualOpen}
          ariaLabel="Enter a shop or order code"
          tile={
            <IconTile tone="gray">
              <Keyboard className="size-5" strokeWidth={2} />
            </IconTile>
          }
          title="Enter a shop or order code"
          subtitle="Shop link, order link or code"
          trailing={
            <span className="flex items-center gap-1">
              {!manualOpen && <ChevronRight className="size-5 text-[#9CA3AF]" aria-hidden="true" />}
            </span>
          }
        />
        {manualOpen && (
          <form onSubmit={submitManual} className="space-y-3 border-t border-[var(--hairline)] px-4 py-4">
            <label htmlFor="scan-manual" className="block text-[13px] font-medium text-[var(--label-2)]">
              Shop link, order link, or code
            </label>
            <input
              id="scan-manual"
              type="text"
              value={manual}
              onChange={(e) => { setManual(e.target.value); setManualError(null); }}
              placeholder="printelyx.cc.cd/s/my-shop — or my-shop — or KJDNYN"
              autoComplete="off"
              inputMode="url"
              aria-invalid={manualError ? true : undefined}
              className="h-11 w-full rounded-[14px] border border-transparent bg-[var(--fill)] px-4 text-[15px] text-[var(--label)] placeholder:text-[var(--label-3)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-tint)]"
            />
            {manualError && (
              <p className="text-[13px] leading-relaxed text-[#C0392B]" role="alert">{manualError}</p>
            )}
            <button
              type="submit"
              className="flex h-11 w-full items-center justify-center rounded-[14px] bg-[var(--accent)] text-[15px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              Open shop page
            </button>
            <p className="text-[12px] leading-relaxed text-[var(--label-2)]">
              Every Printelyx shop page lives at <span className="font-mono">/s/&lt;shop-code&gt;</span> — the code is
              printed under the QR code on the shop poster. An order code (like the one on your receipt) opens that
              order&apos;s tracking page instead.
            </p>
          </form>
        )}
      </AppCard>

      {/* Inline link — no poster nearby */}
      <p className="mt-4 text-center text-[14px] text-[var(--label-2)]">
        No poster nearby?{' '}
        <Link href="/find-a-shop" className="font-semibold text-[var(--accent)] hover:underline">
          Find shops near you
        </Link>
      </p>

      {/* ── Primary CTA — sticky above the tab bar on mobile; inline at the
          end of the right column on desktop (no tab bar there) ── */}
      <div className="sticky bottom-[calc(64px+env(safe-area-inset-bottom)+12px)] mt-6 lg:static">
        <button
          type="button"
          onClick={() => {
            if (live) {
              stop();
              setCameraState('idle');
            } else {
              void startCamera();
            }
          }}
          disabled={cameraState === 'starting'}
          className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] text-[16px] font-bold text-white shadow-[0_8px_24px_-8px_rgb(22_101_224_/_0.5)] transition-all hover:bg-[var(--accent-hover)] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-60"
        >
          <Camera className="size-5" strokeWidth={2} aria-hidden="true" />
          {cameraState === 'starting' ? 'Starting…' : live ? 'Stop camera' : 'Open camera'}
        </button>
      </div>
        </div>
      </div>
    </AppScreen>
  );
}
