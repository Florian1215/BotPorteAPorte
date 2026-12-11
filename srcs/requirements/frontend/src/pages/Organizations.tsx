import { Building2, ChevronRight, Search, ImagePlus, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { api, errorMessage } from "../api/client";
import type { CityFields, OrganizationAdmin } from "../api/types";
import CityPicker from "../components/CityPicker";
import VoterListPicker, { useCityBoundary, type VoterListChoice } from "../components/VoterListPicker";
import { MiniMap } from "../components/map";
import { OrgLogo } from "../components/organization";
import { Alert, Button, EmptyState, Field, inputClass, Loading, SearchBar } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { fold, lecDate } from "../lib/format";
import { SortHeader, useSort } from "../components/sort";
import { AdminSection } from "./Admin";
import OrganizationSettings from "./OrganizationSettings";

/** Sticky column headers, as in the users' and tours' tables. */
const th =
  "sticky top-0 z-10 bg-zinc-50 px-3 py-2.5 text-left text-xs font-semibold whitespace-nowrap text-zinc-500 shadow-[inset_0_-1px_0_rgb(9_9_11/0.1)] first:pl-1 last:pr-1";

/** Site admin: every organization, and creation of new ones. */
export default function Organizations() {
  const { user } = useAuth();
  const [organizations, setOrganizations] = useState<OrganizationAdmin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  // The organization opened in the pop-up (a click on its row).
  const [opened, setOpened] = useState<string | null>(null);
  // Filtered on name, city, country, LEC and constituency (accents and case ignored).
  const shown = organizations?.filter((o) => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const text = fold([o.name, o.city, o.country_code, o.voter_list_name, o.circonscription_label].filter(Boolean).join(" "));
    return words.every((w) => text.includes(w));
  });
  // Click a column's header to sort by it.
  const { sorted, sort, toggle } = useSort(shown, {
    name: (o) => o.name,
    members: (o) => o.n_members ?? 0,
    lec: (o) => o.voter_list_name,
    city: (o) => o.city,
    zone: (o) => (o.radius_km === null ? 0 : o.radius_km), // the city's boundary: the smallest
  });

  useEffect(() => {
    api<OrganizationAdmin[]>("/manage/organizations/")
      .then(setOrganizations)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <AdminSection>
      {/* One line: the search (when there are organizations), then "Nouvelle" at the far right, same height. */}
      {!creating && (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            {organizations && organizations.length > 0 && (
              <SearchBar
                value={query}
                onChange={setQuery}
                placeholder={
                  query ? "Rechercher…" : `Rechercher parmi ${organizations.length} organisation${organizations.length > 1 ? "s" : ""}…`
                }
              />
            )}
          </div>
          <Button size="sm" icon={Plus} className="h-9 shrink-0" onClick={() => setCreating(true)}>
            Nouvelle
          </Button>
        </div>
      )}
      {creating && (
        <CreateOrganization
          onCancel={() => setCreating(false)}
          onCreated={(o) => {
            setOrganizations((list) => [...(list ?? []), o].sort((a, b) => a.name.localeCompare(b.name)));
            setCreating(false);
          }}
        />
      )}
      {error && <Alert>{error}</Alert>}
      {!organizations && !error && <Loading />}
      {organizations?.length === 0 && !creating && (
        <EmptyState icon={Building2} title="Aucune organisation">
          Crée la première pour que les militant·es puissent s'inscrire.
        </EmptyState>
      )}
      {shown && organizations && organizations.length > 0 && shown.length === 0 && <EmptyState icon={Search} title="Aucun résultat" />}
      {shown && shown.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <SortHeader className={th} label="Groupe d'action" column="name" sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Membres" column="members" numeric sort={sort} onSort={toggle} />
              <SortHeader className={th} label="LEC" column="lec" sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Ville" column="city" sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Zone" column="zone" numeric sort={sort} onSort={toggle} />
              <th className={th}>
                <span className="sr-only">Ouvrir</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted?.map((o) => (
              <tr
                key={o.code}
                onClick={() => setOpened(o.code)}
                className="cursor-pointer border-t border-zinc-950/[0.07] hover:bg-zinc-100/60"
              >
                <td className="max-w-80 py-2.5 pr-3 pl-1">
                  <span className="flex min-w-0 items-center gap-3">
                    <OrgLogo organization={o} className="size-9 text-sm" />
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-semibold text-zinc-900">{o.name}</span>
                        {user?.organization?.code === o.code && (
                          <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                            Actuelle
                          </span>
                        )}
                      </span>
                    </span>
                  </span>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                  <span className="font-medium text-zinc-800">{o.n_members ?? 0}</span>
                  {o.n_pending ? <span className="ml-2 text-xs font-semibold text-amber-700">{o.n_pending} à valider</span> : null}
                </td>
                <td className="max-w-64 px-3 py-2.5">
                  {o.voter_list_name ? (
                    <>
                      <span className="block truncate font-medium text-zinc-800">{o.voter_list_name}</span>
                      <span className={`block text-xs ${o.voter_list_date ? "text-zinc-500" : "text-amber-700"}`}>
                        {o.voter_list_date ? lecDate(o.voter_list_date) : "Jamais importée"}
                      </span>
                    </>
                  ) : (
                    <span className="text-zinc-400">Aucune</span>
                  )}
                </td>
                <td className="max-w-48 px-3 py-2.5">
                  {o.city ? (
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-zinc-800">{o.city}</span>
                      {o.country_code && <span className="shrink-0 text-xs font-semibold text-zinc-400">{o.country_code}</span>}
                    </span>
                  ) : (
                    <span className="text-zinc-400">—</span>
                  )}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-zinc-700 tabular-nums">
                  {o.radius_km === null ? "Ville" : `${o.radius_km} km`}
                </td>
                <td className="py-2.5 pr-1 pl-3">
                  <ChevronRight className="ml-auto size-4 text-zinc-300" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {opened && (
        <OrganizationSettings
          code={opened}
          onClose={() => {
            setOpened(null);
            // logo, LEC, members may have changed
            api<OrganizationAdmin[]>("/manage/organizations/")
              .then(setOrganizations)
              .catch((e) => setError(errorMessage(e)));
          }}
        />
      )}
    </AdminSection>
  );
}

function CreateOrganization({ onCancel, onCreated }: { onCancel: () => void; onCreated: (o: OrganizationAdmin) => void }) {
  const [form, setForm] = useState<{ name: string } & CityFields & VoterListChoice>({
    name: "",
    city: "",
    city_lat: null,
    city_lon: null,
    country_code: "",
    voter_list: null,
    radius_km: 30,
  });
  const boundary = useCityBoundary(form.radius_km === null ? form : null);
  const [logo, setLogo] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!logo) return setPreview(null);
    const url = URL.createObjectURL(logo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  const pickLogo = (file: File) => {
    if (file.size > 20 * 1024 * 1024) return setError("Image trop lourde (20 Mo maximum).");
    setError(null);
    setLogo(file);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.city) return setError("Choisis la ville de l'organisation dans la liste.");
    setLoading(true);
    setError(null);
    try {
      const body = new FormData();
      for (const [key, value] of Object.entries(form)) if (value !== null) body.append(key, String(value));
      if (form.radius_km === null) body.append("radius_km", ""); // the city only
      if (logo) body.append("logo", logo);
      onCreated(
        await api<OrganizationAdmin>("/manage/organizations/", {
          method: "POST",
          body,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="grid max-w-4xl gap-4 rounded-2xl bg-white p-4 ring-1 ring-zinc-950/[0.08] md:grid-cols-[minmax(0,1fr)_20rem]"
    >
      <p className="flex items-center gap-2 font-semibold tracking-tight md:col-span-2">
        <Building2 className="size-[18px] text-brand-600" /> Nouvelle organisation
      </p>
      {/* The GA's zone (radius around its city, or the city's boundary): right of the fields, above them on a phone. */}
      <MiniMap
        area={
          form.city_lat !== null && form.city_lon !== null
            ? {
                lat: form.city_lat,
                lon: form.city_lon,
                radius_km: form.radius_km,
                boundary: boundary.geojson,
              }
            : null
        }
        className="h-48 md:order-last md:h-full md:min-h-96"
      />
      <div className="min-w-0 space-y-3">
        {error && <Alert>{error}</Alert>}
        <Field label="Nom">
          <input
            className={inputClass}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="GA Berlin"
            maxLength={128}
            required
            autoFocus
          />
        </Field>
        <CityPicker value={form} onChange={(city) => setForm({ ...form, ...city })} />
        <VoterListPicker auto map={false} value={form} city={form} onChange={(choice) => setForm((f) => ({ ...f, ...choice }))} />
        <Field label="Logo (facultatif)">
          <div className="flex items-center gap-3">
            <div
              className={`flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl ${preview ? "" : "bg-white ring-1 ring-zinc-950/[0.08]"}`}
            >
              {preview ? <img src={preview} alt="" className="size-full object-contain" /> : <ImagePlus className="size-5 text-zinc-300" />}
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) pickLogo(file);
                e.target.value = "";
              }}
            />
            <Button type="button" variant="secondary" size="sm" icon={ImagePlus} onClick={() => fileInput.current?.click()}>
              {logo ? "Changer" : "Choisir une image"}
            </Button>
            {logo && (
              <Button type="button" variant="ghost" size="sm" icon={Trash2} onClick={() => setLogo(null)} aria-label="Retirer le logo" />
            )}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Annuler
          </Button>
          <Button type="submit" icon={Plus} loading={loading}>
            Créer
          </Button>
        </div>
      </div>
    </form>
  );
}
