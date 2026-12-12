import { Building2, ChevronRight, FileSpreadsheet, Plus, Save, Search, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import type { VoterList } from "../api/types";
import AddressImport from "../components/AddressImport";
import ZoneCities from "../components/ZoneCities";
import { Alert, Button, EmptyState, Field, inputClass, Loading, SearchBar, SectionTitle, Sheet } from "../components/ui";
import { importDate, lecDate, matchesQuery } from "../lib/format";
import { Modal } from "../components/Modal";
import { SortHeader, useSort } from "../components/sort";
import { MiniMap } from "../components/map";
import { OrgLogo } from "../components/organization";
import { useApi } from "../api/query";
import { AdminSection } from "./Admin";

const fr = (n: number) => n.toLocaleString("fr");

/** Sticky column headers, as in the users' and organizations' tables. */
const th =
  "sticky top-0 z-10 bg-zinc-50 px-3 py-2.5 text-left text-xs font-semibold whitespace-nowrap text-zinc-500 shadow-[inset_0_-1px_0_rgb(9_9_11/0.1)] first:pl-1 last:pr-1";

/** Site admins: the consular voter lists (LEC). Each organization depends on one of them. */
export default function VoterLists() {
  const [lists, setLists] = useState<VoterList[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  // The LEC opened in the pop-up (a click on its row); the import pop-up of its « Importer » button, with the file picked.
  const [opened, setOpened] = useState<VoterList | null>(null);
  const [picked, setPicked] = useState<{ list: VoterList; file: File } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importing = useRef<VoterList | null>(null);
  const closeImport = () => {
    setPicked(null);
    void reload(); // the addresses' counts may have changed
  };
  const reload = () =>
    api<VoterList[]>("/manage/voter-lists/")
      .then(setLists)
      .catch((e) => setError(errorMessage(e)));
  // Filtered on the LEC's name, country and the organizations depending on it.
  const shown = lists?.filter((l) =>
    matchesQuery([l.name, l.country_code, ...l.organizations.flatMap((o) => [o.name, o.city])].join(" "), query),
  );
  // Click a column's header to sort by it.
  const { sorted, sort, toggle } = useSort(shown, {
    name: (l) => l.name,
    country: (l) => l.country_code,
    addresses: (l) => l.n_active,
    date: (l) => (l.list_date ? new Date(l.list_date).getTime() : null),
    organizations: (l) => l.organizations.length,
  });

  useEffect(() => {
    api<VoterList[]>("/manage/voter-lists/")
      .then(setLists)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <AdminSection>
      {/* « Importer » of a row: the file is picked here, then the import pop-up opens with its dry run. */}
      <input
        ref={fileInput}
        type="file"
        accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file && importing.current) setPicked({ list: importing.current, file });
        }}
      />
      {/* One line: the search (when there are LECs), then "Nouvelle" at the far right, same height. */}
      {!creating && (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            {lists && lists.length > 0 && (
              <SearchBar value={query} onChange={setQuery} placeholder={query ? "Rechercher…" : `Rechercher parmi ${lists.length} LEC…`} />
            )}
          </div>
          <Button size="sm" icon={Plus} className="h-9 shrink-0" onClick={() => setCreating(true)}>
            Nouvelle
          </Button>
        </div>
      )}
      {creating && (
        <VoterListForm
          onCancel={() => setCreating(false)}
          onSaved={(created) => {
            setCreating(false);
            setLists((current) => [...(current ?? []), created].sort((a, b) => a.name.localeCompare(b.name)));
            setOpened(created);
          }}
        />
      )}
      {error && <Alert>{error}</Alert>}
      {!lists && !error && <Loading />}
      {lists?.length === 0 && !creating && (
        <EmptyState icon={FileSpreadsheet} title="Aucune LEC">
          Crée une LEC, importe la liste du consulat, puis rattache-lui les organisations qui en dépendent.
        </EmptyState>
      )}
      {lists && lists.length > 0 && shown?.length === 0 && <EmptyState icon={Search} title="Aucun résultat" />}
      {shown && shown.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr>
              <SortHeader className={th} label="LEC" column="name" sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Pays" column="country" sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Adresses" column="addresses" numeric sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Date" column="date" numeric sort={sort} onSort={toggle} />
              <SortHeader className={th} label="Groupes d'action" column="organizations" numeric sort={sort} onSort={toggle} />
              <th className={th}>
                <span className="sr-only">Importer</span>
              </th>
              <th className={th}>
                <span className="sr-only">Ouvrir</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted?.map((l) => (
              <tr key={l.id} onClick={() => setOpened(l)} className="cursor-pointer border-t border-zinc-950/[0.07] hover:bg-zinc-100/60">
                <td className="max-w-72 py-2.5 pr-3 pl-1">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <FileSpreadsheet className="size-4 shrink-0 text-brand-600" />
                    <span className="truncate font-semibold text-zinc-900">{l.name}</span>
                  </span>
                </td>
                <td className="px-3 py-2.5 text-xs font-semibold text-zinc-500">{l.country_code || "—"}</td>
                <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                  {/* The active ones only; the disabled ones are in the LEC's pop-up. */}
                  <span className="font-medium text-zinc-800">{fr(l.n_active)}</span>
                </td>
                <td className={`px-3 py-2.5 whitespace-nowrap ${l.list_date ? "text-zinc-700" : "text-amber-700"}`}>
                  {l.list_date ? lecDate(l.list_date) : "Jamais importée"}
                </td>
                <td className="max-w-72 px-3 py-2.5">
                  {l.organizations.length === 0 ? (
                    <span className="text-zinc-400">Aucun</span>
                  ) : (
                    <span className="block truncate text-zinc-700" title={l.organizations.map((o) => o.name).join(", ")}>
                      {l.organizations.map((o) => o.name).join(", ")}
                    </span>
                  )}
                </td>
                <td className="px-1 py-1.5">
                  <button
                    type="button"
                    title="Importer la liste du consulat"
                    // Same look as the table's small buttons: light, no frame, grey background on hover.
                    className="flex h-7 items-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800"
                    onClick={(e) => {
                      e.stopPropagation();
                      importing.current = l;
                      fileInput.current?.click();
                    }}
                  >
                    <Upload className="size-3.5" />
                    Importer
                  </button>
                </td>
                <td className="py-2.5 pr-1 pl-2">
                  <ChevronRight className="ml-auto size-4 text-zinc-300" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {opened && (
        <Modal
          title={listTitle(opened)}
          subtitle={listSubtitle(opened)}
          wide
          onClose={() => {
            setOpened(null);
            void reload(); // counts, name, organizations may have changed
          }}
        >
          <VoterListContent
            id={opened.id}
            plain
            onLoaded={setOpened}
            onDeleted={() => {
              setOpened(null);
              void reload();
            }}
          />
        </Modal>
      )}
      {picked && (
        <Modal title="Importer la LEC" subtitle={listTitle(picked.list)} wide onClose={closeImport}>
          <VoterListImport list={picked.list} file={picked.file} onClose={closeImport} />
        </Modal>
      )}
    </AdminSection>
  );
}

/** The import of a LEC alone (its « Importer » button): what the file changes, and the LEC's addresses on a map. */
function VoterListImport({ list, file, onClose }: { list: VoterList; file: File; onClose: () => void }) {
  // The file's addresses on the map (those already located); the LEC's until the file is read.
  const [filePoints, setFilePoints] = useState<[number, number][] | null>(null);
  const { data: dots } = useApi<{ points?: [number, number][] }>(`/manage/voter-lists/${list.id}/addresses/`, { points: 1 });
  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="space-y-1.5 md:sticky md:top-0 md:order-last">
        <MiniMap area={null} points={filePoints ?? dots?.points} className="h-52 md:h-[26rem]" />
      </div>
      <div className="min-w-0">
        <AddressImport voterList={list.id} plain initialFile={file} onPreview={(r) => setFilePoints(r.points ?? [])} onClose={onClose} />
      </div>
    </div>
  );
}

/** Name and country (for geocoding the addresses) of a list: creation, or edition when `list` is given. */
function VoterListForm({
  list,
  compact = false,
  onCancel,
  onSaved,
}: {
  list?: VoterList;
  /** One line: name, country, a small « Enregistrer » (the LEC pop-up). */
  compact?: boolean;
  onCancel?: () => void;
  onSaved: (l: VoterList) => void;
}) {
  const [form, setForm] = useState({ name: list?.name ?? "", country_code: list?.country_code ?? "DE" });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      onSaved(
        await api<VoterList>(list ? `/manage/voter-lists/${list.id}/` : "/manage/voter-lists/", {
          method: list ? "PATCH" : "POST",
          body: form,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className={list ? "space-y-3" : "max-w-xl space-y-3 rounded-2xl bg-white p-4 ring-1 ring-zinc-950/[0.08]"}>
      {!list && (
        <p className="flex items-center gap-2 font-semibold tracking-tight">
          <FileSpreadsheet className="size-[18px] text-brand-600" /> Nouvelle LEC
        </p>
      )}
      {error && <Alert>{error}</Alert>}
      {compact && list ? (
        <div className="flex items-center gap-2">
          <input
            className="block h-9 min-w-0 flex-1 rounded-lg border-0 bg-zinc-100 px-3 text-sm focus:bg-white focus:ring-2 focus:ring-brand-600 focus:outline-none"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            aria-label="Nom"
            maxLength={128}
            required
          />
          <input
            className="block h-9 w-14 rounded-lg border-0 bg-zinc-100 px-2 text-center text-sm uppercase focus:bg-white focus:ring-2 focus:ring-brand-600 focus:outline-none"
            value={form.country_code}
            onChange={(e) => setForm({ ...form, country_code: e.target.value.toUpperCase().slice(0, 2) })}
            aria-label="Pays"
            title="Code pays à 2 lettres des adresses de la liste (pour les localiser)"
            minLength={2}
            maxLength={2}
            required
          />
          <Button type="submit" size="sm" variant="secondary" icon={Save} loading={loading} className="shrink-0">
            Enregistrer
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <Field label="Nom">
            <input
              className={inputClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="LEC Berlin"
              maxLength={128}
              required
              autoFocus={!list}
            />
          </Field>
          <Field label="Pays">
            <input
              className={`${inputClass} uppercase`}
              value={form.country_code}
              onChange={(e) => setForm({ ...form, country_code: e.target.value.toUpperCase().slice(0, 2) })}
              placeholder="DE"
              minLength={2}
              maxLength={2}
              required
              title="Code pays à 2 lettres des adresses de la liste (pour les localiser)"
            />
          </Field>
        </div>
      )}
      {compact && list ? null : list ? (
        <Button type="submit" className="w-full" icon={Save} loading={loading}>
          Enregistrer
        </Button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Annuler
          </Button>
          <Button type="submit" icon={Plus} loading={loading}>
            Créer
          </Button>
        </div>
      )}
    </form>
  );
}

/** One list (route /lec/:id, over the map): see `VoterListContent`. */
export function VoterListDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [list, setList] = useState<VoterList | null>(null);
  return (
    <Sheet title={list ? listTitle(list) : "LEC"} subtitle={list ? listSubtitle(list) : undefined} locate={false}>
      <VoterListContent id={Number(id)} onLoaded={setList} onDeleted={() => navigate("/administration/lec", { replace: true })} />
    </Sheet>
  );
}

const listTitle = (list: VoterList) => (list.list_date ? `${list.name} - ${lecDate(list.list_date)}` : list.name);
const listSubtitle = (list: VoterList) => (list.imported_at ? `Importée le ${importDate(list.imported_at)}` : "Jamais importée");

/**
 * One list: its import (people gone are disabled, addresses not found are left out…), the organizations depending
 * on it, the zones of its cities without GA, its name. `plain`: laid flat (in the admin pop-up), no boxes.
 */
function VoterListContent({
  id,
  plain = false,
  onLoaded,
  onDeleted,
}: {
  id: number;
  plain?: boolean;
  onLoaded?: (list: VoterList) => void;
  onDeleted: () => void;
}) {
  const [list, setList] = useState<VoterList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(() => {
    api<VoterList>(`/manage/voter-lists/${id}/`)
      .then((l) => (setList(l), onLoaded?.(l)))
      .catch((e) => setError(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(load, [load]);

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api(`/manage/voter-lists/${id}/`, { method: "DELETE" });
      onDeleted();
    } catch (e) {
      setError(errorMessage(e));
      setDeleting(false);
    }
  };

  // Its active addresses on the map of the pop-up.
  const { data: dots } = useApi<{ points?: [number, number][] }>(`/manage/voter-lists/${id}/addresses/`, { points: 1 }, { enabled: plain });

  const organizations =
    list &&
    (list.organizations.length === 0 ? (
      <p className="text-sm text-zinc-500">Aucune. Choisis cette LEC à la création d'une organisation, ou dans ses réglages.</p>
    ) : plain ? (
      // Straight dividers between the rows; the hover fills the whole row, up to the dividers.
      <div className="divide-y divide-zinc-950/[0.07]">
        {list.organizations.map((o) => (
          <div key={o.code}>
            <Link
              to={`/organizations/${o.code}`}
              className="-mx-1.5 flex items-center gap-2.5 rounded-lg px-1.5 py-2 text-sm hover:bg-zinc-100"
            >
              <OrgLogo organization={o} className="size-7 text-xs" />
              <span className="min-w-0 flex-1 truncate font-medium">{o.name}</span>
              {o.city && <span className="shrink-0 text-xs text-zinc-500">{o.city}</span>}
              <ChevronRight className="size-3.5 shrink-0 text-zinc-300" />
            </Link>
          </div>
        ))}
      </div>
    ) : (
      <div className="divide-y divide-zinc-950/5 rounded-2xl bg-white ring-1 ring-zinc-950/[0.07]">
        {list.organizations.map((o) => (
          <Link key={o.code} to={`/organizations/${o.code}`} className="flex items-center gap-3 px-3.5 py-3 active:bg-zinc-50">
            <Building2 className="size-[18px] shrink-0 text-zinc-400" />
            <span className="min-w-0 flex-1 truncate font-medium">{o.name}</span>
            {o.city && <span className="shrink-0 text-sm text-zinc-500">{o.city}</span>}
            <ChevronRight className="size-4 shrink-0 text-zinc-300" />
          </Link>
        ))}
      </div>
    ));

  // Each section (its title and what it holds) together; in the pop-up, a lot of room between the sections.
  const section = plain ? "space-y-2.5" : "space-y-3";
  const details = list && (
    <>
      <section className={section}>
        <SectionTitle>Liste du consulat</SectionTitle>
        <AddressImport voterList={list.id} plain={plain} />
      </section>

      <section className={section}>
        <SectionTitle>Organisations rattachées</SectionTitle>
        {organizations}
      </section>

      <section className={section}>
        <SectionTitle>Zones des villes sans GA</SectionTitle>
        <ZoneCities voterList={list.id} plain={plain} />
      </section>

      <section className={section}>
        <SectionTitle>Informations</SectionTitle>
        <VoterListForm
          key={list.id}
          list={list}
          compact={plain}
          onSaved={(updated) => {
            setList(updated);
            onLoaded?.(updated);
            setSaved("Modifications enregistrées.");
          }}
        />
        {list.n_active + list.n_disabled === 0 && (
          <Button variant="ghost" size={plain ? "sm" : "md"} className="w-full" icon={Trash2} onClick={remove} loading={deleting}>
            Supprimer cette LEC
          </Button>
        )}
      </section>
    </>
  );

  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      {saved && <Alert kind="success">{saved}</Alert>}
      {!list && !error && <Loading />}
      {list &&
        (plain ? (
          // Pop-up: the details on the left, condensed; the LEC's addresses on a map on the right (above on a phone).
          <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
            <MiniMap area={null} points={dots?.points} className="h-52 md:order-last md:h-auto md:min-h-[26rem]" />
            <div className="flex min-w-0 flex-col justify-between gap-6">{details}</div>
          </div>
        ) : (
          details
        ))}
    </div>
  );
}
