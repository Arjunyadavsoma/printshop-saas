'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  RefreshCw,
  Loader2,
  Save,
  Check,
  QrCode,
  Store,
  Phone,
  MapPin,
  CreditCard,
  Tag,
  Clock,
  Image as ImageIcon,
  Upload,
  Trash2,
  Download,
  Printer,
  Copy,
  CheckCircle2,
  Info,
  ChevronRight,
  Globe,
} from 'lucide-react';
import type { ShopPricingConfig } from '@platform/core/domain';
import {
  validateShopLocation,
  parseLatitude,
  parseLongitude,
  openStreetMapUrl,
  openStreetMapEmbedUrl,
} from '@/lib/location/validation';
import { PaymentProviderSettings } from '@/components/portal/payment-provider-settings';
import { DetectLocationButton } from '@/components/clear/detect-location-button';
import { ShopPageHeader } from '@/components/clear/shop-page-header';
import { CardSkeleton } from '@/components/shared/loading-skeleton';

/**
 * /shop/shop-profile — the consolidated shop-management page.
 *
 * Everything the shopkeeper can configure about their SHOP (identity,
 * location, business hours, estimated ready time, payment details, UPI QR,
 * shop-ordering QR) lives here as ONE vertically-stacked, individually-carded
 * form — one section after another, label-above-input, full-width rows. Each
 * card saves on its own (same PATCH /api/v1/shops/me contract as before), so
 * a problem in one section never blocks the others.
 *
 * History: this content used to be the tabs of /shop/settings (Profile,
 * Business Hours, Payment, UPI QR, Shop QR). The IA restructure moved
 * them here (left-sidebar destination "Shop profile") so /shop/settings
 * can be website/account settings only. The handlers, API calls,
 * validation and error surfaces below are moved as-is — this file is a
 * reorganization, not a rewrite.
 *
 * Deep links: /shop/shop-profile#profile, #hours, #payment, #upi-qr,
 * #shop-qr (alias #qr) and #location scroll to the matching section —
 * same alias map the old Settings tabs used, so links like the setup
 * checklist's "Shop profile" step keep landing in the right place.
 */

interface ShopInfo {
  id: string;
  name: string;
  slug: string;
  upiId: string;
  paymentProvider: string;
  pricingConfig: ShopPricingConfig;
  address: string;
  phone: string;
  timezone: string;
  isActive: boolean;
  subscriptionTier: string;
  subscriptionExpiresAt: string | null;
  description: string | null;
  businessHours: string | null;
  logoUrl: string | null;
  upiQrStorageKey: string | null;
  hasUpiQr?: boolean;
  servicesJson: string | null;
  paymentPhone: string | null;
  paymentInstructions: string | null;
  cashOnPickup: boolean;
  // Shop location (optional — null until the shopkeeper sets it).
  fullAddress?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationVerified?: boolean;
  locationUpdatedAt?: string | null;
  // Queue wait estimate (research item #8) — minutes per printed page,
  // shown to customers as "Ready in ~N min" in the print studio.
  // Optional: the API defaults them to 1 / 2 (the column defaults).
  minutesPerPageBw?: number;
  minutesPerPageColor?: number;
}

interface QrResponse {
  pngDataUrl: string;
  svgString?: string;
  customerUrl: string;
  slug: string;
  shopName?: string;
}

const DAYS: { key: string; label: string }[] = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
];

const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Calcutta', // Deprecated IANA alias for Kolkata — resolves fine in
  // Intl; kept so shops saved with it still display. Asia/Mumbai and
  // Asia/Delhi are NOT valid IANA zones (Intl.DateTimeFormat throws
  // RangeError) — they were removed because a shop saved with them
  // silently loses timezone-correct "today" analytics.
  'Asia/Karachi',
  'Asia/Dhaka',
  'Asia/Dubai',
  'Asia/Singapore',
  'UTC',
];

type DaySchedule = { open: string; close: string; closed: boolean };
type BusinessHours = Record<string, DaySchedule>;

function parseHours(json: string | null): BusinessHours {
  const fallback: BusinessHours = {
    mon: { open: '09:00', close: '21:00', closed: false },
    tue: { open: '09:00', close: '21:00', closed: false },
    wed: { open: '09:00', close: '21:00', closed: false },
    thu: { open: '09:00', close: '21:00', closed: false },
    fri: { open: '09:00', close: '21:00', closed: false },
    sat: { open: '10:00', close: '20:00', closed: false },
    sun: { open: '10:00', close: '16:00', closed: true },
  };
  if (!json) return fallback;
  try {
    const parsed = JSON.parse(json) as BusinessHours;
    // Merge with defaults so a partial save doesn't lose fields.
    const out: BusinessHours = { ...fallback };
    for (const d of DAYS) {
      if (parsed[d.key]) out[d.key] = { ...fallback[d.key], ...parsed[d.key] };
    }
    return out;
  } catch {
    return fallback;
  }
}

export default function ShopProfilePage() {
  const api = useApiClient();
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [qr, setQr] = useState<QrResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Shop profile · Printelyx';
  }, []);

  // ── Deep-link support ────────────────────────────────────────────────
  // /shop/shop-profile#profile, #hours, #payment, #upi-qr, #shop-qr (or
  // the spec's #qr alias), #location scroll to that section. Same alias
  // map the old Settings tabs used — links that used to open a tab now
  // land on the matching card. Runs ONCE on mount; the scroll itself
  // waits for `loading` to clear because the sections only render once
  // the shop record has arrived.
  const [hashSection, setHashSection] = useState<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = window.location.hash.replace(/^#/, '').toLowerCase();
    if (!raw) return;
    // Map spec-friendly hashes to section element ids.
    const alias: Record<string, string> = {
      profile: 'profile',
      hours: 'hours',
      payment: 'payment',
      'upi-qr': 'upi-qr',
      'shop-qr': 'shop-qr',
      // Spec uses "#qr" → Shop QR section (the actual "qr" is the
      // shop-ordering QR, not the UPI-QR upload).
      qr: 'shop-qr',
      location: 'location',
    };
    const mapped = alias[raw];
    if (mapped) setHashSection(mapped);
  }, []);
  useEffect(() => {
    if (!hashSection || loading) return;
    const el = document.getElementById(hashSection);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setHashSection(null);
  }, [hashSection, loading]);

  // ── Profile form ──
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // ── Shop location ──
  // Kept as strings in the form (inputs are text); parsed + validated on
  // save with the shared validators in @/lib/location/validation. A
  // location is only "verified" when its coordinates came from a
  // successful geocode lookup — hand-typing lat/lng clears the flag.
  const [fullAddress, setFullAddress] = useState('');
  const [city, setCity] = useState('');
  const [locState, setLocState] = useState('');
  const [pincode, setPincode] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [locationVerified, setLocationVerified] = useState(false);
  const [locationUpdatedAt, setLocationUpdatedAt] = useState<string | null>(null);
  const [geocodedName, setGeocodedName] = useState<string | null>(null);
  const [savingLocation, setSavingLocation] = useState(false);
  const [locationSaved, setLocationSaved] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeError, setGeocodeError] = useState<string | null>(null);
  // Errors from validateShopLocation, shown after a save/geocode attempt.
  const [locationFieldErrors, setLocationFieldErrors] = useState<Record<string, string>>({});
  // The coordinates currently on screen, parsed strictly (null = invalid).
  const parsedLat = parseLatitude(latitude);
  const parsedLng = parseLongitude(longitude);
  const coordsValid =
    (latitude.trim() === '' && longitude.trim() === '') ||
    (parsedLat !== null && parsedLng !== null);

  // ── Business hours ──
  const [hours, setHours] = useState<BusinessHours>(() => parseHours(null));
  const [savingHours, setSavingHours] = useState(false);
  const [hoursSaved, setHoursSaved] = useState(false);
  const [hoursError, setHoursError] = useState<string | null>(null);

  // ── Estimated ready time (research item #8) ──
  // Kept as strings in the form (number inputs); parsed + clamped on
  // save. Both fields 0 = hide the "Ready in ~N min" line in the studio
  // (the shopkeeper's opt-out) — see src/lib/queue/wait-estimate.ts.
  const [minutesBw, setMinutesBw] = useState('1');
  const [minutesColor, setMinutesColor] = useState('2');
  const [savingWait, setSavingWait] = useState(false);
  const [waitSaved, setWaitSaved] = useState(false);
  const [waitError, setWaitError] = useState<string | null>(null);

  // ── Payment ──
  const [upiId, setUpiId] = useState('');
  const [paymentPhone, setPaymentPhone] = useState('');
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [cashOnPickup, setCashOnPickup] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentSaved, setPaymentSaved] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // ── UPI QR (uploaded image) ──
  const [upiQrPreview, setUpiQrPreview] = useState<string | null>(null);
  const [upiQrUploading, setUpiQrUploading] = useState(false);
  const [upiQrError, setUpiQrError] = useState<string | null>(null);
  const [upiQrHasImage, setUpiQrHasImage] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [shopR, qrR] = await Promise.all([
        api.request<{ data?: ShopInfo }>('GET', '/api/v1/shops/me'),
        api.request<{ data?: QrResponse }>('GET', '/api/v1/shops/me/qr?format=png'),
      ]);
      if (shopR.status === 200 && shopR.data?.data) {
        const s = shopR.data.data;
        setShop(s);
        setName(s.name);
        setDescription(s.description ?? '');
        setLogoUrl(s.logoUrl ?? '');
        setPhone(s.phone);
        setAddress(s.address);
        setTimezone(s.timezone || 'Asia/Kolkata');
        setHours(parseHours(s.businessHours));
        setUpiId(s.upiId);
        setPaymentPhone(s.paymentPhone ?? '');
        setPaymentInstructions(s.paymentInstructions ?? '');
        setCashOnPickup(s.cashOnPickup);
        setUpiQrHasImage(Boolean(s.upiQrStorageKey));
        setFullAddress(s.fullAddress ?? s.address ?? '');
        setCity(s.city ?? '');
        setLocState(s.state ?? '');
        setPincode(s.pincode ?? '');
        setLatitude(s.latitude != null ? String(s.latitude) : '');
        setLongitude(s.longitude != null ? String(s.longitude) : '');
        setLocationVerified(s.locationVerified ?? false);
        setLocationUpdatedAt(s.locationUpdatedAt ?? null);
        setGeocodedName(null);
        setMinutesBw(String(s.minutesPerPageBw ?? 1));
        setMinutesColor(String(s.minutesPerPageColor ?? 2));
      } else if (shopR.status === 401) {
        setError('Session expired. Please log in again.');
      } else {
        setError('Could not load shop info.');
      }
      if (qrR.status === 200 && qrR.data?.data) {
        setQr(qrR.data.data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  // Load the uploaded UPI QR preview (separate request — only when we have one).
  useEffect(() => {
    if (!shop?.upiQrStorageKey) {
      setUpiQrPreview(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/v1/shops/me/upi-qr', {
          headers: { Authorization: `Bearer ${api.token ?? ''}` },
        });
        if (cancelled) return;
        if (!res.ok) { setUpiQrPreview(null); return; }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        setUpiQrPreview(url);
      } catch {
        setUpiQrPreview(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shop?.upiQrStorageKey, api.token]);

  // ── Save handlers ──
  const saveProfile = async () => {
    setSavingProfile(true);
    setProfileError(null);
    setProfileSaved(false);
    try {
      const body: Record<string, unknown> = {
        name: name.trim(),
        description,
        logoUrl: logoUrl.trim(),
        phone,
        address,
        timezone,
      };
      const r = await api.request<{ data?: ShopInfo; error?: { message?: string } }>(
        'PATCH',
        '/api/v1/shops/me',
        { body },
      );
      if (r.status === 200 && r.data?.data) setShop(r.data.data);
      else {
        setProfileError(r.data?.error?.message ?? `Update failed (HTTP ${r.status}).`);
        return;
      }
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 3000);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSavingProfile(false);
    }
  };

  // ── Save location (separate from the profile save so a location
  // problem never blocks saving the shop name / phone / address) ──
  // Goes through the same PATCH /api/v1/shops/me endpoint; the server
  // stamps locationUpdatedAt and forces locationVerified=false when no
  // coordinates are supplied.
  const saveLocation = async () => {
    const errors = validateShopLocation({ pincode, latitude, longitude });
    setLocationFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setLocationError('Fix the highlighted location fields before saving.');
      return;
    }
    setSavingLocation(true);
    setLocationError(null);
    setLocationSaved(false);
    try {
      const body: Record<string, unknown> = {
        fullAddress: fullAddress.trim() === '' ? null : fullAddress.trim(),
        city: city.trim() === '' ? null : city.trim(),
        state: locState.trim() === '' ? null : locState.trim(),
        pincode: pincode.trim() === '' ? null : pincode.trim(),
        latitude: latitude.trim() === '' ? null : parseLatitude(latitude),
        longitude: longitude.trim() === '' ? null : parseLongitude(longitude),
        // Only true when the coordinates on screen came from geocoding
        // (or were already verified and untouched since loading).
        locationVerified,
      };
      const r = await api.request<{ data?: ShopInfo; error?: { message?: string } }>(
        'PATCH',
        '/api/v1/shops/me',
        { body },
      );
      if (r.status !== 200 || !r.data?.data) {
        setLocationError(r.data?.error?.message ?? `Update failed (HTTP ${r.status}).`);
        return;
      }
      const s = r.data.data;
      setShop(s);
      setLocationVerified(s.locationVerified ?? false);
      setLocationUpdatedAt(s.locationUpdatedAt ?? null);
      setLocationSaved(true);
      setTimeout(() => setLocationSaved(false), 3000);
    } catch (err) {
      setLocationError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSavingLocation(false);
    }
  };

  // ── Geocode the address via Nominatim ──
  // On success the coordinates are filled in AND the location counts as
  // verified; on failure nothing is overwritten and the error names the
  // cause (no result / service down) so the shopkeeper can type the
  // coordinates manually instead.
  const geocodeAddress = async () => {
    const errors = validateShopLocation({ pincode });
    if (Object.keys(errors).length > 0) {
      setLocationFieldErrors(errors);
      setGeocodeError(errors.pincode ?? 'Fix the PIN code before looking up the address.');
      return;
    }
    setGeocoding(true);
    setGeocodeError(null);
    setLocationFieldErrors({});
    try {
      const r = await api.request<{
        data?: { latitude?: number; longitude?: number; displayName?: string };
        error?: { message?: string };
      }>('POST', '/api/v1/shop/location/geocode', {
        body: {
          address: fullAddress.trim(),
          city: city.trim(),
          state: locState.trim(),
          pincode: pincode.trim(),
        },
      });
      if (r.status !== 200 || !r.data?.data || r.data.data.latitude == null || r.data.data.longitude == null) {
        setGeocodeError(r.data?.error?.message ?? `Lookup failed (HTTP ${r.status}).`);
        return;
      }
      setLatitude(String(r.data.data.latitude));
      setLongitude(String(r.data.data.longitude));
      setLocationVerified(true);
      setGeocodedName(r.data.data.displayName ?? null);
    } catch (err) {
      setGeocodeError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setGeocoding(false);
    }
  };

  // Typing coordinates by hand can never leave the location "verified":
  // only a fresh geocode result (or an untouched verified save) counts.
  // Detected coordinates count as hand-entered for the same reason — the
  // device position is accurate only if the shopkeeper is at the shop.
  const onDetectedLocation = (loc: { lat: number; lng: number }) => {
    onLatitudeChange(String(loc.lat.toFixed(6)));
    onLongitudeChange(String(loc.lng.toFixed(6)));
  };
  const onLatitudeChange = (v: string) => {
    setLatitude(v);
    if (locationVerified) setLocationVerified(false);
    setGeocodedName(null);
  };
  const onLongitudeChange = (v: string) => {
    setLongitude(v);
    if (locationVerified) setLocationVerified(false);
    setGeocodedName(null);
  };

  const saveHours = async () => {
    setSavingHours(true);
    setHoursError(null);
    setHoursSaved(false);
    try {
      const body = { businessHours: JSON.stringify(hours) };
      const r = await api.request<{ data?: ShopInfo; error?: { message?: string } }>(
        'PATCH',
        '/api/v1/shops/me',
        { body },
      );
      if (r.status !== 200) {
        setHoursError(r.data?.error?.message ?? `Update failed (HTTP ${r.status}).`);
        return;
      }
      setHoursSaved(true);
      setTimeout(() => setHoursSaved(false), 3000);
    } catch (err) {
      setHoursError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSavingHours(false);
    }
  };

  // ── Save the estimated ready time (research item #8) ──
  // Same PATCH /api/v1/shops/me contract as the other cards. Values are
  // parsed client-side first (whole minutes, 0–600 — mirroring the
  // server's Zod bounds) so a typo surfaces as a field error instead of
  // a generic "Invalid request" from the API.
  const saveWaitEstimate = async () => {
    const bw = Number.parseInt(minutesBw, 10);
    const color = Number.parseInt(minutesColor, 10);
    if (!Number.isInteger(bw) || bw < 0 || bw > 600 || !Number.isInteger(color) || color < 0 || color > 600) {
      setWaitError('Enter whole minutes between 0 and 600 for both fields.');
      return;
    }
    setSavingWait(true);
    setWaitError(null);
    setWaitSaved(false);
    try {
      const body = { minutesPerPageBw: bw, minutesPerPageColor: color };
      const r = await api.request<{ data?: ShopInfo; error?: { message?: string } }>(
        'PATCH',
        '/api/v1/shops/me',
        { body },
      );
      if (r.status !== 200) {
        setWaitError(r.data?.error?.message ?? `Update failed (HTTP ${r.status}).`);
        return;
      }
      // Echo the saved values so the inputs stay in sync with the server.
      if (r.data?.data) {
        setMinutesBw(String(r.data.data.minutesPerPageBw ?? bw));
        setMinutesColor(String(r.data.data.minutesPerPageColor ?? color));
      }
      setWaitSaved(true);
      setTimeout(() => setWaitSaved(false), 3000);
    } catch (err) {
      setWaitError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSavingWait(false);
    }
  };

  const savePayment = async () => {
    setSavingPayment(true);
    setPaymentError(null);
    setPaymentSaved(false);
    try {
      const body = {
        upiId: upiId.trim(),
        paymentPhone: paymentPhone.trim(),
        paymentInstructions,
        cashOnPickup,
      };
      const r = await api.request<{ data?: ShopInfo; error?: { message?: string } }>(
        'PATCH',
        '/api/v1/shops/me',
        { body },
      );
      if (r.status !== 200) {
        setPaymentError(r.data?.error?.message ?? `Update failed (HTTP ${r.status}).`);
        return;
      }
      if (r.data?.data) setShop(r.data.data);
      setPaymentSaved(true);
      setTimeout(() => setPaymentSaved(false), 3000);
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSavingPayment(false);
    }
  };

  // ── UPI QR upload ──
  const uploadQr = async (file: File) => {
    setUpiQrUploading(true);
    setUpiQrError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/v1/shops/me/upi-qr', {
        method: 'POST',
        headers: { Authorization: `Bearer ${api.token ?? ''}` },
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUpiQrError(json?.error?.message ?? `Upload failed (HTTP ${res.status})`);
        return;
      }
      setUpiQrHasImage(true);
      // Refresh the shop record so upiQrStorageKey is current; the preview
      // effect will re-fetch the image once the storage key changes.
      await load();
    } catch (err) {
      setUpiQrError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setUpiQrUploading(false);
    }
  };

  const removeQr = async () => {
    setUpiQrUploading(true);
    setUpiQrError(null);
    try {
      const res = await fetch('/api/v1/shops/me/upi-qr', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${api.token ?? ''}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setUpiQrError(json?.error?.message ?? `Delete failed (HTTP ${res.status})`);
        return;
      }
      setUpiQrHasImage(false);
      setUpiQrPreview(null);
      await load();
    } catch (err) {
      setUpiQrError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setUpiQrUploading(false);
    }
  };

  // ── Shop QR download (PNG / SVG) ──
  const downloadShopQr = async (format: 'png' | 'svg') => {
    if (!shop) return;
    const url = `/api/v1/shops/me/qr?format=${format}${format === 'svg' ? '&download=true' : ''}`;
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${api.token ?? ''}` } });
      if (!res.ok) {
        toast.error('Could not download the QR', {
          description: `The server returned ${res.status}. Please try again.`,
        });
        return;
      }
    if (format === 'png' && qr?.pngDataUrl) {
      // Use the already-loaded data URL (no second fetch).
      const a = document.createElement('a');
      a.href = qr.pngDataUrl;
      a.download = `${shop.slug}-qr.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `${shop.slug}-qr.${format === 'svg' ? 'svg' : 'png'}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
    } catch {
      toast.error('Could not download the QR', {
        description: 'You appear to be offline. Please try again.',
      });
    }
  };

  const copyUrl = async () => {
    if (!qr?.customerUrl) return;
    try {
      await navigator.clipboard.writeText(qr.customerUrl);
      toast.success('Order link copied', { description: qr.customerUrl });
    } catch {
      toast.error('Copy failed', {
        description: 'Please select the link text and copy it manually.',
      });
    }
  };

  const printQr = () => {
    if (!qr?.pngDataUrl) return;
    // M21 fix: previously this used `window.open()` + `w.document.write()`
    // with the shop name + customer URL interpolated directly into the
    // HTML string. If the shop name contained `</script>` or other HTML,
    // it would be interpreted as markup (XSS) — and the opened window
    // inherits the opener's origin, so script execution had full access
    // to the parent app's localStorage (auth tokens).
    //
    // Now we open the print window with `noopener,noreferrer` (the
    // returned handle is null in some browsers, so we re-acquire the
    // document via the second argument to open() — that's the window
    // itself) and build the print document with safe DOM manipulation:
    // `document.createElement()` + `textContent` (NEVER innerHTML) so
    // the shop name and URL are treated as plain text, not HTML.
    //
    // The `noopener` feature also breaks the opener reference, so even if
    // a future bug let script run in the print window, it couldn't reach
    // back into the parent app's storage.
    const printWin = window.open('', '_blank', 'width=480,height=640,noopener,noreferrer');
    if (!printWin) {
      // Popup blocked — surface to the user instead of silently failing.
      toast.error('Popup blocked', {
        description: 'Your browser blocked the print window. Allow popups for this site and try again.',
      });
      return;
    }
    const doc = printWin.document;

    // ── Build the print document entirely with safe DOM APIs ──
    doc.title = `Print QR — ${shop?.name ?? 'Shop'}`;

    // Body styles (no user data here, safe to set via textContent-style APIs)
    const style = doc.createElement('style');
    style.textContent = `
      html, body { margin: 0; padding: 0; }
      body {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        min-height: 100vh;
        font-family: system-ui, -apple-system, sans-serif;
        color: #1f2937;
      }
      h1 { margin: 0 0 8px; font-size: 24px; font-weight: 600; }
      .sub { margin: 0 0 24px; color: #555; font-size: 14px; }
      .url { margin-top: 24px; color: #555; font-size: 12px; word-break: break-all; text-align: center; max-width: 320px; }
      img { width: 300px; height: 300px; }
    `;
    doc.head.appendChild(style);

    // Shop name — textContent, never innerHTML. If the shopkeeper named
    // their shop `<script>alert(1)</script>` this renders as literal text.
    const h1 = doc.createElement('h1');
    h1.textContent = shop?.name ?? 'Shop';
    doc.body.appendChild(h1);

    const sub = doc.createElement('p');
    sub.className = 'sub';
    sub.textContent = 'Scan to start an order';
    doc.body.appendChild(sub);

    // QR image — the src is a data: URL we generated server-side. Setting
    // it via setAttribute('src', ...) is safe (the value is a PNG base64
    // string we control, not user input). The alt text is also plain text.
    const img = doc.createElement('img');
    img.setAttribute('src', qr.pngDataUrl);
    img.setAttribute('alt', 'QR code for the shop order URL');
    doc.body.appendChild(img);

    const urlP = doc.createElement('p');
    urlP.className = 'url';
    // textContent — if the customer URL somehow contained HTML, it would
    // be rendered as text, not parsed as markup.
    urlP.textContent = qr.customerUrl ?? '';
    doc.body.appendChild(urlP);

    // Trigger print after the image has a chance to decode. Without this,
    // some browsers print a blank page because the data: URL image hasn't
    // loaded yet when print() fires synchronously.
    let printed = false; // one-shot guard — 'load' + fallback must not both print
    const doPrint = () => {
      if (printed) return;
      printed = true;
      try {
        printWin.focus();
        printWin.print();
      } catch {
        // Best-effort — the user can also Ctrl+P.
      }
    };
    img.addEventListener('load', doPrint);
    // Fallback in case 'load' already fired (cached image) or fails.
    setTimeout(doPrint, 250);
  };

  // ── Render ──
  if (loading) {
    return (
      <div className="space-y-6">
        <ShopPageHeader
          title="Shop profile"
          description="Everything customers see about your shop — identity, location, hours, payment and QR codes."
        />
        <div className="space-y-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  if (error && !shop) {
    return (
      <div className="space-y-6">
        <ShopPageHeader
          title="Shop profile"
          description="Everything customers see about your shop — identity, location, hours, payment and QR codes."
        />
        <Card className="border-danger/30 bg-danger-soft">
          <CardHeader>
            <CardTitle className="text-base text-danger">Couldn't load shop profile</CardTitle>
            <CardDescription className="text-danger">{error}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => void load()} variant="outline" size="sm" className="min-h-[44px] gap-1.5">
              <RefreshCw className="size-4" /> Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!shop) return null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <ShopPageHeader
        title="Shop profile"
        description="Everything customers see about your shop — identity, location, hours, payment and QR codes. Each section saves on its own."
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} className="min-h-[44px] gap-1.5">
            <RefreshCw className="size-4" /> Reload
          </Button>
        }
      />

      {error && (
        <Card className="border-warning/30 bg-warning-soft">
          <CardContent className="p-4 text-sm text-warning-foreground" role="status">
            <span aria-hidden="true">⚠ </span>
            {error}
          </CardContent>
        </Card>
      )}

      {/* ── 1. Shop identity ──
          One vertically-editable card: label above input, one field per
          row, full width. Changes update what customers see when they
          scan your shop QR code. */}
      <Card id="profile" className="scroll-mt-24 bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Store className="size-4 text-brand" aria-hidden="true" /> Shop identity
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Changes here update what customers see when they scan your shop QR code.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="name">
              <span className="flex items-center gap-1"><Store className="size-3.5" /> Shop name</span>
            </Label>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} disabled={savingProfile} className="h-11 sm:h-9" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              disabled={savingProfile}
              placeholder="A short bio shown on your public shop page."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="logoUrl">
              <span className="flex items-center gap-1"><ImageIcon className="size-3.5" /> Logo URL</span>
            </Label>
            <Input
              id="logoUrl"
              value={logoUrl}
              onChange={(e) => setLogoUrl(e.target.value)}
              placeholder="https://…/logo.png"
              disabled={savingProfile}
              className="h-11 sm:h-9"
            />
            <p className="text-xs text-muted-foreground">
              Paste a public image URL. We don't host image uploads for the logo yet.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="phone">
              <span className="flex items-center gap-1"><Phone className="size-3.5" /> Business phone</span>
            </Label>
            <Input
              id="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91…"
              disabled={savingProfile}
              className="h-11 sm:h-9"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="timezone">
              <span className="flex items-center gap-1"><Globe className="size-3.5" /> Timezone</span>
            </Label>
            <Select value={timezone} onValueChange={setTimezone}>
              <SelectTrigger id="timezone" className="h-11 w-full sm:h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TIMEZONES.map((tz) => (
                  <SelectItem key={tz} value={tz}>{tz}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="address">
              <span className="flex items-center gap-1"><MapPin className="size-3.5" /> Address</span>
            </Label>
            <Input
              id="address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              disabled={savingProfile}
              className="h-11 sm:h-9"
            />
          </div>
          {profileError && (
            <p className="text-sm text-danger" role="alert">
              <span aria-hidden="true">⚠ </span>
              {profileError}
            </p>
          )}
        </CardContent>
        <CardFooter className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:gap-2">
          <Button
            onClick={() => void saveProfile()}
            disabled={savingProfile}
            className="w-full min-h-[44px] gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90 sm:w-auto"
          >
            {savingProfile ? <Loader2 className="size-4 animate-spin" /> : profileSaved ? <Check className="size-4" /> : <Save className="size-4" />}
            {savingProfile ? 'Saving…' : profileSaved ? 'Saved' : 'Save changes'}
          </Button>
          <Badge variant="outline" className="gap-1 self-start sm:self-auto">
            <Tag className="size-3" /> tier: {shop.subscriptionTier}
          </Badge>
        </CardFooter>
      </Card>

      {/* ── 2. Shop location ──
          Full address, city/state/PIN, coordinates — each field its own
          full-width row. Saves through the same PATCH /api/v1/shops/me as
          the identity card (its own Save button so a location error never
          blocks the identity save). Coordinates are optional; a location
          is only "verified" when it came from the map lookup below. */}
      <Card id="location" className="scroll-mt-24 bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <MapPin className="size-4 text-brand" aria-hidden="true" /> Shop location
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Help customers find your shop. Everything here is optional — set as much as you like, and change it any time.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="fullAddress">Full address</Label>
            <Input
              id="fullAddress"
              value={fullAddress}
              onChange={(e) => setFullAddress(e.target.value)}
              placeholder="e.g. Shop 12, 1st Floor, MG Road, Bengaluru"
              disabled={savingLocation}
              className="h-11 sm:h-9"
            />
            <p className="text-xs text-muted-foreground">
              Shown to customers on your shop page and order tracking.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="city">City</Label>
            <Input
              id="city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g. Bengaluru"
              disabled={savingLocation}
              className="h-11 sm:h-9"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="locState">State</Label>
            <Input
              id="locState"
              value={locState}
              onChange={(e) => setLocState(e.target.value)}
              placeholder="e.g. Karnataka"
              disabled={savingLocation}
              className="h-11 sm:h-9"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pincode">PIN code</Label>
            <Input
              id="pincode"
              value={pincode}
              onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="e.g. 560001"
              inputMode="numeric"
              disabled={savingLocation}
              aria-invalid={Boolean(locationFieldErrors.pincode)}
              className="h-11 sm:h-9"
            />
            {locationFieldErrors.pincode && (
              <p className="text-xs text-danger">{locationFieldErrors.pincode}</p>
            )}
          </div>

          {/* Coordinates + map lookup */}
          <div className="space-y-1.5">
            <Label htmlFor="latitude">Latitude</Label>
            <Input
              id="latitude"
              value={latitude}
              onChange={(e) => onLatitudeChange(e.target.value)}
              placeholder="e.g. 12.9716"
              inputMode="decimal"
              disabled={savingLocation}
              aria-invalid={Boolean(locationFieldErrors.latitude)}
              className="h-11 sm:h-9"
            />
            {locationFieldErrors.latitude && (
              <p className="text-xs text-danger">{locationFieldErrors.latitude}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="longitude">Longitude</Label>
            <Input
              id="longitude"
              value={longitude}
              onChange={(e) => onLongitudeChange(e.target.value)}
              placeholder="e.g. 77.5946"
              inputMode="decimal"
              disabled={savingLocation}
              aria-invalid={Boolean(locationFieldErrors.longitude)}
              className="h-11 sm:h-9"
            />
            {locationFieldErrors.longitude && (
              <p className="text-xs text-danger">{locationFieldErrors.longitude}</p>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void geocodeAddress()}
              disabled={geocoding || savingLocation}
              className="min-h-[44px] gap-1.5"
            >
              {geocoding ? <Loader2 className="size-4 animate-spin" /> : <MapPin className="size-4" />}
              {geocoding ? 'Finding on map…' : 'Find on map'}
            </Button>
            <DetectLocationButton
              disabled={savingLocation}
              onDetected={onDetectedLocation}
            />
            {locationVerified ? (
              <Badge variant="outline" className="gap-1 self-start border-success/30 bg-success-soft text-success sm:self-auto">
                <CheckCircle2 className="size-3" /> Location verified
              </Badge>
            ) : (
              <span className="text-xs text-muted-foreground">
                {latitude.trim() || longitude.trim()
                  ? 'Coordinates entered by hand are saved as unverified.'
                  : 'Use “Find on map” to fill in verified coordinates from your address.'}
              </span>
            )}
          </div>
          {geocodedName && (
            <p className="text-xs text-muted-foreground">
              Matched: <span className="text-foreground">{geocodedName}</span> — check it looks right before saving.
            </p>
          )}
          {geocodeError && (
            <p className="text-sm text-danger" role="alert">
              <span aria-hidden="true">⚠ </span>
              {geocodeError}
            </p>
          )}

          {/* Map preview — OpenStreetMap embed, no map library. */}
          {coordsValid && parsedLat !== null && parsedLng !== null && (
            <div className="space-y-1.5">
              <iframe
                title="Map preview of the shop location"
                src={openStreetMapEmbedUrl(parsedLat, parsedLng)}
                className="h-48 w-full rounded-md border border-border"
                loading="lazy"
              />
              <p className="text-xs text-muted-foreground">
                <a
                  href={openStreetMapUrl(parsedLat, parsedLng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-brand hover:underline"
                >
                  Open in OpenStreetMap ↗
                </a>
                {' '}· {parsedLat.toFixed(5)}, {parsedLng.toFixed(5)}
              </p>
            </div>
          )}

          {locationUpdatedAt && (
            <p className="text-xs text-muted-foreground">
              Location last updated {new Date(locationUpdatedAt).toLocaleString('en-IN')}.
            </p>
          )}
          {locationError && (
            <p className="text-sm text-danger" role="alert">
              <span aria-hidden="true">⚠ </span>
              {locationError}
            </p>
          )}
        </CardContent>
        <CardFooter className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:gap-2">
          <Button
            onClick={() => void saveLocation()}
            disabled={savingLocation || geocoding}
            className="w-full min-h-[44px] gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90 sm:w-auto"
          >
            {savingLocation ? <Loader2 className="size-4 animate-spin" /> : locationSaved ? <Check className="size-4" /> : <Save className="size-4" />}
            {savingLocation ? 'Saving…' : locationSaved ? 'Saved' : 'Save location'}
          </Button>
          {locationSaved && (
            <span className="text-xs font-medium text-success">✓ Location saved.</span>
          )}
        </CardFooter>
      </Card>

      {/* Pricing — managed on the Services page (single source of
          truth). This used to be a second editable pricing form
          on Settings, which duplicated /shop/services (same fields, same
          PATCH endpoint) without its price calculator, bulk-rate
          preview or unsaved-changes guard — two editors on one
          dataset invite drift and confusion. The link card below
          keeps Shop profile a valid starting point for pricing edits. */}
      <Link
        href="/shop/services"
        className="flex min-h-[64px] items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 transition-colors hover:border-brand/40 hover:bg-brand/5"
      >
        <span className="flex items-center gap-3">
          <CreditCard className="size-4 text-brand" aria-hidden="true" />
          <span>
            <span className="block text-sm font-semibold text-foreground">Pricing & print services</span>
            <span className="block text-xs text-muted-foreground">
              Per-page rates, duplex and bulk discounts, minimum order value
            </span>
          </span>
        </span>
        <span className="flex items-center gap-1 text-sm font-medium text-brand">
          Manage <ChevronRight className="size-4" aria-hidden="true" />
        </span>
      </Link>

      {/* ── 3. Business hours ──
          The weekly schedule editor — one row per day, open/close times
          side by side inside the day row, closed-day switch. */}
      <Card id="hours" className="scroll-mt-24 bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Clock className="size-4 text-brand" aria-hidden="true" /> Business hours
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Set your weekly schedule. Toggle a day off if you're closed.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {DAYS.map((d) => {
            const sched = hours[d.key];
            return (
              <div
                key={d.key}
                className={`flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between ${
                  sched.closed ? 'border-border bg-muted/40' : 'border-border bg-surface'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Switch
                    checked={!sched.closed}
                    onCheckedChange={(checked) =>
                      setHours((h) => ({ ...h, [d.key]: { ...h[d.key], closed: !checked } }))
                    }
                    aria-label={`Open on ${d.label}`}
                  />
                  <span className="text-sm font-medium">{d.label}</span>
                  {sched.closed && <Badge variant="outline" className="text-xs">Closed</Badge>}
                </div>
                <div className={`flex items-center gap-2 ${sched.closed ? 'opacity-40' : ''}`}>
                  <Input
                    type="time"
                    value={sched.open}
                    onChange={(e) => setHours((h) => ({ ...h, [d.key]: { ...h[d.key], open: e.target.value } }))}
                    disabled={sched.closed}
                    className="h-11 w-full tabular-nums sm:flex-initial sm:w-28"
                    aria-label={`${d.label} opening time`}
                  />
                  <span className="text-xs text-muted-foreground">to</span>
                  <Input
                    type="time"
                    value={sched.close}
                    onChange={(e) => setHours((h) => ({ ...h, [d.key]: { ...h[d.key], close: e.target.value } }))}
                    disabled={sched.closed}
                    className="h-11 w-full tabular-nums sm:flex-initial sm:w-28"
                    aria-label={`${d.label} closing time`}
                  />
                </div>
              </div>
            );
          })}
          {hoursError && (
            <p className="text-sm text-danger" role="alert">
              <span aria-hidden="true">⚠ </span>
              {hoursError}
            </p>
          )}
        </CardContent>
        <CardFooter className="border-t pt-4">
          <Button
            onClick={() => void saveHours()}
            disabled={savingHours}
            className="min-h-[44px] gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90"
          >
            {savingHours ? <Loader2 className="size-4 animate-spin" /> : hoursSaved ? <Check className="size-4" /> : <Save className="size-4" />}
            {savingHours ? 'Saving…' : hoursSaved ? 'Saved' : 'Save hours'}
          </Button>
        </CardFooter>
      </Card>

      {/* ── 4. Estimated ready time (research item #8) ──
          Minutes per printed page — the customer's page count × these
          rates becomes the "Ready in ~N min" line in the print studio
          (see src/lib/queue/wait-estimate.ts). Small card, its own save
          (same PATCH endpoint as every other card here). */}
      <Card id="wait-estimate" className="scroll-mt-24 bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Clock className="size-4 text-brand" aria-hidden="true" /> Estimated ready time
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Used to show customers an estimated ready time while they order.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="minutesBw">Minutes per page (B&amp;W)</Label>
              <Input
                id="minutesBw"
                type="number"
                inputMode="numeric"
                min={0}
                max={600}
                step={1}
                value={minutesBw}
                onChange={(e) => setMinutesBw(e.target.value)}
                disabled={savingWait}
                className="h-11 sm:h-9"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="minutesColor">Minutes per page (colour)</Label>
              <Input
                id="minutesColor"
                type="number"
                inputMode="numeric"
                min={0}
                max={600}
                step={1}
                value={minutesColor}
                onChange={(e) => setMinutesColor(e.target.value)}
                disabled={savingWait}
                className="h-11 sm:h-9"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Customers see “Ready in ~N min” based on their page count and these rates. Set both to 0 to hide the estimate.
          </p>
          {waitError && (
            <p className="text-sm text-danger" role="alert">
              <span aria-hidden="true">⚠ </span>
              {waitError}
            </p>
          )}
        </CardContent>
        <CardFooter className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:gap-2">
          <Button
            onClick={() => void saveWaitEstimate()}
            disabled={savingWait}
            className="w-full min-h-[44px] gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90 sm:w-auto"
          >
            {savingWait ? <Loader2 className="size-4 animate-spin" /> : waitSaved ? <Check className="size-4" /> : <Save className="size-4" />}
            {savingWait ? 'Saving…' : waitSaved ? 'Saved' : 'Save estimate'}
          </Button>
          {waitSaved && (
            <span className="text-xs font-medium text-success">✓ Estimate saved.</span>
          )}
        </CardFooter>
      </Card>

      {/* ── 5. Payment details ──
          Where customers pay you: the UPI ID, payment phone,
          after-payment instructions and cash-on-pickup switch. The
          PROVIDER credentials (PhonePe / Paytm) are managed here too via
          PaymentProviderSettings — exactly as they were at the top of
          the old Settings payment tab. This is different from
          /shop/payment-verification, which owns the acceptance-mode
          selector, Razorpay connect and the Gmail payment reader. */}
      <section id="payment" className="scroll-mt-24 space-y-4">
        <PaymentProviderSettings />
        <Card className="bg-surface">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <CreditCard className="size-4 text-brand" aria-hidden="true" /> Payment details
            </CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              Where customers pay you. The UPI ID is what they send money to.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="upiId">
                <span className="flex items-center gap-1"><CreditCard className="size-3.5" aria-hidden="true" /> UPI ID</span>
              </Label>
              <Input
                id="upiId"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="myshop@okaxis"
                disabled={savingPayment}
                pattern="^[\w.\-]+@[\w.\-]+$"
                className="h-11 text-base sm:h-9"
              />
              <p className="text-xs text-muted-foreground">
                Customers pay directly to this UPI ID. 0% commission on orders — the full amount lands in your account (shop subscription plans are billed separately).
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paymentPhone">
                <span className="flex items-center gap-1"><Phone className="size-3.5" /> Payment phone (for UPI verification)</span>
              </Label>
              <Input
                id="paymentPhone"
                value={paymentPhone}
                onChange={(e) => setPaymentPhone(e.target.value)}
                placeholder="+91…"
                disabled={savingPayment}
                className="h-11 text-base sm:h-9"
              />
              <p className="text-xs text-muted-foreground">
                Separate from the business phone — used only for verifying customer UPI payments.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paymentInstructions">Payment instructions</Label>
              <Textarea
                id="paymentInstructions"
                value={paymentInstructions}
                onChange={(e) => setPaymentInstructions(e.target.value)}
                rows={3}
                disabled={savingPayment}
                placeholder="e.g. Send screenshot of payment to WhatsApp +91…"
              />
              <p className="text-xs text-muted-foreground">
                Shown to the customer after they tap "I've paid" in the order flow.
              </p>
            </div>
            <div className="flex items-start justify-between gap-3 rounded-md border border-border bg-surface p-3">
              <div className="flex flex-col gap-0.5">
                <Label htmlFor="cashOnPickup" className="text-sm font-medium">Cash on pickup</Label>
                <span className="text-xs text-muted-foreground">
                  Allow customers to pay in cash when they collect the order (you still need UPI configured for online payment).
                </span>
              </div>
              <Switch
                id="cashOnPickup"
                checked={cashOnPickup}
                onCheckedChange={setCashOnPickup}
                disabled={savingPayment}
              />
            </div>
            {paymentError && (
              <p className="text-sm text-danger" role="alert">
                <span aria-hidden="true">⚠ </span>
                {paymentError}
              </p>
            )}
          </CardContent>
          <CardFooter className="border-t pt-4">
            <Button
              onClick={() => void savePayment()}
              disabled={savingPayment}
              className="min-h-[44px] gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90"
            >
              {savingPayment ? <Loader2 className="size-4 animate-spin" /> : paymentSaved ? <Check className="size-4" /> : <Save className="size-4" />}
              {savingPayment ? 'Saving…' : paymentSaved ? 'Saved' : 'Save payment'}
            </Button>
          </CardFooter>
        </Card>
      </section>

      {/* ── 6. UPI QR (uploaded image) ── */}
      <Card id="upi-qr" className="scroll-mt-24 bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <ImageIcon className="size-4 text-brand" aria-hidden="true" /> UPI Payment QR
          </CardTitle>
          <CardDescription className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Info className="size-3" aria-hidden="true" /> This is the PAYMENT QR — the one customers scan to send you money. Different from the shop-ordering QR (next section).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start sm:gap-6">
            <div className="flex size-32 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface p-2 sm:size-44">
              {upiQrPreview ? (
                <img src={upiQrPreview} alt="UPI payment QR" className="size-full object-contain" />
              ) : upiQrHasImage ? (
                <div className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  Loading…
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1 text-center text-xs text-muted-foreground">
                  <ImageIcon className="size-6" />
                  No QR uploaded yet
                </div>
              )}
            </div>
            <div className="flex-1 space-y-3">
              <p className="text-xs text-muted-foreground">
                Upload the QR image you generated from your UPI app (GPay/PhonePe/Paytm). Max 5 MB. PNG / JPG / WebP / SVG.
              </p>
              <div className="flex flex-wrap gap-2">
                <label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadQr(f);
                      e.target.value = '';
                    }}
                    disabled={upiQrUploading}
                  />
                  <span
                    className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-md bg-brand px-4 text-sm font-medium text-brand-foreground hover:bg-brand/90 ${
                      upiQrUploading ? 'opacity-50' : ''
                    }`}
                  >
                    {upiQrUploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                    {upiQrHasImage ? 'Replace QR' : 'Upload QR'}
                  </span>
                </label>
                {upiQrHasImage && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void removeQr()}
                    disabled={upiQrUploading}
                    className="min-h-[44px] gap-1.5"
                  >
                    <Trash2 className="size-4" /> Remove
                  </Button>
                )}
              </div>
              {upiQrError && (
                <p className="text-sm text-danger" role="alert">
                  <span aria-hidden="true">⚠ </span>
                  {upiQrError}
                </p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── 7. Shop QR (ordering) ── */}
      <Card id="shop-qr" className="scroll-mt-24 bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <QrCode className="size-4 text-brand" aria-hidden="true" /> Shop Ordering QR
          </CardTitle>
          <CardDescription className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Info className="size-3" aria-hidden="true" /> Customers scan this to open your shop page, upload files, and pay. Generated automatically from your public URL.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-6">
          <div className="flex size-32 shrink-0 items-center justify-center rounded-md border border-border bg-surface p-2 sm:size-44">
            {qr?.pngDataUrl ? (
              <img src={qr.pngDataUrl} alt={`QR for ${shop.name}`} className="size-full object-contain" width={176} height={176} />
            ) : (
              <div className="flex flex-col items-center gap-1 text-center text-xs text-muted-foreground">
                <QrCode className="size-6" aria-hidden="true" />
                QR unavailable
              </div>
            )}
          </div>
          <div className="flex-1 space-y-3">
            <div className="space-y-1">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Customer URL</p>
              <code className="block break-all rounded bg-muted px-2 py-1.5 font-mono text-xs">
                {qr?.customerUrl ?? `/${shop.slug}`}
              </code>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void downloadShopQr('png')} className="min-h-[44px] gap-1.5">
                <Download className="size-4" /> PNG
              </Button>
              <Button variant="outline" size="sm" onClick={() => void downloadShopQr('svg')} className="min-h-[44px] gap-1.5">
                <Download className="size-4" /> SVG
              </Button>
              <Button variant="outline" size="sm" onClick={printQr} className="min-h-[44px] gap-1.5">
                <Printer className="size-4" /> Print
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copyUrl()} className="min-h-[44px] gap-1.5">
                <Copy className="size-4" /> Copy URL
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
