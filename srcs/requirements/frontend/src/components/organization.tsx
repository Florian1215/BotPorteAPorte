import { ChevronDown, DoorOpen } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api/client";
import type { Organization } from "../api/types";
import { Field, inputClass } from "./ui";

/** Organization logo, or its initial on a brand-colored disc when it has none.
 * `round`: just a circle (no frame around the logo), for small inline logos. */
export function OrgLogo({
  organization,
  className = "size-10",
  round = false,
  bare = false,
}: {
  organization: Pick<Organization, "name" | "logo_url"> | null;
  className?: string;
  round?: boolean;
  /** As a block (no inline gap below it). */
  bare?: boolean;
}) {
  if (organization?.logo_url) {
    // Just the image, rounded: no white frame nor grey outline around it.
    const frame = round ? "rounded-full object-cover" : `${bare ? "block " : ""}rounded-xl object-contain`;
    return <img src={organization.logo_url} alt="" className={`${className} shrink-0 ${frame}`} />;
  }
  return (
    <span
      className={`${className} flex shrink-0 items-center justify-center ${round ? "rounded-full" : "rounded-xl"} bg-brand-600 font-semibold text-white`}
      aria-hidden
    >
      {organization?.name.trim().charAt(0).toUpperCase() || <DoorOpen className="size-1/2" />}
    </span>
  );
}

/** Public list of organizations (login / sign-up screens). `null` while loading. */
export function useOrganizations(): Organization[] | null {
  const [organizations, setOrganizations] = useState<Organization[] | null>(null);
  useEffect(() => {
    api<Organization[]>("/auth/organizations/").then(setOrganizations).catch(() => setOrganizations([]));
  }, []);
  return organizations;
}

/** Distance in km between two points (haversine). */
function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

/**
 * The organization whose city is closest to the browser's position (asked once, coarse), or `null` while unknown,
 * refused or when `enabled` is false. The position never leaves the browser.
 */
export function useNearestOrganization(organizations: Organization[] | null, enabled: boolean): string | null {
  const [position, setPosition] = useState<{ lat: number; lon: number } | null>(null);
  const located = organizations?.some((o) => o.city_lat !== null && o.city_lon !== null) ?? false;

  useEffect(() => {
    if (!enabled || !located || !("geolocation" in navigator)) return;
    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      (p) => !cancelled && setPosition({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => undefined, // refused or unavailable: nothing preselected
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 60 * 60 * 1000 },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, located]);

  if (!position || !organizations) return null;
  let best: string | null = null;
  let bestKm = Infinity;
  for (const o of organizations) {
    if (o.city_lat === null || o.city_lon === null) continue;
    const km = distanceKm(position.lat, position.lon, o.city_lat, o.city_lon);
    if (km < bestKm) [best, bestKm] = [o.code, km];
  }
  return best;
}

export function OrganizationSelect({
  organizations,
  value,
  onChange,
  required = true,
}: {
  organizations: Organization[];
  value: string;
  onChange: (code: string) => void;
  required?: boolean;
}) {
  const selected = organizations.find((o) => o.code === value) ?? null;
  return (
    <Field label="Organisation">
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2">
          <OrgLogo organization={selected} className="size-8 text-sm" />
        </span>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
        <select className={`${inputClass} appearance-none pr-10 pl-12 font-medium`} value={value} onChange={(e) => onChange(e.target.value)} required={required}>
          <option value="" disabled={required}>
            Choisis ton organisation…
          </option>
          {organizations.map((o) => (
            <option key={o.code} value={o.code}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
    </Field>
  );
}
