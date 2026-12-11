import { LeafletContext, createLeafletContext } from "@react-leaflet/core";
import L from "leaflet";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { GeoJsonObject } from "geojson";
import { AttributionControl, Circle, CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";

import { api } from "../api/client";
import type { LatLon } from "../api/types";
import { MapUIContext, useMapUI } from "../context/MapContext";
import { lastKnownPosition } from "../hooks/useGeolocation";
import { isDesktop } from "../hooks/useIsDesktop";
import { DEFAULT_CENTER } from "../lib/constants";

/** Height reserved for the floating top bar. */
const TOP_BAR_PX = 72;

/** Space hidden at the top of the map (no floating top bar on large screens). */
function topInset() {
  return isDesktop() ? 16 : TOP_BAR_PX;
}

type TileConfig = { tile_url: string; attribution: string; provider?: string; fallback?: TileConfig | null };

/** OpenStreetMap's standard tiles (no key): used if /api/config/ cannot be reached, or when CARTO tiles fail. */
const OSM_TILES: TileConfig = {
  tile_url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  provider: "osm",
};

/** Tiles failing before this many load fine: CARTO is down (or refuses us), switch to the fallback. */
const TILE_ERRORS_BEFORE_FALLBACK = 6;

/**
 * Tile URL comes from the backend at runtime (CARTO by default, OpenStreetMap when the server finds CARTO not
 * working), so the key lives only in srcs/.env. If CARTO tiles still fail in the browser, `onTileError` switches
 * to the fallback.
 */
function useTileConfig() {
  const [tiles, setTiles] = useState<TileConfig | null>(null);
  const stats = useRef({ errors: 0, loads: 0 });
  useEffect(() => {
    api<{ map: TileConfig }>("/config/")
      .then((config) => setTiles(config.map))
      .catch(() => setTiles(OSM_TILES));
  }, []);
  const onTileLoad = useCallback(() => {
    stats.current.loads += 1;
  }, []);
  const onTileError = useCallback(() => {
    const s = stats.current;
    s.errors += 1;
    if (s.errors >= TILE_ERRORS_BEFORE_FALLBACK && s.errors > s.loads)
      setTiles((current) => {
        if (!current?.fallback) return current;
        console.warn("Map tiles failing, switching to OpenStreetMap");
        return current.fallback;
      });
  }, []);
  return { tiles, onTileLoad, onTileError };
}

/** Full-screen map, always mounted behind the whole app. */
export function MapShell({ children }: { children: ReactNode }) {
  const [map, setMap] = useState<L.Map | null>(null);
  const { tiles, onTileLoad, onTileError } = useTileConfig();
  const sheetHeight = useRef(0);
  const sheetLeft = useRef(0);
  const focus = useRef<{ point: [number, number]; zoom: number } | null>(null);
  const flying = useRef(false);
  const recenterTimer = useRef<number | undefined>(undefined);
  const initial = useMemo(() => lastKnownPosition(), []);

  // The sheet grew or shrank (content loaded, collapsed…): keep the focused point in the middle of the free space.
  // Debounced, so it runs once the sheet has settled (height transition, several loads in a row).
  const sheetChanged = useCallback(() => {
    if (!map) return;
    window.clearTimeout(recenterTimer.current);
    recenterTimer.current = window.setTimeout(() => {
      const f = focus.current;
      if (!f) return;
      const target = visibleCenter(map, f.point, f.zoom, sheetHeight.current ?? 0, sheetLeft.current ?? 0);
      const shift = map.project(target, f.zoom).subtract(map.project(map.getCenter(), f.zoom));
      if (map.getZoom() === f.zoom && Math.abs(shift.x) < 2 && Math.abs(shift.y) < 2) return;
      flying.current = true;
      map.flyTo(target, f.zoom, { duration: 0.35 });
    }, 200);
  }, [map]);

  // The user moving or zooming the map themselves: stop keeping the point centered.
  useEffect(() => {
    if (!map) return;
    const release = () => {
      if (!flying.current) focus.current = null;
    };
    const settled = () => {
      flying.current = false;
    };
    const dragged = () => {
      focus.current = null;
    };
    map.on("zoomstart", release);
    map.on("dragstart", dragged);
    map.on("moveend", settled);
    return () => {
      map.off("zoomstart", release);
      map.off("dragstart", dragged);
      map.off("moveend", settled);
      window.clearTimeout(recenterTimer.current);
    };
  }, [map]);

  const ui = useMemo(() => ({ map, sheetHeight, sheetLeft, focus, flying, sheetChanged }), [map, sheetChanged]);

  return (
    <MapUIContext.Provider value={ui}>
      <div className="fixed inset-0 overflow-hidden bg-zinc-100">
        <MapContainer
          ref={setMap}
          center={initial ?? DEFAULT_CENTER}
          zoom={initial ? 15 : 12}
          className="absolute inset-0 z-0"
          zoomControl={false}
          attributionControl={false}
          preferCanvas
        >
          {tiles && (
            <TileLayer
              key={tiles.tile_url}
              attribution={tiles.attribution}
              url={tiles.tile_url}
              maxZoom={20}
              maxNativeZoom={tiles.provider === "osm" ? 19 : 18}
              eventHandlers={{ tileload: onTileLoad, tileerror: onTileError }}
            />
          )}
          <AttributionControl position="topright" prefix={false} />
        </MapContainer>
        {children}
      </div>
    </MapUIContext.Provider>
  );
}

/** Draw react-leaflet layers on the background map from anywhere in the app. */
export function MapLayers({ children }: { children: ReactNode }) {
  const { map } = useMapUI();
  const ctx = useMemo(() => (map ? createLeafletContext(map) : null), [map]);
  if (!ctx) return null;
  return <LeafletContext.Provider value={ctx}>{children}</LeafletContext.Provider>;
}

/** Center of the part of the map that is not hidden by the top bar and the sheet (bottom, or left on large screens). */
function visibleCenter(map: L.Map, target: L.LatLngExpression, zoom: number, sheetHeight: number, sheetLeft: number): L.LatLng {
  const offsetY = (sheetHeight - topInset()) / 2;
  const offsetX = -sheetLeft / 2;
  return map.unproject(map.project(target, zoom).add([offsetX, offsetY]), zoom);
}

export function useFlyTo() {
  const { map, sheetHeight, sheetLeft, focus, flying } = useMapUI();
  return (point: [number, number], zoom?: number) => {
    if (!map) return;
    const z = zoom ?? Math.max(map.getZoom(), 16);
    focus.current = { point, zoom: z };
    flying.current = true;
    map.flyTo(visibleCenter(map, point, z, sheetHeight.current ?? 0, sheetLeft.current ?? 0), z, { duration: 0.6 });
  };
}

/** Fit the view to the given points (above the sheet) whenever `fitKey` changes. */
export function FitBounds({ points, fitKey, maxZoom = 17 }: { points: [number, number][]; fitKey: string; maxZoom?: number }) {
  const map = useMap();
  const { sheetHeight, sheetLeft, focus, flying } = useMapUI();
  const flyTo = useFlyTo();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      flyTo(points[0], Math.max(map.getZoom(), 15));
      return;
    }
    focus.current = null; // a set of points, not one point to keep centered
    flying.current = true;
    map.flyToBounds(L.latLngBounds(points), {
      // Never reserve more than 70 % of the width for the side panel either.
      paddingTopLeft: [24 + Math.min(sheetLeft.current ?? 0, map.getSize().x * 0.7), topInset() + 8],
      // A tall sheet on a short screen would leave a sliver of map: never reserve more than 60 % of it.
      paddingBottomRight: [24, Math.min((sheetHeight.current ?? 0) + 16, map.getSize().y * 0.6)],
      maxZoom,
      duration: 0.6,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, map]);
  return null;
}

/** Fly to `point` whenever it changes. */
export function FlyTo({ point, zoom }: { point: [number, number] | null; zoom?: number }) {
  const flyTo = useFlyTo();
  const key = point ? `${point[0]},${point[1]}` : "";
  useEffect(() => {
    if (point) flyTo(point, zoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

export function MapClick({ onClick }: { onClick: (p: LatLon) => void }) {
  useMapEvents({ click: (e) => onClick({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

export function UserPosition({ position }: { position: (LatLon & { accuracy: number }) | null }) {
  if (!position) return null;
  const center: [number, number] = [position.lat, position.lon];
  return (
    <>
      {position.accuracy < 300 && (
        <Circle
          center={center}
          radius={position.accuracy}
          interactive={false}
          pathOptions={{ color: "#2563eb", weight: 1, opacity: 0.4, fillOpacity: 0.08 }}
        />
      )}
      <CircleMarker
        center={center}
        radius={8}
        interactive={false}
        pathOptions={{ color: "white", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }}
      />
    </>
  );
}

export function stopIcon(label: string | number, color: string, current = false, size = 28, count = 1): L.DivIcon {
  const badge = count > 1 ? `<span class="stop-count">${count}</span>` : "";
  return L.divIcon({
    className: "",
    html: `<div class="stop-marker${current ? " current" : ""}" style="background:${color};width:${size}px;height:${size}px">${label}${badge}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

const PIN_ICONS = {
  start: '<polygon points="7 4 19 12 7 20 7 4" fill="currentColor"/>',
  end: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" fill="currentColor"/><line x1="4" x2="4" y1="22" y2="15"/>',
  center: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  place: '<path d="M20 10c0 5-8 12-8 12s-8-7-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function PinMarker({
  point,
  color,
  label,
  kind = "place",
}: {
  point: LatLon;
  color: string;
  label: string;
  kind?: keyof typeof PIN_ICONS;
}) {
  const icon = useMemo(
    () =>
      L.divIcon({
        className: "",
        html: `<div class="map-pin">
          <div class="map-pin-label" style="background:${color}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${PIN_ICONS[kind]}</svg>
            ${escapeHtml(label)}
          </div>
          <div class="map-pin-stem" style="background:${color}"></div>
          <div class="map-pin-dot" style="background:${color}"></div>
        </div>`,
        iconSize: [0, 0],
      }),
    [color, label, kind],
  );
  return <Marker position={[point.lat, point.lon]} icon={icon} interactive={false} />;
}

type MiniArea = { lat: number; lon: number; radius_km: number | null; boundary?: GeoJsonObject | null };

const MINI_AREA_STYLE = { color: "#0369a1", weight: 2, fillOpacity: 0.12 };

/**
 * A small map of its own (not the shared full-screen one), e.g. in a pop-up or next to a form: a zone around a
 * city fitted in view, the circle of `radius_km`, or with `radius_km` null the city's `boundary` (a dot while it
 * loads). The default view while there is no zone.
 */
export function MiniMap({
  area,
  points,
  className = "",
}: {
  area: MiniArea | null;
  /** Addresses as small dots, [lat, lon] (red), or [lat, lon, color]. With no `area`, the map fits them. */
  points?: ([number, number] | [number, number, string])[];
  className?: string;
}) {
  const { tiles, onTileLoad, onTileError } = useTileConfig();
  const boundary = area && area.radius_km === null ? (area.boundary ?? null) : null;
  return (
    <div className={`relative overflow-hidden rounded-xl bg-zinc-100 ring-1 ring-zinc-950/10 ${className}`}>
      <MapContainer center={DEFAULT_CENTER} zoom={4} className="absolute inset-0 z-0" zoomControl={false} attributionControl={false} preferCanvas>
        {tiles && (
          <TileLayer
            key={tiles.tile_url}
            attribution={tiles.attribution}
            url={tiles.tile_url}
            maxZoom={20}
            maxNativeZoom={tiles.provider === "osm" ? 19 : 18}
            eventHandlers={{ tileload: onTileLoad, tileerror: onTileError }}
          />
        )}
        <AttributionControl position="bottomright" prefix={false} />
        {area && area.radius_km !== null && (
          <Circle center={[area.lat, area.lon]} radius={area.radius_km * 1000} interactive={false} pathOptions={MINI_AREA_STYLE} />
        )}
        {boundary && <GeoJSON key={JSON.stringify(boundary).length} data={boundary} interactive={false} style={MINI_AREA_STYLE} />}
        {area && area.radius_km === null && !boundary && (
          <CircleMarker center={[area.lat, area.lon]} radius={6} interactive={false} pathOptions={{ ...MINI_AREA_STYLE, fillOpacity: 0.8 }} />
        )}
        {/* Dots above the zone. */}
        {points?.map(([lat, lon, color], i) => (
          <CircleMarker
            key={i}
            center={[lat, lon]}
            radius={points.length > 500 ? 2.5 : 4}
            interactive={false}
            pathOptions={{ color: "white", weight: points.length > 500 ? 0.5 : 1, fillColor: color ?? "#d1271c", fillOpacity: 0.9 }}
          />
        ))}
        <FitArea area={area} boundary={boundary} points={area ? undefined : points} />
      </MapContainer>
    </div>
  );
}

/** Keeps the zone of a MiniMap in view (and the map sized to its box, which may appear after it). */
function FitArea({
  area,
  boundary,
  points,
}: {
  area: MiniArea | null;
  boundary: GeoJsonObject | null;
  points?: ([number, number] | [number, number, string])[];
}) {
  const map = useMap();
  const key = area ? `${area.lat},${area.lon},${area.radius_km},${boundary ? "b" : ""}` : `points-${points?.length ?? 0}`;
  useEffect(() => {
    map.invalidateSize();
    if (!area) {
      // No zone: the dots, all in view.
      if (points && points.length > 0) {
        const bounds = L.latLngBounds(points.map(([lat, lon]) => [lat, lon] as [number, number]));
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [20, 20], maxZoom: 13 });
      }
      return;
    }
    let bounds: L.LatLngBounds;
    if (area.radius_km !== null) {
      const dLat = area.radius_km / 111.32;
      const dLon = area.radius_km / (111.32 * Math.cos((area.lat * Math.PI) / 180));
      bounds = L.latLngBounds([area.lat - dLat, area.lon - dLon], [area.lat + dLat, area.lon + dLon]);
    } else if (boundary) {
      bounds = L.geoJSON(boundary).getBounds();
    } else {
      map.flyTo([area.lat, area.lon], 11, { duration: 0.5 });
      return;
    }
    if (bounds.isValid()) map.flyToBounds(bounds, { padding: [16, 16], duration: 0.5 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}
