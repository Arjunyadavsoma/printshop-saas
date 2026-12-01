'use client';

import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { CircleCheck, CircleX, LocateFixed } from 'lucide-react';
import {
  Map,
  MapControls,
  MapMarker,
  MapPopup,
  MarkerContent,
  useMap,
} from '@/components/ui/map';
import {
  parseOpenStatus,
  type CustomerLocation,
  type NearbyShop,
} from '@/lib/location/shop-filters';
import { formatRupeesFromPaise } from '@/components/discovery/format';
import { serviceLabel } from '@/components/discovery/ShopCard';

/**
 * ShopMap — MapCN / MapLibre GL edition (Printelyx shop discovery map).
 *
 * - Rendered by /find-a-shop via dynamic import with ssr:false (the MapCN
 *   component touches `window` when it loads MapLibre, so it must never
 *   render on the server).
 * - Basemap: free CARTO vector tiles via the MapCN defaults (positron light /
 *   dark-matter dark — follows the app theme automatically, no API key).
 *   Attribution (© OpenStreetMap contributors © CARTO) is rendered by the
 *   built-in compact control at bottom-right; the Recenter button sits at
 *   bottom-left so the two never collide.
 * - Tile worker is SELF-HOSTED (/maplibre-gl-worker.mjs — see
 *   src/components/ui/map.tsx); no unpkg.com runtime dependency.
 * - Markers come ONLY from real shop coordinates. Shops with null
 *   latitude/longitude are never pinned — they appear in the list only.
 * - Markers are real <button> elements (keyboard focusable, Enter activates)
 *   portal-rendered into the MapLibre marker DOM.
 * - Coordinates follow the MapLibre convention: [longitude, latitude] —
 *   the inverse of the Leaflet edition this file replaces.
 * - One controlled popup (keyed to the selected shop id): selecting a marker
 *   opens it, selecting another marker moves it, closing it never deselects
 *   the shop (the highlighted pin + preview card below keep the selection).
 * - Map init failure (e.g. no WebGL) degrades to a notice via an error
 *   boundary — shop discovery itself never depends on the map.
 * - No route calculation: distances shown are the API's straight-line values.
 */

export interface ShopMapProps {
  /** Shops to pin — only entries with real coordinates are rendered. */
  shops: NearbyShop[];
  /** Customer position when known (leaf-green "you" marker). */
  userLocation: CustomerLocation | null;
  /** Slug/id of the selected shop, if any. */
  selectedId: string | null;
  /** Marker click → parent highlights + scrolls to the card. */
  onSelect: (id: string) => void;
  /** Recenter + fit-bounds target when the user taps "Recenter". */
  onRecenter?: () => void;
}

/* ── Marker visuals ─────────────────────────────────────────────────── */

/**
 * Shop pin — Skylearn sky identity. Resting: white fill, Sky border, soft
 * shadow. Selected: Sky fill, white halo ring, larger, sky-tinted shadow.
 * Non-text UI accents may use pure Sky (3:1 component contrast); the pin
 * itself is a button so colour is never the only signal.
 */
function ShopPin({ selected, name }: { selected: boolean; name: string }) {
  return (
    <button
      type="button"
      aria-label={`${selected ? 'Selected shop: ' : ''}${name}`}
      className="group block outline-none"
      style={{ width: selected ? 28 : 20, height: selected ? 28 : 20 }}
    >
      <span
        className="block h-full w-full rounded-full border-[3px] transition-[width,height,background-color,box-shadow] duration-[240ms] ease-out group-hover:-translate-y-0.5 group-focus-visible:ring-2 group-focus-visible:ring-[var(--sky-deep)] group-focus-visible:ring-offset-2"
        style={{
          background: selected ? 'var(--sky)' : 'var(--surface-elevated)',
          borderColor: 'var(--sky)',
          boxShadow: selected
            ? '0 4px 14px rgba(59, 130, 246, 0.35), 0 0 0 4px var(--sky-soft)'
            : '0 1px 4px rgba(15, 23, 42, 0.25)',
        }}
      />
    </button>
  );
}

/** Customer position — leaf green, distinct from every shop pin. */
function CustomerPin() {
  return (
    <span
      role="img"
      aria-label="Your location"
      className="block rounded-full"
      style={{
        width: 20,
        height: 20,
        background: 'var(--leaf)',
        border: '3px solid var(--surface-elevated)',
        boxShadow: '0 1px 4px rgba(15, 23, 42, 0.3)',
      }}
    />
  );
}

/* ── Popup content — real fields only, never invented data ──────────── */

function OpenStatusChip({ openStatus }: { openStatus: NearbyShop['openStatus'] }) {
  const { isOpen } = parseOpenStatus(openStatus);
  if (isOpen == null) return null;
  if (isOpen) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--leaf-soft)] px-2 py-0.5 text-[12px] font-semibold text-[var(--leaf-deep)]">
        <CircleCheck className="size-3.5" aria-hidden="true" />
        Open now
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--coral-soft)] px-2 py-0.5 text-[12px] font-semibold text-[var(--danger-text)]">
      <CircleX className="size-3.5" aria-hidden="true" />
      Closed
    </span>
  );
}

function ShopPopupBody({ shop }: { shop: NearbyShop }) {
  const distance =
    shop.distanceLabel ??
    (shop.distanceKm != null ? `≈ ${shop.distanceKm} km away` : null);
  const services = (shop.availableServices ?? []).slice(0, 3).map(serviceLabel);
  const extraServices = Math.max(0, (shop.availableServices?.length ?? 0) - 3);
  const priceParts: string[] = [];
  if (shop.pricingSummary?.bwA4PerPage != null) {
    priceParts.push(
      `B&W ${formatRupeesFromPaise(shop.pricingSummary.bwA4PerPage)}/page`,
    );
  }
  if (shop.pricingSummary?.colorA4PerPage != null) {
    priceParts.push(
      `Colour ${formatRupeesFromPaise(shop.pricingSummary.colorA4PerPage)}/page`,
    );
  }

  return (
    <div className="w-[230px] space-y-1.5 text-left sm:w-[250px]">
      <p className="truncate text-sm font-semibold text-[var(--label)]">{shop.name}</p>
      <OpenStatusChip openStatus={shop.openStatus} />
      {shop.address ? (
        <p className="line-clamp-2 text-[13px] text-[var(--label-2)]">{shop.address}</p>
      ) : null}
      {distance ? <p className="text-[13px] text-[var(--label-2)]">{distance}</p> : null}
      {services.length > 0 ? (
        <p className="text-[13px] text-[var(--label-2)]">
          {services.join(' · ')}
          {extraServices > 0 ? ` · +${extraServices} more` : ''}
        </p>
      ) : null}
      {priceParts.length > 0 ? (
        <p className="text-[13px] font-medium text-[var(--label)]">{priceParts.join(' · ')}</p>
      ) : null}
      <a
        href={`/s/${shop.slug}`}
        className="inline-flex items-center gap-1 pt-0.5 text-[13px] font-semibold text-[var(--accent)] underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 rounded-[4px]"
      >
        View shop
      </a>
    </div>
  );
}

/* ── In-map behaviours ──────────────────────────────────────────────── */

/**
 * Pans the map when the selection changes; fits all pins on first load.
 * Coordinates are [lng, lat] (MapLibre convention — the opposite of the
 * Leaflet edition this replaces).
 */
function MapSync({
  shops,
  userLocation,
  selectedId,
}: {
  shops: NearbyShop[];
  userLocation: CustomerLocation | null;
  selectedId: string | null;
}) {
  const { map, isLoaded } = useMap();
  const fittedRef = useRef(false);

  const points = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = [];
    if (userLocation) pts.push([userLocation.lng, userLocation.lat]);
    for (const s of shops) {
      if (s.latitude != null && s.longitude != null) {
        pts.push([s.longitude, s.latitude]);
      }
    }
    return pts;
  }, [shops, userLocation]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    if (selectedId) {
      const shop = shops.find((s) => s.id === selectedId);
      if (shop?.latitude != null && shop?.longitude != null) {
        map.flyTo({
          center: [shop.longitude, shop.latitude],
          zoom: Math.max(map.getZoom(), 15),
          duration: 500,
          // Land the marker in the upper-middle of the viewport so the popup
          // (~180px + tip offset below the marker) fits inside the map
          // instead of overflowing the bottom edge (map is 320–380px tall),
          // while keeping comfortable distance from the top edge too.
          padding: { top: 40, bottom: 180, left: 40, right: 40 },
        });
      }
      return;
    }
    if (!fittedRef.current && points.length > 1) {
      fittedRef.current = true;
      const lngs = points.map((p) => p[0]);
      const lats = points.map((p) => p[1]);
      map.fitBounds(
        [
          [Math.min(...lngs), Math.min(...lats)],
          [Math.max(...lngs), Math.max(...lats)],
        ],
        { padding: 32, duration: 0 },
      );
    }
  }, [map, isLoaded, points, selectedId, shops]);

  return null;
}

/**
 * Renders children only once the map has fully loaded (style included).
 * MapLibre positions markers via the map's projection, which is not ready
 * until the style loads — on a degraded network (basemap style fetch
 * failing) markers would otherwise mount at unprojected coordinates far
 * outside the container. Gating keeps the degraded state clean: no pins
 * until the map is genuinely ready, and the shop list remains the source
 * of truth.
 */
function MapReadyGate({ children }: { children: ReactNode }) {
  const { isLoaded } = useMap();
  if (!isLoaded) return null;
  return <>{children}</>;
}

/**
 * Recenter button — returns the map to the customer (or first shop)
 * position. Flies to the ALREADY-KNOWN coordinates; never requests
 * geolocation or any new permission (the page owns the location flow).
 */
function RecenterButton({ center }: { center: [number, number] }) {
  const { map, isLoaded } = useMap();
  return (
    <button
      type="button"
      disabled={!isLoaded}
      onClick={() => map?.flyTo({ center, zoom: 14, duration: 500 })}
      className="absolute bottom-3 left-3 z-10 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--label)] shadow-card transition-colors duration-[240ms] hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 disabled:opacity-60"
      aria-label="Recenter map on your location"
    >
      <LocateFixed className="size-4" aria-hidden="true" />
      Recenter
    </button>
  );
}

/* ── Error boundary — the map degrades, discovery never breaks ──────── */

class MapErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    // MapLibre init failure (most commonly no WebGL/GPU). Swallow and
    // degrade to the notice below — the shop list is the source of truth
    // for discovery and remains fully usable.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="flex min-h-[280px] flex-col items-center justify-center gap-1 bg-[var(--surface)] px-4 text-center"
          role="status"
        >
          <p className="text-sm font-medium text-[var(--label)]">
            Map couldn&apos;t load on this device
          </p>
          <p className="max-w-[320px] text-[13px] text-[var(--label-2)]">
            The interactive map needs WebGL support. The shop list still works — every shop,
            distance and detail is available there.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ── Main component (same contract as the Leaflet edition) ──────────── */

export function ShopMap({ shops, userLocation, selectedId, onSelect }: ShopMapProps) {
  const located = shops.filter((s) => s.latitude != null && s.longitude != null);
  const selected = shops.find((s) => s.id === selectedId) ?? null;
  const selectedLocated =
    selected && selected.latitude != null && selected.longitude != null ? selected : null;

  // No coordinates anywhere: say so plainly instead of rendering fake pins.
  if (located.length === 0 && !userLocation) {
    return (
      <div
        className="flex min-h-[280px] flex-col items-center justify-center gap-1 rounded-[var(--radius-card)] border border-[var(--hairline)] bg-[var(--surface)] px-4 text-center"
        role="status"
      >
        <p className="text-sm font-medium text-[var(--label)]">No located shops yet</p>
        <p className="max-w-[320px] text-[13px] text-[var(--label-2)]">
          None of the shops listed have shared a map location yet. You can still browse the list
          below and open a shop page.
        </p>
      </div>
    );
  }

  const center: [number, number] = userLocation
    ? [userLocation.lng, userLocation.lat]
    : [located[0].longitude as number, located[0].latitude as number];

  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--hairline)] bg-[var(--surface)]">
      <div className="relative h-[320px] w-full sm:h-[380px]" aria-label="Map of nearby print shops">
        <MapErrorBoundary>
          <Map
            center={center}
            zoom={userLocation ? 14 : 13}
            scrollZoom={false}
          >
            <MapControls position="top-right" showZoom />
            <RecenterButton center={center} />
            <MapSync shops={located} userLocation={userLocation} selectedId={selectedId} />
            <MapReadyGate>
              {userLocation && (
                <MapMarker longitude={userLocation.lng} latitude={userLocation.lat}>
                  <MarkerContent>
                    <CustomerPin />
                  </MarkerContent>
                </MapMarker>
              )}
              {located.map((shop) => (
                <MapMarker
                  key={shop.id}
                  longitude={shop.longitude as number}
                  latitude={shop.latitude as number}
                  onClick={() => onSelect(shop.id)}
                >
                  <MarkerContent>
                    <ShopPin selected={shop.id === selectedId} name={shop.name} />
                  </MarkerContent>
                </MapMarker>
              ))}
              {/* Controlled popup keyed to the selection. closeOnClick MUST
                  stay false: the marker click that opens this popup also
                  bubbles to the map canvas and fires a map "click" — with
                  MapLibre's default closeOnClick the popup races that event
                  and closes itself (reproducible with fast interactions;
                  the MapCN standalone-popup example disables it for exactly
                  this controlled pattern). Closing happens via the X button
                  or by selecting a different shop (the key change moves the
                  popup). focusAfterOpen stays false so opening never steals
                  focus/scrolls the page. */}
              {selectedLocated && (
                <MapPopup
                  key={selectedLocated.id}
                  longitude={selectedLocated.longitude as number}
                  latitude={selectedLocated.latitude as number}
                  closeButton
                  maxWidth="300px"
                  offset={20}
                  closeOnClick={false}
                  focusAfterOpen={false}
                >
                  <ShopPopupBody shop={selectedLocated} />
                </MapPopup>
              )}
            </MapReadyGate>
          </Map>
        </MapErrorBoundary>

        {located.length === 0 && (
          <p className="absolute left-3 top-3 z-10 rounded-full bg-[var(--surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--label)] shadow">
            No located shops yet — showing your location only
          </p>
        )}
      </div>

      {/* Selected-shop preview card */}
      {selected && (
        <div className="border-t border-[var(--hairline)] px-4 py-3">
          <p className="truncate text-sm font-semibold text-[var(--label)]">{selected.name}</p>
          <p className="truncate text-[13px] text-[var(--label-2)]">{selected.address}</p>
          <p className="mt-1 text-[13px] text-[var(--label-2)]">
            {selected.distanceLabel ??
              (selected.distanceKm != null ? `≈ ${selected.distanceKm} km away` : 'Distance not available')}
            {' · '}
            <a href={`/s/${selected.slug}`} className="font-medium text-[var(--accent)] underline">
              View shop
            </a>
          </p>
        </div>
      )}

      <p className="border-t border-[var(--hairline)] px-4 py-2 text-[12px] text-[var(--label-3)]">
        Map data © OpenStreetMap contributors · © CARTO. Distances are approximate straight-line
        distances.
      </p>
    </div>
  );
}

export default ShopMap;
