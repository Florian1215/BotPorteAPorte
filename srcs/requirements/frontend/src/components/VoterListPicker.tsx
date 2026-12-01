import type { GeoJsonObject } from "geojson";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Circle, GeoJSON } from "react-leaflet";

import { api, errorMessage } from "../api/client";
import type { CityFields, VoterListChoiceItem } from "../api/types";
import { lecDate } from "../lib/format";
import { FitBounds, MapLayers } from "./map";
import { Field, inputClass } from "./ui";

/** Radius proposed around the organization's city (km). */
const RADII_KM = [10, 20, 30, 50, 100, 200];

/** `radius_km` null: the city only (inside its OpenStreetMap boundary). */
export type VoterListChoice = { voter_list: number | null; radius_km: number | null };

const AREA_STYLE = { color: "#d1271c", weight: 1.5, dashArray: "4 6", fillOpacity: 0.06 };

/**
 * Site admins and GA responsables: the voter list (LEC) an organization depends on, and the area of its addresses:
 * a radius around its city, or the city only (several organizations can share one list, e.g. Berlin and Leipzig on
 * the Berlin consulate's list). The area is drawn on the map while choosing.
 */
export default function VoterListPicker({
  value,
  onChange,
  city,
  optional = false,
}: {
  value: VoterListChoice;
  onChange: (v: VoterListChoice) => void;
  /** City of the organization: the area is drawn around it. */
  city?: CityFields | null;
  /** "Later" choice: the LEC is attached afterwards, from the organization's settings. */
  optional?: boolean;
}) {
  const [lists, setLists] = useState<VoterListChoiceItem[] | null>(null);
  useEffect(() => {
    api<VoterListChoiceItem[]>("/manage/voter-lists/choices/")
      .then(setLists)
      .catch(() => setLists([]));
  }, []);

  const radius = value.radius_km;
  const radii = radius === null || RADII_KM.includes(radius) ? RADII_KM : [...RADII_KM, radius].sort((a, b) => a - b);
  const boundary = useCityBoundary(radius === null ? city : null);

  return (
    <>
      <AreaPreview city={city} radiusKm={radius} boundary={boundary.geojson} />
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Field
          label={optional ? "LEC (facultatif)" : "LEC"}
          hint={!optional && lists?.length === 0 ? "Aucune LEC existante : crée-en une nouvelle." : undefined}
        >
          <div className="relative">
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
            <select
              className={`${inputClass} appearance-none pr-10 ${value.voter_list ? "" : "text-zinc-400"}`}
              value={value.voter_list ?? ""}
              onChange={(e) => onChange({ ...value, voter_list: e.target.value ? Number(e.target.value) : null })}
              required={!optional}
            >
              <option value="" disabled={!optional}>
                {lists ? "Choisis la LEC…" : "Chargement…"}
              </option>
              {lists?.map((l) => (
                <option key={l.id} value={l.id} className="text-zinc-900">
                  {l.list_date ? `${l.name} - ${lecDate(l.list_date)}` : l.name}
                </option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="Zone">
          <div className="relative">
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-[18px] -translate-y-1/2 text-zinc-400" />
            <select
              className={`${inputClass} appearance-none pr-9 tabular-nums`}
              value={radius ?? ""}
              onChange={(e) => onChange({ ...value, radius_km: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">Ville uniquement</option>
              {radii.map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>
          </div>
        </Field>
      </div>
      {radius === null && (boundary.error || boundary.loading) && (
        <p className={`-mt-1 px-0.5 text-xs ${boundary.error ? "text-red-600" : "text-zinc-500"}`}>
          {boundary.error ?? "Recherche des limites de la ville…"}
        </p>
      )}
    </>
  );
}

/** Boundary of the city (OpenStreetMap), fetched when the "city only" zone is chosen. */
function useCityBoundary(city: CityFields | null | undefined) {
  const [state, setState] = useState<{ key: string; geojson: GeoJsonObject | null; error: string | null } | null>(null);
  const key = city?.city && city.city_lat !== null ? `${city.city}|${city.country_code}|${city.city_lat}|${city.city_lon}` : "";
  useEffect(() => {
    if (!key || !city) return;
    let cancelled = false;
    api<GeoJsonObject>("/manage/cities/boundary/", {
      query: { name: city.city, country_code: city.country_code, lat: city.city_lat ?? "", lon: city.city_lon ?? "" },
    })
      .then((geojson) => !cancelled && setState({ key, geojson, error: null }))
      .catch((e) => !cancelled && setState({ key, geojson: null, error: errorMessage(e) }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state?.key === key ? state : null;
  return { geojson: current?.geojson ?? null, error: current?.error ?? null, loading: Boolean(key) && !current };
}

/** The organization's area on the map: the circle of the radius, or the city's boundary. */
function AreaPreview({ city, radiusKm, boundary }: { city?: CityFields | null; radiusKm: number | null; boundary: GeoJsonObject | null }) {
  const lat = city?.city_lat ?? null;
  const lon = city?.city_lon ?? null;
  const bounds = useMemo<[number, number][]>(() => {
    if (lat === null || lon === null) return [];
    if (radiusKm !== null) {
      const dLat = radiusKm / 111.32;
      const dLon = radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180));
      return [
        [lat - dLat, lon - dLon],
        [lat + dLat, lon + dLon],
      ];
    }
    if (!boundary) return [];
    const points: [number, number][] = [];
    const walk = (c: unknown): void => {
      if (Array.isArray(c) && typeof c[0] === "number") points.push([c[1] as number, c[0] as number]);
      else if (Array.isArray(c)) c.forEach(walk);
    };
    walk((boundary as { coordinates?: unknown }).coordinates);
    if (points.length === 0) return [];
    const lats = points.map((p) => p[0]);
    const lons = points.map((p) => p[1]);
    return [
      [Math.min(...lats), Math.min(...lons)],
      [Math.max(...lats), Math.max(...lons)],
    ];
  }, [lat, lon, radiusKm, boundary]);

  if (lat === null || lon === null) return null;
  return (
    <MapLayers>
      <FitBounds points={bounds} fitKey={`${lat}-${lon}-${radiusKm}-${bounds.length ? bounds.flat().join(",") : ""}`} maxZoom={14} />
      {radiusKm !== null ? (
        <Circle center={[lat, lon]} radius={radiusKm * 1000} interactive={false} pathOptions={AREA_STYLE} />
      ) : (
        boundary && <GeoJSON key={JSON.stringify(bounds)} data={boundary} interactive={false} style={AREA_STYLE} />
      )}
    </MapLayers>
  );
}
