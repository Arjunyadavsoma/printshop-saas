'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * /welcome — PWA splash + role router (blueprint Phase 4 / Part D §1).
 *
 * Full-screen coral splash with balloon SVGs, wordmark + tagline, and a
 * bottom spinner. Once stored auth resolves it waits out a minimum splash
 * time (1.2 s) plus the exit animation (380 ms) and routes by role:
 *   admin → /admin · customer → / · owner/staff → /shop/dashboard
 *   guest already onboarded → / · brand-new visitor → /onboarding
 *
 * No buttons, no API — the routing decision is made purely from stored
 * credentials (the same localStorage keys AuthProvider reads) plus the
 * onboarding-complete marker /onboarding writes. If auth never becomes
 * ready the splash simply stays (per spec) — there is no silent fallback
 * that could bounce an authenticated user to the wrong surface.
 */

const MIN_SPLASH_MS = 1200;
const EXIT_ANIM_MS = 380;
const ROLE_KEY = 'printshop_role';
const TOKEN_KEY = 'printshop_token';
const ONBOARDED_KEY = 'printelyx_onboarded';

export default function WelcomePage() {
  const router = useRouter();
  const [exiting, setExiting] = useState(false);
  const routedRef = useRef(false);

  const route = useCallback(() => {
    if (routedRef.current) return;
    routedRef.current = true;

    let role: string | null = null;
    let hasToken = false;
    try {
      role = localStorage.getItem(ROLE_KEY);
      hasToken = Boolean(localStorage.getItem(TOKEN_KEY));
    } catch { /* storage unavailable — treat as new visitor */ }

    let target = '/';
    if (hasToken && role) {
      if (role === 'admin') target = '/admin';
      else if (role === 'customer') target = '/';
      else if (role === 'owner' || role === 'staff') target = '/shop/dashboard';
      else target = '/';
    } else {
      // Guest — onboarded guests go home, brand-new visitors see the
      // 3-page intro carousel once (it marks this key on Get Started/Skip).
      let onboarded = false;
      try { onboarded = localStorage.getItem(ONBOARDED_KEY) === '1'; } catch {}
      if (!onboarded) target = '/onboarding';
    }

    // Exit animation first, then navigate.
    setExiting(true);
    setTimeout(() => router.replace(target), EXIT_ANIM_MS);
  }, [router]);

  useEffect(() => {
    const t = setTimeout(() => { void route(); }, MIN_SPLASH_MS);
    return () => clearTimeout(t);
  }, [route]);

  return (
    <main
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[var(--coral)] text-white transition-all duration-[380ms] ease-out ${
        exiting ? 'pointer-events-none scale-[1.04] opacity-0' : ''
      }`}
      aria-label="Printelyx welcome"
    >
      {/* Balloons — decorative, one per side, slow float */}
      <svg className="pointer-events-none absolute left-[8%] top-[16%] h-24 w-16 motion-safe:animate-[float_6s_ease-in-out_infinite]" viewBox="0 0 64 96" fill="none" aria-hidden="true">
        <ellipse cx="32" cy="30" rx="22" ry="27" fill="currentColor" opacity="0.35" />
        <path d="M32 57c-3 6-3 12 0 18 3-6 3-12 0-18z" fill="currentColor" opacity="0.5" />
        <path d="M32 75c0 8-2 14-6 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-white/70" />
      </svg>
      <svg className="pointer-events-none absolute right-[10%] top-[24%] h-20 w-14 motion-safe:animate-[float_7s_0.8s_ease-in-out_infinite]" viewBox="0 0 64 96" fill="none" aria-hidden="true">
        <ellipse cx="32" cy="30" rx="22" ry="27" fill="currentColor" opacity="0.3" />
        <path d="M32 57c-3 6-3 12 0 18 3-6 3-12 0-18z" fill="currentColor" opacity="0.45" />
        <path d="M32 75c0 8 2 14 6 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-white/50" />
      </svg>

      {/* Wordmark + tagline */}
      <div className="flex flex-col items-center gap-3 px-6 text-center">
        <span className="font-[family-name:var(--font-display)] text-5xl font-extrabold tracking-tight drop-shadow-sm">
          Printelyx
        </span>
        <span className="max-w-[26ch] text-[15px] font-medium leading-relaxed text-white/85">
          Print from your phone. Collect with a token. No queue at the counter.
        </span>
      </div>

      {/* Bottom spinner — informational only */}
      <div className="absolute bottom-[12%] flex flex-col items-center gap-2" role="status">
        <span className="size-7 animate-spin rounded-full border-[3px] border-white/30 border-t-white" aria-hidden="true" />
        <span className="text-[13px] font-medium text-white/70">Getting things ready…</span>
      </div>

      <style jsx global>{`
        @keyframes float {
          0%, 100% { transform: translateY(0) rotate(-4deg); }
          50% { transform: translateY(-10px) rotate(4deg); }
        }
      `}</style>
    </main>
  );
}
