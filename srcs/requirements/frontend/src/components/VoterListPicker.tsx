import type { GeoJsonObject } from "geojson";
import { ChevronDown, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Circle, GeoJSON } from "react-leaflet";

import { api, errorMessage } from "../api/client";
import { useApi } from "../api/query";
import type { CityFields, VoterListChoiceItem, ZoneVoterList } from "../api/types";
import { lecDate } from "../lib/format";
import { FitBounds, MapLayers } from "./map";
import { Button, Field, inputClass, Spinner, StepSlider } from "./ui";

/** Radius proposed around the organization's city (km). */
const RADII_KM = [10, 20, 30, 50, 100, 200];

/** `radius_km` null: the city only (inside its OpenStreetMap boundary). */
export type VoterListChoice = {
  voter_list: number | null;
  radius_km: number | null;
  /** `auto` mode, no LEC holds the city: create a new empty one named after it. */
  create_voter_list?: boolean;
};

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
  auto = false,
  map = true,
}: {
  value: VoterListChoice;
  onChange: (v: VoterListChoice) => void;
  /** City of the organization: the area is drawn around it. */
  city?: CityFields | null;
  /** "Later" choice: the LEC is attached afterwards, from the organization's settings. */
  optional?: boolean;
  /** No LEC to pick: the one holding the city is found (else "Créer une nouvelle LEC"). */
  auto?: boolean;
  /** Draw the area on the app's big map (off when the form shows its own small map). */
  map?: boolean;
}) {
  const [lists, setLists] = useState<VoterListChoiceItem[] | null>(null);
  useEffect(() => {
    if (auto) return;
    api<VoterListChoiceItem[]>("/manage/voter-lists/choices/")
      .then(setLists)
      .catch(() => setLists([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const radius = value.radius_km;
  const found = useCityVoterList(auto ? city : null, radius);
  // The LEC found becomes the choice (a new LEC is only created when none holds the city).
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const foundId = found.lists?.[0]?.id ?? null;
  useEffect(() => {
    if (!auto || found.lists === null) return;
    const { value: current, onChange: change } = latest.current;
    if (current.voter_list !== foundId || (foundId !== null && current.create_voter_list))
      change({ ...current, voter_list: foundId, create_voter_list: false });
  }, [auto, found.lists, foundId]);
  const radii = radius === null || RADII_KM.includes(radius) ? RADII_KM : [...RADII_KM, radius].sort((a, b) => a - b);
  const boundary = useCityBoundary(radius === null ? city : null);

  const zoneField = (
    <Field label="Zone">
      <StepSlider<number | null>
        options={[null, ...radii]}
        value={radius}
        onChange={(km) => onChange({ ...value, radius_km: km })}
        format={(km) => (km === null ? "Ville" : `${km} km`)}
        label="Zone"
      />
    </Field>
  );
  const boundaryNote = radius === null && (boundary.error || boundary.loading) && (
    <p className={`-mt-1 px-0.5 text-xs ${boundary.error ? "text-red-600" : "text-zinc-500"}`}>
      {boundary.error ?? "Recherche des limites de la ville…"}
    </p>
  );

  if (auto)
    return (
      <>
        {map && <AreaPreview city={city} radiusKm={radius} boundary={boundary.geojson} />}
        {zoneField}
        {boundaryNote}
        {city?.city_lat != null && (
          <Field label="LEC">
            <div className="rounded-xl bg-zinc-50 p-3 text-sm ring-1 ring-zinc-950/5">
              {found.lists === null ? (
                <span className="inline-flex items-center gap-2 text-zinc-500">
                  <Spinner className="size-4" /> Recherche de la LEC de la ville…
                </span>
              ) : found.lists.length > 0 ? (
                <p>
                  <span className="font-semibold">{found.lists[0].name}</span>
                  <span className="text-zinc-500">
                    {" "}
                    · {found.lists[0].n_addresses.toLocaleString("fr")} adresse{found.lists[0].n_addresses > 1 ? "s" : ""} dans la zone
                  </span>
                </p>
              ) : value.create_voter_list ? (
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1">
                    Une nouvelle LEC <span className="font-semibold">« LEC {city.city} »</span> sera créée : tu y importeras ses adresses.
                  </p>
                  <Button type="button" variant="ghost" size="sm" icon={X} aria-label="Ne pas créer de LEC" onClick={() => onChange({ ...value, create_voter_list: false })} />
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 text-amber-700">Attention, cette ville n'est rattachée à aucune LEC.</p>
                  <Button type="button" size="sm" icon={Plus} onClick={() => onChange({ ...value, voter_list: null, create_voter_list: true })}>
                    Créer une nouvelle LEC
                  </Button>
                </div>
              )}
              {found.error && <p className="mt-1 text-xs text-red-600">{found.error}</p>}
            </div>
          </Field>
        )}
      </>
    );

  return (
    <>
      {map && <AreaPreview city={city} radiusKm={radius} boundary={boundary.geojson} />}
      <div className="space-y-3">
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
        {zoneField}
      </div>
      {radius === null && (boundary.error || boundary.loading) && (
        <p className={`-mt-1 px-0.5 text-xs ${boundary.error ? "text-red-600" : "text-zinc-500"}`}>
          {boundary.error ?? "Recherche des limites de la ville…"}
        </p>
      )}
    </>
  );
}

/** LECs having addresses around the city (the fullest first); "city only": 10 km around it. */
function useCityVoterList(city: CityFields | null | undefined, radiusKm: number | null) {
  const [state, setState] = useState<{ key: string; lists: ZoneVoterList[] | null; error: string | null } | null>(null);
  const lat = city?.city_lat ?? null;
  const lon = city?.city_lon ?? null;
  const radius = Math.min(radiusKm ?? 10, 100);
  const key = lat !== null && lon !== null ? `${lat}|${lon}|${radius}` : "";
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    api<ZoneVoterList[]>("/manage/temporary-accesses/zone/", { query: { lat: lat!, lon: lon!, radius_km: radius } })
      .then((lists) => !cancelled && setState({ key, lists, error: null }))
      .catch((e) => !cancelled && setState({ key, lists: [], error: errorMessage(e) }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state?.key === key ? state : null;
  return { lists: key ? (current?.lists ?? null) : null, error: current?.error ?? null };
}

/**
 * Boundary of the city (OpenStreetMap), fetched when the "city only" zone is chosen. Cached per city, so the
 * picker and a mini map of the same form share one request.
 */
export function useCityBoundary(city: CityFields | null | undefined) {
  const ready = Boolean(city?.city && city.city_lat !== null);
  const { data, error, isPending } = useApi<GeoJsonObject>(
    "/manage/cities/boundary/",
    { name: city?.city ?? "", country_code: city?.country_code ?? "", lat: city?.city_lat ?? "", lon: city?.city_lon ?? "" },
    { enabled: ready, retry: false, staleTime: Infinity },
  );
  return { geojson: ready ? (data ?? null) : null, error: ready && error ? errorMessage(error) : null, loading: ready && isPending };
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
