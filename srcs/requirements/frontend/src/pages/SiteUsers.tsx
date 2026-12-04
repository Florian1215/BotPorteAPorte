import { CalendarClock, ChevronDown, MapPinned, PauseCircle, Plus, Search, Trash2, Users } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Circle } from "react-leaflet";
import { Link, useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import type { CityFields, Role, SiteUser, TemporaryAccess, VoterListChoiceItem, ZoneVoterList } from "../api/types";
import CityPicker from "../components/CityPicker";
import { FitBounds, MapLayers } from "../components/map";
import { OrgLogo } from "../components/organization";
import { Alert, Button, Card, Chips, DateInput, EmptyState, Field, inputClass, Loading, SectionTitle, Sheet, Spinner } from "../components/ui";
import { accessEnd, lecDate, period, todayIso } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import { RoleBadge, RoleMenu } from "./Members";

const fr = (n: number) => n.toLocaleString("fr");
const RADII_KM = [2, 5, 10, 20, 30, 50];
const ZONE_STYLE = { color: "#0369a1", weight: 1.5, dashArray: "4 6", fillOpacity: 0.08 };

function displayName(u: SiteUser) {
  return [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email;
}

/** Site admins: every user of the site, whatever their organization. Tap one to give them temporary accesses. */
export default function SiteUsers() {
  const { user: me } = useAuth();
  const [query, setQuery] = useState("");
  const [data, setData] = useState<{ total: number; users: SiteUser[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      api<{ total: number; users: SiteUser[] }>("/manage/users/", { query: { q: query.trim() } })
        .then((r) => !cancelled && (setData(r), setError(null)))
        .catch((e) => !cancelled && setError(errorMessage(e)));
    }, query ? 250 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <Sheet title={`Utilisateurs${data ? ` (${fr(data.total)})` : ""}`} subtitle="Tous les comptes du site" locate={false}>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
        <input className={`${inputClass} pl-10`} placeholder="Rechercher…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {error && <Alert>{error}</Alert>}
      {!data && !error && <Loading />}

      {data && data.users.length === 0 && <EmptyState icon={query ? Search : Users} title={query ? "Aucun résultat" : "Aucun utilisateur"} />}
      {data && data.users.length > 0 && (
        <div className="-mx-1 divide-y divide-zinc-950/[0.06]">
          {data.users.map((u) => (
            <UserRow
              key={u.id}
              user={u}
              isMe={u.id === me?.id}
              myRole={me?.role ?? "admin"}
              onChange={(changed) => setData((d) => d && { ...d, users: d.users.map((x) => (x.id === changed.id ? changed : x)) })}
            />
          ))}
        </div>
      )}
      {data && data.total > data.users.length && (
        <p className="text-center text-xs text-zinc-500">
          {fr(data.users.length)} sur {fr(data.total)} : affine la recherche pour voir les autres.
        </p>
      )}
    </Sheet>
  );
}

/** Same row as the members list, plus the user's organization. Tap: their temporary accesses. */
function UserRow({ user: u, isMe, myRole, onChange }: { user: SiteUser; isMe: boolean; myRole: Role; onChange: (u: SiteUser) => void }) {
  const suspended = !u.is_approved && u.suspended_at !== null;
  const pending = !u.is_approved && u.suspended_at === null && u.role !== "admin";
  const expired = u.access_until !== null && new Date(u.access_until) <= new Date();

  return (
    <div className="flex items-center gap-3 px-1 py-3">
      <Link to={`/users/${u.id}`} className="-my-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-xl py-1.5 hover:bg-zinc-50 active:bg-zinc-100">
        <div className={suspended || expired ? "opacity-40 grayscale" : ""}>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold text-zinc-600">
            {(u.first_name || u.email).trim().charAt(0).toUpperCase()}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className={`truncate font-semibold tracking-tight ${suspended ? "text-zinc-400" : ""}`}>
            {displayName(u)} {isMe && <span className="text-sm font-normal text-zinc-500">(toi)</span>}
          </p>
          <p className="truncate text-sm text-zinc-500">
            {suspended ? (
              <span className="font-medium text-zinc-500">
                <PauseCircle className="mr-1 inline size-3.5 -translate-y-px" />
                Accès suspendu
              </span>
            ) : u.access_until ? (
              <span className={expired ? "font-medium text-zinc-500" : "font-medium text-sky-700"}>
                <CalendarClock className="mr-1 inline size-3.5 -translate-y-px" />
                {expired ? "Accès d'un jour terminé" : `Accès d'un jour, jusqu'au ${accessEnd(u.access_until)}`}
              </span>
            ) : (
              <>
                {u.email}
                {pending ? (
                  <span className="text-amber-600"> · à valider</span>
                ) : (
                  !u.last_login && <span className="text-amber-600"> · jamais connecté·e</span>
                )}
              </>
            )}
          </p>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-zinc-600">
            {u.organization_name ? (
              <>
                <OrgLogo organization={{ name: u.organization_name, logo_url: u.organization_logo_url }} className="size-4 text-[9px]" round />
                <span className="truncate font-medium">{u.organization_name}</span>
              </>
            ) : (
              <span className="text-zinc-400">Aucune organisation</span>
            )}
            {u.n_accesses > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-1.5 py-px font-semibold text-sky-700">
                <MapPinned className="size-3" /> {u.n_accesses} accès temporaire{u.n_accesses > 1 ? "s" : ""}
              </span>
            )}
          </p>
        </div>
      </Link>
      {/* Same menu as the members list: role, permanent access, suspend / reactivate. */}
      <RoleMenu member={u} isMe={isMe} myRole={myRole} onChange={(m) => onChange({ ...u, ...m })} />
    </div>
  );
}

const STATUS_LABEL: Record<TemporaryAccess["status"], { label: string; className: string }> = {
  active: { label: "En cours", className: "bg-emerald-50 text-emerald-700" },
  upcoming: { label: "À venir", className: "bg-sky-50 text-sky-700" },
  past: { label: "Terminé", className: "bg-zinc-100 text-zinc-500" },
};

/** One user: who they are, and their temporary accesses to zones elsewhere (add / remove). */
export function SiteUserDetail() {
  const { id } = useParams();
  const [data, setData] = useState<{ user: SiteUser; accesses: TemporaryAccess[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);

  useEffect(() => {
    api<{ user: SiteUser; accesses: TemporaryAccess[] }>(`/manage/users/${id}/`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  const remove = async (access: TemporaryAccess) => {
    setRemoving(access.id);
    setError(null);
    try {
      await api(`/manage/temporary-accesses/${access.id}/`, { method: "DELETE" });
      setData((d) => d && { ...d, accesses: d.accesses.filter((a) => a.id !== access.id) });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRemoving(null);
    }
  };

  const user = data?.user;
  const shown = data?.accesses.filter((a) => a.status !== "past") ?? [];

  return (
    <Sheet
      title={user ? displayName(user) : "Utilisateur"}
      subtitle={user && user.email}
      action={user && !adding && (
        <Button size="sm" icon={Plus} onClick={() => (setAdding(true), setNotice(null))}>
          Accès
        </Button>
      )}
      locate={false}
    >
      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {!data && !error && <Loading />}

      {/* The zones on the map (the one being created is drawn by the form). */}
      {!adding && shown.length > 0 && <ZonesOnMap zones={shown} />}

      {user && (
        <Card className="flex items-center gap-3 p-3.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-zinc-500">Organisation</p>
            <p className="truncate font-semibold tracking-tight">{user.organization_name ?? "Aucune"}</p>
          </div>
          <RoleBadge role={user.role} />
        </Card>
      )}
      {user && !user.is_approved && user.role !== "admin" && (
        <Alert kind="warning">
          {user.suspended_at ? "Compte suspendu" : "Compte pas encore validé"} : ses accès temporaires ne serviront qu'une fois son compte actif.
        </Alert>
      )}

      {adding && user && (
        <AccessForm
          userId={user.id}
          onCancel={() => setAdding(false)}
          onAdded={(access) => {
            setAdding(false);
            setNotice(`Accès à ${access.place} ${period(access)}`);
            setData((d) => d && { ...d, accesses: [access, ...d.accesses].sort((a, b) => b.starts_on.localeCompare(a.starts_on)) });
          }}
        />
      )}

      {data && (
        <>
          <SectionTitle>Autorisations temporaires</SectionTitle>
          {data.accesses.length === 0 && !adding && (
            <EmptyState icon={CalendarClock} title="Aucune autorisation temporaire">
            </EmptyState>
          )}
          {data.accesses.map((access) => {
            const status = STATUS_LABEL[access.status];
            return (
              <div key={access.id} className={`flex items-start gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-zinc-950/[0.08] ${access.status === "past" ? "opacity-60" : ""}`}>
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
                    <p className="truncate text-xs text-zinc-500">
                      Partagé avec {access.shares.map((share) => share.name).join(", ")}
                    </p>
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
    </Sheet>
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

function AccessForm({ userId, onCancel, onAdded }: { userId: number; onCancel: () => void; onAdded: (a: TemporaryAccess) => void }) {
  const [lists, setLists] = useState<VoterListChoiceItem[] | null>(null);
  const [voterList, setVoterList] = useState<number | null>(null);
  const [place, setPlace] = useState<CityFields>({ city: "", city_lat: null, city_lon: null, country_code: "" });
  const [radius, setRadius] = useState(10);
  const [startsOn, setStartsOn] = useState(todayIso);
  const [endsOn, setEndsOn] = useState(todayIso);
  const [zone, setZone] = useState<ZoneVoterList[] | null>(null);
  const [zoneLoading, setZoneLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Every LEC of the site.
  useEffect(() => {
    api<VoterListChoiceItem[]>("/manage/voter-lists/choices/")
      .then(setLists)
      .catch((e) => (setLists([]), setError(errorMessage(e))));
  }, []);

  const lat = place.city_lat;
  const lon = place.city_lon;
  // Addresses of each LEC in the zone (to show how many the chosen one has there).
  useEffect(() => {
    if (lat === null || lon === null) return;
    let cancelled = false;
    setZoneLoading(true);
    api<ZoneVoterList[]>("/manage/temporary-accesses/zone/", { query: { lat, lon, radius_km: radius } })
      .then((r) => {
        if (cancelled) return;
        setZone(r);
        // No LEC chosen yet: the one with the most addresses there.
        setVoterList((current) => current ?? r[0]?.id ?? null);
      })
      .catch((e) => !cancelled && setError(errorMessage(e)))
      .finally(() => !cancelled && setZoneLoading(false));
    return () => {
      cancelled = true;
    };
  }, [lat, lon, radius]);

  const inZone = zone?.find((l) => l.id === voterList) ?? null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!voterList) return setError("Choisis la LEC.");
    if (lat === null || lon === null) return setError("Choisis la ville dans la liste des résultats.");
    setSaving(true);
    setError(null);
    try {
      onAdded(
        await api<TemporaryAccess>(`/manage/users/${userId}/accesses/`, {
          method: "POST",
          body: { voter_list: voterList, place: place.city, lat, lon, radius_km: radius, starts_on: startsOn, ends_on: endsOn },
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-zinc-50 p-3.5 ring-1 ring-zinc-950/5">
      {error && <Alert>{error}</Alert>}
      {lat !== null && lon !== null && <ZonesOnMap zones={[{ lat, lon, radius_km: radius }]} />}

      <Field label="LEC">
        <div className="relative">
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
          <select
            className={`${inputClass} appearance-none pr-10 ${voterList ? "" : "text-zinc-400"}`}
            value={voterList ?? ""}
            onChange={(e) => setVoterList(e.target.value ? Number(e.target.value) : null)}
            required
          >
            <option value="" disabled>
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

      <CityPicker value={place} onChange={setPlace} />
      <div>
        <p className="mb-1.5 text-[13px] font-semibold text-zinc-700">Rayon autour</p>
        <div className="overflow-hidden">
          <Chips options={RADII_KM} value={radius} onChange={setRadius} format={(km) => `${km} km`} />
        </div>
      </div>

      {lat !== null && voterList !== null && (
        <div className={`rounded-xl bg-white p-2.5 text-sm ring-1 ring-zinc-950/5 ${zoneLoading ? "opacity-50" : ""}`}>
          {!zone ? (
            <span className="inline-flex items-center gap-2 text-zinc-500">
              <Spinner className="size-4" /> Recherche des adresses…
            </span>
          ) : inZone ? (
            <p>
              <span className="font-semibold tabular-nums">{fr(inZone.n_to_visit)}</span> adresse{inZone.n_to_visit > 1 ? "s" : ""} à visiter
              <span className="text-zinc-500"> sur {fr(inZone.n_addresses)} dans la zone</span>
            </p>
          ) : (
            <span className="text-amber-700">
              Aucune adresse de cette LEC dans la zone
              {zone.length > 0 ? ` (${zone.map((l) => l.name).join(", ")} en a).` : " : agrandis le rayon ou choisis une autre ville."}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Field label="Du">
          <DateInput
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
          <DateInput value={endsOn} min={startsOn} onChange={setEndsOn} required />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" size="sm" icon={CalendarClock} loading={saving} disabled={lat === null || !voterList}>
          Autoriser
        </Button>
      </div>
    </form>
  );
}
