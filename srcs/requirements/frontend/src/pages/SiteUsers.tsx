import { CalendarClock, MapPinned, Plus, Search, Trash2, Users } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, type FormEvent } from "react";
import { Circle } from "react-leaflet";
import { Link, useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import { useApi } from "../api/query";
import type { CityFields, SiteUser, TemporaryAccess, ZoneVoterList } from "../api/types";
import CityPicker from "../components/CityPicker";
import { FitBounds, MapLayers, MiniMap } from "../components/map";
import { Alert, Button, Card, DateInput, EmptyState, Field, Loading, SearchBar, Sheet, Spinner, StepSlider } from "../components/ui";
import { period, todayIso } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import { AdminSection } from "./Admin";
import { Modal } from "../components/Modal";
import { OrgLogo } from "../components/organization";
import { nextSort, SortHeader, type Sort } from "../components/sort";
import { AddMember, effectiveRole, RoleBadge, RoleMenu, UserIdentity } from "./Members";

const fr = (n: number) => n.toLocaleString("fr");
// Header cells stay at the top of the page while scrolling, with their line under them (like the tours table).
const th =
  "sticky top-0 z-10 bg-zinc-50 px-3 py-2.5 text-left text-xs font-semibold whitespace-nowrap text-zinc-500 shadow-[inset_0_-1px_0_rgb(9_9_11/0.1)] first:pl-1 last:pr-1";
const RADII_KM = [2, 5, 10, 30, 50];
const ZONE_STYLE = { color: "#0369a1", weight: 1.5, dashArray: "4 6", fillOpacity: 0.08 };

function displayName(u: SiteUser) {
  return [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email;
}

/** Site admins: every user of the constituency. Tap one to unfold their temporary accesses (add / remove). */
export default function SiteUsers() {
  const { user: me } = useAuth();
  const [query, setQuery] = useState("");
  const [data, setData] = useState<{ total: number; users: SiteUser[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The user whose temporary accesses are listed under them.
  const [open, setOpen] = useState<number | null>(null);
  // The user getting a new access (pop-up), and a key to reload the listed accesses after it.
  const [adding, setAdding] = useState<SiteUser | null>(null);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // Sorted by the server: the list is cut at 100, the order has to cover every user.
  const [sort, setSort] = useState<Sort<"name" | "organization" | "role" | "doors">>(null);
  const toggle = (key: "name" | "organization" | "role" | "doors", numeric: boolean) => setSort((s) => nextSort(s, key, numeric));

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        api<{ total: number; users: SiteUser[] }>("/manage/users/", {
          query: { q: query.trim(), ...(sort ? { order: sort.key, desc: sort.desc ? "1" : "0" } : {}) },
        })
          .then((r) => !cancelled && (setData(r), setError(null)))
          .catch((e) => !cancelled && setError(errorMessage(e)));
      },
      query ? 250 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, sort, reload]);

  return (
    <AdminSection>
      {/* One line: the search, then "Nouveau" at the far right, same height (as in Organisations and LEC). */}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchBar
            value={query}
            onChange={setQuery}
            placeholder={data && !query ? `Rechercher parmi ${fr(data.total)} utilisateur${data.total > 1 ? "s" : ""}…` : "Rechercher…"}
          />
        </div>
        <Button size="sm" icon={Plus} className="h-9 shrink-0" onClick={() => setCreating(true)}>
          Nouveau
        </Button>
      </div>
      {creating && (
        <Modal title="Nouvel utilisateur" onClose={() => setCreating(false)}>
          <AddMember
            organization={null}
            myRole={effectiveRole(me)}
            onCancel={() => setCreating(false)}
            onAdded={(m) => {
              setCreating(false);
              setNotice(`${m.email} est ajouté·e : une invitation lui a été envoyée.`);
              setReload((n) => n + 1);
            }}
          />
        </Modal>
      )}
      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {!data && !error && <Loading />}

      {adding && (
        <Modal title="Accès temporaire" subtitle={displayName(adding)} wide onClose={() => setAdding(null)}>
          {!adding.is_approved && adding.role !== "admin" && (
            <div className="mb-3">
              <Alert kind="warning">
                {adding.suspended_at ? "Compte suspendu" : "Compte pas encore validé"} : l'accès ne servira qu'une fois son compte actif.
              </Alert>
            </div>
          )}
          <AccessForm
            userId={adding.id}
            showMap={false}
            plain
            preview
            onCancel={() => setAdding(null)}
            onAdded={(access) => {
              const user = adding;
              setAdding(null);
              setNotice(`${displayName(user)} : accès à ${access.place} ${period(access)}.`);
              setData(
                (d) => d && { ...d, users: d.users.map((x) => (x.id === user.id ? { ...x, n_accesses: (x.n_accesses ?? 0) + 1 } : x)) },
              );
              setOpen(user.id);
              setReload((k) => k + 1);
            }}
          />
        </Modal>
      )}

      {data && data.users.length === 0 && (
        <EmptyState icon={query ? Search : Users} title={query ? "Aucun résultat" : "Aucun utilisateur"} />
      )}
      {data && data.users.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <SortHeader className={th} label="Utilisateur·rice" column="name" sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Groupe d'action" column="organization" sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Statut" column="role" numeric sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Portes toquées" column="doors" numeric sort={sort} onSort={toggle} />
              <th className={th}>
                <span className="sr-only">Accès temporaires</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.users.map((u) => {
              const expanded = open === u.id;
              const n = u.n_accesses ?? 0;
              const setCount = (count: number) =>
                setData((d) => d && { ...d, users: d.users.map((x) => (x.id === u.id ? { ...x, n_accesses: count } : x)) });
              return (
                <Fragment key={u.id}>
                  <tr className={`border-t border-zinc-950/[0.07] ${expanded ? "bg-zinc-100/50" : ""}`}>
                    <td className="max-w-80 py-3 pr-3 pl-1">
                      <UserIdentity member={u} isMe={u.id === me?.id} />
                    </td>
                    <td className="px-3 py-3">
                      {u.organization_name ? (
                        <Link
                          to={u.organization_code ? `/organizations/${u.organization_code}` : "#"}
                          className="-mx-2.5 -my-1 flex w-fit max-w-[calc(100%+1.25rem)] min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-zinc-200/70"
                        >
                          <OrgLogo
                            organization={{ name: u.organization_name, logo_url: u.organization_logo_url ?? null }}
                            className="size-6 text-[10px]"
                            round
                          />
                          <span className="truncate font-medium text-zinc-800">{u.organization_name}</span>
                        </Link>
                      ) : (
                        <span className="text-zinc-400">Aucun</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <RoleMenu
                        member={u}
                        isMe={u.id === me?.id}
                        myRole={effectiveRole(me)}
                        onChange={(changed) =>
                          setData((d) => d && { ...d, users: d.users.map((x) => (x.id === changed.id ? { ...x, ...changed } : x)) })
                        }
                      />
                    </td>
                    <td className="px-3 py-3 font-semibold tabular-nums">
                      {u.n_doors ? fr(u.n_doors) : <span className="font-normal text-zinc-300">—</span>}
                    </td>
                    <td className="py-3 pr-1 pl-3">
                      <span className="flex items-center justify-end gap-1.5">
                        {/* Running / coming accesses: tap to list them under the user. */}
                        {(n > 0 || expanded) && (
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-label={`${n} accès temporaire${n > 1 ? "s" : ""} de ${displayName(u)}`}
                            title="Accès temporaires"
                            onClick={() => setOpen(expanded ? null : u.id)}
                            className={`inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-semibold whitespace-nowrap transition ${
                              expanded ? "bg-sky-600 text-white" : "bg-sky-50 text-sky-700 hover:bg-sky-100"
                            }`}
                          >
                            <MapPinned className="size-3.5" /> {n}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Ajouter un accès temporaire à ${displayName(u)}`}
                          title="Ajouter un accès temporaire"
                          onClick={() => setAdding(u)}
                          className="flex size-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800"
                        >
                          <Plus className="size-4" strokeWidth={2.5} />
                        </button>
                      </span>
                    </td>
                  </tr>
                  {expanded && <AccessRows key={reload} userId={u.id} onCountChange={setCount} />}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {data && data.total > data.users.length && (
        <p className="text-center text-xs text-zinc-500">
          {fr(data.users.length)} sur {fr(data.total)} : affine la recherche pour voir les autres.
        </p>
      )}
    </AdminSection>
  );
}

const STATUS_LABEL: Record<TemporaryAccess["status"], { label: string; className: string }> = {
  active: { label: "En cours", className: "bg-emerald-50 text-emerald-700" },
  upcoming: { label: "À venir", className: "bg-sky-50 text-sky-700" },
  past: { label: "Terminé", className: "bg-zinc-100 text-zinc-500" },
};

/** A user's temporary accesses, as rows of the users table under them (place, dates, sharing, status, remove). */
function AccessRows({ userId, onCountChange }: { userId: number; onCountChange: (running: number) => void }) {
  const [accesses, setAccesses] = useState<TemporaryAccess[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);

  useEffect(() => {
    api<{ user: SiteUser; accesses: TemporaryAccess[] }>(`/manage/users/${userId}/`)
      .then((r) => setAccesses(r.accesses))
      .catch((e) => setError(errorMessage(e)));
  }, [userId]);

  const remove = async (access: TemporaryAccess) => {
    if (!accesses) return;
    setRemoving(access.id);
    setError(null);
    try {
      await api(`/manage/temporary-accesses/${access.id}/`, { method: "DELETE" });
      const rest = accesses.filter((a) => a.id !== access.id);
      setAccesses(rest);
      onCountChange(rest.filter((a) => a.status !== "past").length);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRemoving(null);
    }
  };

  const row = "bg-zinc-100/50 text-[13px]";
  if (error || !accesses)
    return (
      <tr className={row}>
        <td colSpan={5} className="py-3 pr-1 pl-14">
          {error ? <span className="text-red-700">{error}</span> : <Spinner className="size-4" />}
        </td>
      </tr>
    );
  if (accesses.length === 0)
    return (
      <tr className={row}>
        <td colSpan={5} className="py-3 pr-1 pl-14 text-zinc-500">
          Aucun accès temporaire.
        </td>
      </tr>
    );
  return (
    <>
      {accesses.map((access) => {
        const status = STATUS_LABEL[access.status];
        const upcoming = access.status === "upcoming";
        return (
          <tr
            key={access.id}
            className={`border-t text-[13px] ${
              // A coming access stands out: tinted row, accent on its left, stronger badge.
              upcoming
                ? "border-sky-200/70 bg-sky-50 shadow-[inset_3px_0_0_#0ea5e9]"
                : `${row} border-zinc-950/[0.05] ${access.status === "past" ? "text-zinc-400" : ""}`
            }`}
          >
            <td className="py-2.5 pr-3 pl-14">
              <span className="flex items-center gap-3">
                {/* Status first, at a fixed width so the places line up. */}
                <span
                  className={`w-[4.75rem] shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${
                    upcoming ? "bg-sky-600 text-white" : status.className
                  }`}
                >
                  {status.label}
                </span>
                <MapPinned className={`size-4 shrink-0 ${access.status === "past" ? "text-zinc-400" : "text-sky-700"}`} />
                <span className="min-w-0">
                  <span className={`block truncate font-semibold ${access.status === "past" ? "text-zinc-500" : "text-zinc-800"}`}>
                    {access.place} · {access.radius_km} km
                  </span>
                  <span
                    className={`block truncate text-xs first-letter:uppercase ${upcoming ? "font-medium text-sky-800" : "text-zinc-500"}`}
                  >
                    {period(access)}
                  </span>
                </span>
              </span>
            </td>
            <td className="px-3 py-2.5 text-xs text-zinc-500">
              {access.shared_by
                ? `Partagé par ${access.shared_by}`
                : access.shares.length > 0
                  ? `Partagé avec ${access.shares.map((share) => share.name).join(", ")}`
                  : null}
            </td>
            <td />
            <td />
            <td className="py-2.5 pr-1 pl-3">
              <button
                type="button"
                aria-label={`Supprimer l'accès à ${access.place}`}
                className="ml-auto flex size-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200/70 hover:text-red-600"
                disabled={removing !== null}
                onClick={() => remove(access)}
              >
                {removing === access.id ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
              </button>
            </td>
          </tr>
        );
      })}
    </>
  );
}

/** One user (opened from a GA's members): who they are, and their temporary accesses, drawn on the map. */
export function SiteUserDetail() {
  const { id } = useParams();
  const [user, setUser] = useState<SiteUser | null>(null);

  return (
    <Sheet title={user ? displayName(user) : "Utilisateur"} subtitle={user?.email} locate={false}>
      {user && (
        <Card className="flex items-center gap-3 p-3.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-zinc-500">Organisation</p>
            <p className="truncate font-semibold tracking-tight">{user.organization_name ?? "Aucune"}</p>
          </div>
          <RoleBadge role={user.role} />
        </Card>
      )}
      <UserAccesses key={id} userId={Number(id)} onLoaded={setUser} showMap />
    </Sheet>
  );
}

/**
 * Temporary accesses of a user to zones elsewhere: list, remove, and "Ajouter" unfolds the form in place.
 * `showMap`: the zones are drawn on the map (in a sheet; the admin page covers the map).
 */
function UserAccesses({
  userId,
  showMap = false,
  onLoaded,
  onCountChange,
}: {
  userId: number;
  showMap?: boolean;
  onLoaded?: (user: SiteUser) => void;
  onCountChange?: (running: number) => void;
}) {
  const [data, setData] = useState<{ user: SiteUser; accesses: TemporaryAccess[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);

  useEffect(() => {
    api<{ user: SiteUser; accesses: TemporaryAccess[] }>(`/manage/users/${userId}/`)
      .then((r) => (setData(r), onLoaded?.(r.user)))
      .catch((e) => setError(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const update = (accesses: TemporaryAccess[]) => {
    setData((d) => d && { ...d, accesses });
    onCountChange?.(accesses.filter((a) => a.status !== "past").length);
  };

  const remove = async (access: TemporaryAccess) => {
    if (!data) return;
    setRemoving(access.id);
    setError(null);
    setNotice(null);
    try {
      await api(`/manage/temporary-accesses/${access.id}/`, { method: "DELETE" });
      update(data.accesses.filter((a) => a.id !== access.id));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRemoving(null);
    }
  };

  const user = data?.user;
  const shown = data?.accesses.filter((a) => a.status !== "past") ?? [];

  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {!data && !error && <Loading />}

      {/* The zones on the map (the one being created is drawn by the form). */}
      {showMap && !adding && shown.length > 0 && <ZonesOnMap zones={shown} />}

      {user && !user.is_approved && user.role !== "admin" && (
        <Alert kind="warning">
          {user.suspended_at ? "Compte suspendu" : "Compte pas encore validé"} : ses accès temporaires ne serviront qu'une fois son compte
          actif.
        </Alert>
      )}

      {data && (
        <>
          <div className="flex items-center gap-3 pt-3">
            <p className="min-w-0 flex-1 text-sm font-semibold text-zinc-800">Accès temporaires</p>
            {!adding && (
              <Button size="sm" icon={Plus} onClick={() => (setAdding(true), setNotice(null))}>
                Ajouter
              </Button>
            )}
          </div>
          {adding && (
            <AccessForm
              userId={userId}
              showMap={showMap}
              onCancel={() => setAdding(false)}
              onAdded={(access) => {
                setAdding(false);
                setNotice(`Accès à ${access.place} ${period(access)}`);
                update([access, ...data.accesses].sort((a, b) => b.starts_on.localeCompare(a.starts_on)));
              }}
            />
          )}
          {data.accesses.length === 0 && !adding && <p className="text-sm text-zinc-500">Aucun accès temporaire.</p>}
          {data.accesses.map((access) => {
            const status = STATUS_LABEL[access.status];
            return (
              <div
                key={access.id}
                className={`flex items-start gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-zinc-950/[0.08] ${access.status === "past" ? "opacity-60" : ""}`}
              >
                <MapPinned className="mt-0.5 size-5 shrink-0 text-sky-700" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2">
                    <span className="truncate font-semibold tracking-tight">
                      {access.place} · {access.radius_km} km
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${status.className}`}>{status.label}</span>
                  </p>
                  <p className="text-sm text-zinc-600 first-letter:uppercase">{period(access)}</p>
                  {access.shared_by && <p className="truncate text-xs text-zinc-500">Partagé par {access.shared_by}</p>}
                  {access.shares.length > 0 && (
                    <p className="truncate text-xs text-zinc-500">Partagé avec {access.shares.map((share) => share.name).join(", ")}</p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Supprimer l'accès à ${access.place}`}
                  className="flex size-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-red-600"
                  disabled={removing !== null}
                  onClick={() => remove(access)}
                >
                  {removing === access.id ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
                </button>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

/** Circles of the zones, the map fitted on them. */
export function ZonesOnMap({ zones }: { zones: Pick<TemporaryAccess, "lat" | "lon" | "radius_km">[] }) {
  const bounds = useMemo<[number, number][]>(
    () =>
      zones.flatMap(({ lat, lon, radius_km }) => {
        const dLat = radius_km / 111.32;
        const dLon = radius_km / (111.32 * Math.cos((lat * Math.PI) / 180));
        return [
          [lat - dLat, lon - dLon],
          [lat + dLat, lon + dLon],
        ] as [number, number][];
      }),
    [zones],
  );
  return (
    <MapLayers>
      <FitBounds points={bounds} fitKey={bounds.flat().join(",")} maxZoom={14} />
      {zones.map((z, i) => (
        <Circle key={i} center={[z.lat, z.lon]} radius={z.radius_km * 1000} interactive={false} pathOptions={ZONE_STYLE} />
      ))}
    </MapLayers>
  );
}

function AccessForm({
  userId,
  showMap,
  plain = false,
  preview = false,
  onCancel,
  onAdded,
}: {
  userId: number;
  showMap: boolean;
  /** In a pop-up: no box around the form. */
  plain?: boolean;
  /** A small map of the zone on the right of the fields (in the pop-up, where the big map is hidden). */
  preview?: boolean;
  onCancel: () => void;
  onAdded: (a: TemporaryAccess) => void;
}) {
  const [place, setPlace] = useState<CityFields>({ city: "", city_lat: null, city_lon: null, country_code: "" });
  const [radius, setRadius] = useState(10);
  const [startsOn, setStartsOn] = useState(todayIso);
  const [endsOn, setEndsOn] = useState(todayIso);
  const [zone, setZone] = useState<ZoneVoterList[] | null>(null);
  const [zoneLoading, setZoneLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const lat = place.city_lat;
  const lon = place.city_lon;
  // The LECs with addresses in the zone: the access gets the one with the most (chosen by the server too).
  useEffect(() => {
    setZone(null);
    if (lat === null || lon === null) return;
    let cancelled = false;
    setZoneLoading(true);
    api<ZoneVoterList[]>("/manage/temporary-accesses/zone/", { query: { lat, lon, radius_km: radius } })
      .then((r) => {
        if (cancelled) return;
        setZone(r);
      })
      .catch((e) => !cancelled && setError(errorMessage(e)))
      .finally(() => !cancelled && setZoneLoading(false));
    return () => {
      cancelled = true;
    };
  }, [lat, lon, radius]);

  // Its addresses to visit, as red dots on the preview map (pop-up only).
  const { data: dots } = useApi<{ total: number; truncated: boolean; addresses: [number, number][] }>(
    "/manage/temporary-accesses/zone/addresses/",
    { lat: lat ?? "", lon: lon ?? "", radius_km: radius },
    { enabled: preview && lat !== null && lon !== null, placeholderData: (previous) => previous },
  );

  const inZone = zone?.[0] ?? null;
  // The city is in no LEC: no access possible there.
  const noLec = lat !== null && zone !== null && !zoneLoading && zone.length === 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (lat === null || lon === null) return setError("Choisis la ville dans la liste des résultats.");
    setSaving(true);
    setError(null);
    try {
      onAdded(
        await api<TemporaryAccess>(`/manage/users/${userId}/accesses/`, {
          method: "POST",
          body: { place: place.city, lat, lon, radius_km: radius, starts_on: startsOn, ends_on: endsOn },
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className={
        preview
          ? "grid gap-4 md:grid-cols-[minmax(0,1fr)_18rem]"
          : plain
            ? "space-y-3"
            : "max-w-xl space-y-3 rounded-2xl bg-white p-3.5 ring-1 ring-zinc-950/[0.08]"
      }
    >
      {/* The zone (city and radius) on a small map: right of the fields, above them on a phone. */}
      {preview && (
        <MiniMap
          area={lat !== null && lon !== null ? { lat, lon, radius_km: radius } : null}
          points={lat !== null ? dots?.addresses : undefined}
          className="h-48 md:order-last md:h-full md:min-h-80"
        />
      )}
      {/* In the pop-up, a column as tall as the map: "Autoriser" sits at its bottom, level with the map's. */}
      <div className={preview ? "flex min-w-0 flex-col gap-3" : "min-w-0 space-y-3"}>
        {error && <Alert>{error}</Alert>}
        {showMap && lat !== null && lon !== null && <ZonesOnMap zones={[{ lat, lon, radius_km: radius }]} />}

        <CityPicker value={place} onChange={setPlace} hideChange={preview} />
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-zinc-700">Rayon autour</p>
          <div>
            <StepSlider options={RADII_KM} value={radius} onChange={setRadius} format={(km) => `${km} km`} label="Rayon autour" />
          </div>
        </div>

        {noLec ? (
          <Alert kind="warning">Attention, cette ville n'est pas rattachée à une LEC.</Alert>
        ) : (
          lat !== null && (
            <p className={`-mt-1 px-0.5 text-xs text-zinc-500 tabular-nums ${zoneLoading ? "opacity-50" : ""}`}>
              {!zone || !inZone ? (
                <span className="inline-flex items-center gap-1.5">
                  <Spinner className="size-3" /> Recherche des adresses…
                </span>
              ) : (
                `${fr(inZone.n_to_visit)} adresse${inZone.n_to_visit > 1 ? "s" : ""} à visiter`
              )}
            </p>
          )
        )}

        {/* In the pop-up, the dates sit at the bottom too, just above "Autoriser". */}
        <div className={`grid grid-cols-2 gap-2 ${preview ? "mt-auto" : ""}`}>
          <Field label="Du">
            <DateInput
              small={preview}
              value={startsOn}
              min={todayIso()}
              onChange={(value) => {
                setStartsOn(value);
                if (value > endsOn) setEndsOn(value);
              }}
              required
            />
          </Field>
          <Field label="Au">
            <DateInput small={preview} value={endsOn} min={startsOn} onChange={setEndsOn} required />
          </Field>
        </div>

        {/* In the pop-up, its cross (or a click outside) cancels: no "Annuler" button. */}
        <div className={preview ? "flex *:flex-1" : "grid grid-cols-2 gap-2"}>
          {!preview && (
            <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
              Annuler
            </Button>
          )}
          <Button type="submit" size="sm" icon={CalendarClock} loading={saving} disabled={lat === null || !inZone || zoneLoading}>
            Autoriser
          </Button>
        </div>
      </div>
    </form>
  );
}
