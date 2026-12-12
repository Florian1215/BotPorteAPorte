import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, History, Share2 } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import { apiKey, useApi } from "../api/query";
import type { ResultValue, TourHistoryItem, TourHistoryPage } from "../api/types";
import { SortHeader, useSort, type SortValue } from "../components/sort";
import TourStory, { recapOfOuting } from "../components/TourStory";
import { Alert, Button, EmptyState, Loading, Sheet } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { RESULTS, formatDistance } from "../lib/constants";
import { AdminSection } from "./Admin";

type Scope = "mine" | "all";

/**
 * Tours done, newest first. "mine": the user's own (Historique, under Classement);
 * "all": every tour of the site, with who and in which group (Tournées, site admins).
 */
export default function TourHistory({ scope }: { scope: Scope }) {
  return scope === "all" ? <AllTours /> : <MyTours />;
}

/** Every tour of the site (admin tab): the table, 30 rows a page, with the page numbers under it. */
function AllTours() {
  const [page, setPage] = useState(1);
  const query = useApi<TourHistoryPage>("/tours/history/", { scope: "all", page }, { placeholderData: keepPreviousData });
  const tours = query.data?.tours ?? [];
  return (
    <div className="mx-auto w-fit max-w-full min-w-[min(100%,48rem)]">
      <AdminSection>
        {query.error && <Alert>{errorMessage(query.error)}</Alert>}
        {query.isPending && <Loading />}
        {query.data && tours.length === 0 && <EmptyState icon={History} title="Aucune tournée pour l'instant" />}
        {tours.length > 0 && (
          <div className={query.isPlaceholderData ? "opacity-60 transition-opacity" : ""}>
            <TourTable groups={groupTours(tours)} showWho flush />
          </div>
        )}
        {(query.data?.pages ?? 1) > 1 && (
          <Pagination
            page={page}
            pages={query.data!.pages!}
            onChange={(next) => {
              setPage(next);
              window.scrollTo({ top: 0 });
            }}
          />
        )}
      </AdminSection>
    </div>
  );
}

/** Page numbers, sober: ‹ 1 … 4 5 6 … 12 › (the first, the last, and two around the current one). */
function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  const shown = [...new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages))].sort((a, b) => a - b);
  const button = "flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-sm tabular-nums";
  return (
    <nav aria-label="Pages" className="flex items-center justify-center gap-1 pt-2">
      <button
        type="button"
        aria-label="Page précédente"
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
        className={`${button} text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 disabled:hover:bg-transparent`}
      >
        <ChevronLeft className="size-4" />
      </button>
      {shown.map((p, i) => (
        <Fragment key={p}>
          {i > 0 && p - shown[i - 1] > 1 && <span className="px-1 text-sm text-zinc-400">…</span>}
          <button
            type="button"
            aria-current={p === page ? "page" : undefined}
            onClick={() => onChange(p)}
            className={`${button} ${p === page ? "bg-zinc-900 font-semibold text-white" : "text-zinc-600 hover:bg-zinc-100"}`}
          >
            {p}
          </button>
        </Fragment>
      ))}
      <button
        type="button"
        aria-label="Page suivante"
        disabled={page === pages}
        onClick={() => onChange(page + 1)}
        className={`${button} text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 disabled:hover:bg-transparent`}
      >
        <ChevronRight className="size-4" />
      </button>
    </nav>
  );
}

/** The militant's own tours (a sheet over the map), loaded 30 at a time with « Voir plus ». */
function MyTours() {
  const scope = "mine";
  const query = useInfiniteQuery({
    queryKey: apiKey("/tours/history/", { scope }),
    queryFn: ({ pageParam }) => api<TourHistoryPage>("/tours/history/", { query: { scope, offset: pageParam } }),
    initialPageParam: "0,0",
    getNextPageParam: (last) => last.next_offset,
  });
  const tours = query.data?.pages.flatMap((p) => p.tours) ?? [];
  return (
    <Sheet title="Historique" subtitle="Tes tournées" locate={false}>
      {query.error && <Alert>{errorMessage(query.error)}</Alert>}
      {query.isPending && <Loading />}
      {query.data && tours.length === 0 && <EmptyState icon={History} title="Aucune tournée pour l'instant" />}
      {/* One block per outing, made for a phone. */}
      {tours.length > 0 && <OutingList groups={groupTours(tours)} />}
      {query.hasNextPage && (
        <Button variant="secondary" className="w-full" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
          Voir plus
        </Button>
      )}
    </Sheet>
  );
}

// Tours of one person less than 2 hours apart are one outing: shown together.
const GROUP_GAP_MS = 2 * 60 * 60 * 1000;

const startOf = (tour: TourHistoryItem) => new Date(tour.started_at).getTime();
const endOf = (tour: TourHistoryItem) => new Date(tour.ended_at ?? tour.started_at).getTime();

/**
 * Tours (newest first) grouped by person: a tour joins the outing of the same person when it ended less than
 * 2 hours before the outing's earliest start (or overlaps it). Groups keep the order of their newest tour.
 */
function groupTours(tours: TourHistoryItem[]): TourHistoryItem[][] {
  const groups: TourHistoryItem[][] = [];
  const open = new Map<number, TourHistoryItem[]>(); // each person's oldest group so far
  for (const tour of tours) {
    const group = open.get(tour.user.id);
    const earliest = group ? startOf(group[group.length - 1]) : null;
    if (group && earliest !== null && endOf(tour) >= earliest - GROUP_GAP_MS) {
      group.push(tour);
    } else {
      const created = [tour];
      groups.push(created);
      open.set(tour.user.id, created);
    }
  }
  return groups;
}

const shortDay = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const dayWithYear = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
/** "dim. 15 nov.", with the year when not this one (the separators are the elections, not the years). */
const dayFormat = { format: (date: Date) => (date.getFullYear() === new Date().getFullYear() ? shortDay : dayWithYear).format(date) };
/** The election of an outing (its newest tour that has one): the label of its separator. */
const electionOf = (group: TourHistoryItem[]) => group.find((t) => t.election)?.election ?? "Sans élection";
const timeFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** "14:05 → 17:30" (just the start while the tour has no end). */
const hours = (start: Date, end: Date | null) =>
  end && end.getTime() !== start.getTime() ? `${timeFormat.format(start)} → ${timeFormat.format(end)}` : timeFormat.format(start);

/** Date cell: "dim. 15 nov.", then in grey "14:05 → 17:30" (the election is a separator of the table). */
function When({ start, end }: { start: Date; end: Date | null }) {
  return (
    <>
      {dayFormat.format(start)}
      <span className="block text-xs whitespace-nowrap text-zinc-500 tabular-nums">{hours(start, end)}</span>
    </>
  );
}

/** Place of a tour: its city only. */
const placeOf = (tour: TourHistoryItem) => tour.city || "—";

const sum = (tours: TourHistoryItem[], value: (t: TourHistoryItem) => number) => tours.reduce((total, t) => total + value(t), 0);

/** Figures of one row: a tour, or the totals of an outing. */
type Row = {
  kinds: TourHistoryItem["kind"][];
  active: boolean;
  doors: number;
  stops: number;
  distance: number | null;
  results: Record<ResultValue, number>;
};

const rowOf = (tours: TourHistoryItem[]): Row => {
  const distances = tours.map((t) => t.distance_m).filter((d): d is number => d != null);
  return {
    kinds: [...new Set(tours.map((t) => t.kind))],
    active: tours.some((t) => t.status === "active"),
    doors: sum(tours, (t) => t.doors),
    stops: sum(tours, (t) => t.n_stops),
    distance: distances.length ? distances.reduce((a, b) => a + b, 0) : null,
    results: Object.fromEntries(RESULTS.map((r) => [r.value, sum(tours, (t) => t.results[r.value] ?? 0)])) as Record<ResultValue, number>,
  };
};

type Kind = TourHistoryItem["kind"] | "mixed";

const KIND_BADGE: Record<Kind, { label: string; className: string }> = {
  free: { label: "Libre", className: "bg-sky-50 text-sky-700" },
  predefined: { label: "Préparée", className: "bg-amber-50 text-amber-800" },
  bot: { label: "Ancien bot", className: "bg-zinc-100 text-zinc-600" },
  mixed: { label: "Mix", className: "bg-violet-50 text-violet-700" },
};

/** One badge per kind, except an outing with free and prepared tours: "Mix". */
const badgesOf = (kinds: TourHistoryItem["kind"][]): Kind[] =>
  kinds.includes("free") && kinds.includes("predefined") ? ["mixed", ...kinds.filter((k) => k !== "free" && k !== "predefined")] : kinds;

const th = "px-3 py-2.5 text-left text-xs font-semibold whitespace-nowrap text-zinc-500";
const td = "px-3 py-2.5 align-middle whitespace-nowrap";

/**
 * Tours as a table, one column per figure (doors, distance, each result) so tours compare at a glance.
 * An outing of several tours is one row with its totals; its arrow (right, down once open) shows each tour under it.
 */
function TourTable({ groups, showWho, flush }: { groups: TourHistoryItem[][]; showWho: boolean; flush: boolean }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // Click a column's header to sort the outings by it (their totals).
  const columns: Record<string, (g: TourHistoryItem[]) => SortValue> = {
    date: (g) => startOf(g[g.length - 1]),
    who: (g) => g[g.length - 1].user.name,
    type: (g) => badgesOf(rowOf(g).kinds).join(" "),
    place: (g) => [...new Set(g.map(placeOf))].join(", "),
    doors: (g) => rowOf(g).doors,
    distance: (g) => rowOf(g).distance,
    ...Object.fromEntries(RESULTS.map((r) => [r.value, (g: TourHistoryItem[]) => rowOf(g).results[r.value]])),
  };
  const { sorted, sort, toggle: sortBy } = useSort(groups, columns);
  const header = (label: ReactNode, column: string, numeric: boolean, align: "left" | "right" | "center" = "left", title?: string) => (
    <SortHeader
      className={`${head} ${align === "right" ? "text-right" : align === "center" ? "text-center" : ""}`}
      label={label}
      column={column}
      numeric={numeric}
      align={align}
      title={title}
      sort={sort}
      onSort={sortBy}
    />
  );

  // The outings by election (in date order): one <tbody> each, the election in a margin on its left. Sorted by
  // another column, the elections would split the order: one block, no election.
  const byDate = !sort || sort.key === "date";
  const years: { year: string | null; groups: TourHistoryItem[][] }[] = [];
  for (const group of sorted ?? []) {
    const year = byDate ? electionOf(group) : null;
    if (years.length > 0 && years[years.length - 1].year === year) years[years.length - 1].groups.push(group);
    else years.push({ year, groups: [group] });
  }

  // Header cells stay at the top of the page while scrolling (admin tab), with their line under them.
  // By election, the first election's line is the one under the header: no second line there.
  const head = `${th} ${flush ? `sticky top-0 z-10 bg-zinc-50 ${byDate ? "" : "shadow-[inset_0_-1px_0_rgb(9_9_11/0.1)]"}` : ""}`;

  return (
    // No horizontal scroll box on the admin tab: it would stop the header from sticking to the page.
    <div className={flush ? "" : "overflow-x-auto rounded-2xl bg-white ring-1 ring-zinc-950/[0.08]"}>
      <table className="w-full text-sm">
        <thead className={flush ? "" : "border-b border-zinc-950/5 bg-zinc-50/80"}>
          <tr>
            <th className={head}>
              <span className="sr-only">Élection</span>
            </th>
            {header("Date", "date", true)}
            {showWho && header("Militant·e", "who", false)}
            {header("Type", "type", false)}
            {header("Lieu", "place", false)}
            {header("Portes", "doors", true, "right")}
            {header("Distance", "distance", true, "right")}
            {RESULTS.map((r) => (
              <Fragment key={r.value}>
                {header(
                  <>
                    <span className={`flex size-5 items-center justify-center rounded-full text-white ${r.disc}`}>
                      <r.icon className="size-3" strokeWidth={2.5} />
                    </span>
                    <span className="sr-only">{r.label}</span>
                  </>,
                  r.value,
                  true,
                  "center",
                  r.label,
                )}
              </Fragment>
            ))}
            <th className={head}>
              <span className="sr-only">Détails</span>
            </th>
          </tr>
        </thead>
        {years.map(({ year, groups: ofYear }) => {
          // Rows of the year: one per outing, plus its tours when unfolded.
          const rowSpan = ofYear.reduce((n, g) => n + 1 + (g.length > 1 && open.has(g[g.length - 1].id) ? g.length : 0), 0);
          const lead = (
            <td rowSpan={rowSpan} className="w-0 border-t border-zinc-950/10 pt-2.5 pr-5 pl-1 align-top">
              {year !== null && (
                <span
                  className={`block w-32 text-sm leading-snug font-semibold tracking-tight text-zinc-900 ${flush ? "sticky top-12" : ""}`}
                >
                  {year}
                </span>
              )}
            </td>
          );
          return (
            <tbody key={year ?? "all"}>
              {ofYear.map((group, index) => {
                const first = group[group.length - 1]; // newest first: the last one started first
                // The first row of a year carries the year's cell and its darker line.
                const top =
                  index === 0 ? { lead, className: "border-t border-zinc-950/10" } : { className: "border-t border-zinc-950/[0.07]" };
                if (group.length === 1) return <TourTr key={first.id} tour={first} showWho={showWho} {...top} />;
                const expanded = open.has(first.id);
                const end = new Date(Math.max(...group.map(endOf)));
                return (
                  <Fragment key={first.id}>
                    <Tr
                      lead={top.lead}
                      row={rowOf(group)}
                      date={<When start={new Date(first.started_at)} end={end} />}
                      who={showWho ? <Who tour={first} organizations={[...new Set(group.map((t) => t.organization.name))]} /> : null}
                      place={
                        <>
                          <span className="font-semibold text-zinc-900">{group.length} tournées</span>
                          <span className="block max-w-56 truncate text-xs text-zinc-500">
                            {[...new Set(group.map(placeOf))].join(", ")}
                          </span>
                        </>
                      }
                      end={
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-label={expanded ? "Masquer le détail des tournées" : "Voir le détail des tournées"}
                          onClick={() => toggle(first.id)}
                          className="ml-auto flex size-7 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
                        >
                          <ChevronRight className={`size-4 transition ${expanded ? "rotate-90" : ""}`} strokeWidth={2.5} />
                        </button>
                      }
                      className={`${top.className} ${expanded ? "bg-brand-50/30" : ""}`}
                    />
                    {expanded &&
                      group.map((tour) => (
                        <TourTr key={tour.id} tour={tour} showWho={showWho} nested className="border-t border-zinc-950/[0.035]" />
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function Who({ tour, organizations }: { tour: TourHistoryItem; organizations: string[] }) {
  return (
    <>
      <span className="font-semibold text-zinc-900">{tour.user.name}</span>
      <span className="block max-w-48 truncate text-xs text-zinc-500">{organizations.join(", ")}</span>
    </>
  );
}

/** One tour; only the militant who did it can open it (map + summary). */
function TourTr({
  tour,
  showWho,
  nested = false,
  lead,
  className = "",
}: {
  tour: TourHistoryItem;
  showWho: boolean;
  nested?: boolean;
  lead?: ReactNode;
  className?: string;
}) {
  // The admin's table: a row is not a link (the militant opens their tours from their own history).
  const start = new Date(tour.started_at);
  const end = tour.ended_at ? new Date(tour.ended_at) : null;
  return (
    <Tr
      row={rowOf([tour])}
      date={
        nested ? (
          // Same size as the outing's grey hours (no indent): unfolding never widens the date column.
          <span className="text-xs whitespace-nowrap text-zinc-600 tabular-nums">{hours(start, end)}</span>
        ) : (
          <When start={start} end={end} />
        )
      }
      who={
        showWho ? nested ? <span className="text-zinc-400">↳</span> : <Who tour={tour} organizations={[tour.organization.name]} /> : null
      }
      place={<span className="block max-w-56 truncate">{placeOf(tour)}</span>}
      end={null}
      lead={lead}
      className={`${className} ${nested ? "bg-zinc-50/70 text-[13px]" : ""}`}
    />
  );
}

function Tr({
  lead,
  row,
  date,
  who,
  place,
  end,
  onClick,
  className = "",
}: {
  /** First row of an election: the election's cell (spanning its rows). */
  lead?: ReactNode;
  row: Row;
  date: ReactNode;
  who: ReactNode | null;
  place: ReactNode;
  end: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <tr onClick={onClick} className={`${onClick ? "cursor-pointer hover:bg-zinc-100/70" : ""} ${className}`}>
      {lead}
      <td className={`${td} text-zinc-800`}>{date}</td>
      {who !== null && <td className={td}>{who}</td>}
      <td className={td}>
        <span className="flex flex-wrap gap-1">
          {badgesOf(row.kinds).map((kind) => (
            <span key={kind} className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${KIND_BADGE[kind].className}`}>
              {KIND_BADGE[kind].label}
            </span>
          ))}
          {row.active && <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-xs font-semibold text-brand-700">En cours</span>}
        </span>
      </td>
      <td className={`${td} text-zinc-700`}>{place}</td>
      <td className={`${td} text-right font-semibold text-zinc-800 tabular-nums`}>
        {row.doors || <span className="font-normal text-zinc-300">—</span>}
      </td>
      <td className={`${td} text-right text-zinc-600 tabular-nums`}>{row.distance != null ? formatDistance(row.distance) : "—"}</td>
      {RESULTS.map((r) => (
        <td
          key={r.value}
          className={`${td} text-center tabular-nums ${row.results[r.value] ? "font-semibold text-zinc-800" : "text-zinc-300"}`}
        >
          {row.results[r.value] || "–"}
        </td>
      ))}
      <td className={`${td} text-right`}>{end}</td>
    </tr>
  );
}

// --------------------------------------------------------------------------- the militant's own history (mobile)

/**
 * The militant's outings, newest first, made for a phone: no table, one block per outing (date, hours, places,
 * doors, results). Each can be shared as a story with the totals of all its tours; an outing of several tours
 * unfolds into them, a tour opens its page.
 */
function OutingList({ groups }: { groups: TourHistoryItem[][] }) {
  const { user } = useAuth();
  const [sharing, setSharing] = useState<TourHistoryItem[] | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());

  return (
    <div className="-mx-6 divide-y divide-zinc-950/[0.07]">
      {sharing && (
        <TourStory
          recap={recapOfOuting(sharing)}
          tourIds={sharing.map((t) => t.id)}
          organization={user?.organization ? { name: user.organization.name, logo_url: user.organization.logo_url ?? null } : null}
          onClose={() => setSharing(null)}
        />
      )}
      {groups.map((group, index) => {
        const first = group[group.length - 1]; // newest first: the last one started first
        const start = new Date(first.started_at);
        const end = new Date(Math.max(...group.map(endOf)));
        const row = rowOf(group);
        // A separator above the first outing of each election (newest first).
        const election = electionOf(group);
        const newElection = index === 0 || electionOf(groups[index - 1]) !== election;
        const several = group.length > 1;
        const expanded = open.has(first.id);
        const opensTour = !several && first.kind !== "bot";
        const toggle = () =>
          setOpen((current) => {
            const next = new Set(current);
            if (!next.delete(first.id)) next.add(first.id);
            return next;
          });
        return (
          <Fragment key={first.id}>
            {newElection && <p className="bg-zinc-50 px-6 py-1.5 text-sm font-semibold text-zinc-900">{election}</p>}
            <div className="px-6 py-3">
              <div className="flex items-start gap-3">
                <OutingLink to={opensTour ? `/tours/${first.id}` : null} onToggle={several ? toggle : undefined}>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-zinc-900 first-letter:uppercase">{dayFormat.format(start)}</span>
                    <span className="text-xs text-zinc-500 tabular-nums">{hours(start, group.some((t) => t.ended_at) ? end : null)}</span>
                    {badgesOf(row.kinds).map((kind) => (
                      <span key={kind} className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${KIND_BADGE[kind].className}`}>
                        {KIND_BADGE[kind].label}
                      </span>
                    ))}
                    {row.active && (
                      <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700">En cours</span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-zinc-500">
                    {several ? `${group.length} tournées · ` : ""}
                    {[...new Set(group.map(placeOf))].join(", ")}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span>
                      <span className="font-semibold text-zinc-900 tabular-nums">{row.doors}</span>{" "}
                      <span className="text-zinc-500">porte{row.doors > 1 ? "s" : ""}</span>
                    </span>
                    {RESULTS.filter((r) => row.results[r.value] > 0).map((r) => (
                      <span key={r.value} className="inline-flex items-center gap-1 text-zinc-700 tabular-nums" title={r.label}>
                        <span className={`flex size-4 items-center justify-center rounded-full text-white ${r.disc}`}>
                          <r.icon className="size-2.5" strokeWidth={2.5} />
                        </span>
                        {row.results[r.value]}
                      </span>
                    ))}
                    {row.distance != null && <span className="text-zinc-500 tabular-nums">{formatDistance(row.distance)}</span>}
                  </span>
                </OutingLink>
                {/* Share the outing (all its tours) as a story. */}
                {row.doors > 0 && (
                  <button
                    type="button"
                    onClick={() => setSharing(group)}
                    aria-label="Partager en story"
                    title="Partager en story"
                    className="flex size-9 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
                  >
                    <Share2 className="size-[18px]" />
                  </button>
                )}
              </div>
              {several && expanded && (
                <div className="mt-2 divide-y divide-zinc-950/[0.06] border-l-2 border-zinc-200 pl-3">
                  {group.map((tour) => {
                    const tourStart = new Date(tour.started_at);
                    const content = (
                      <>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs text-zinc-500 tabular-nums">
                            {hours(tourStart, tour.ended_at ? new Date(tour.ended_at) : null)} · {KIND_BADGE[tour.kind].label}
                          </span>
                          <span className="block truncate text-sm text-zinc-800">{placeOf(tour)}</span>
                        </span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">{tour.doors}</span>
                        {tour.kind !== "bot" && <ChevronRight className="size-4 shrink-0 text-zinc-300" />}
                      </>
                    );
                    return tour.kind !== "bot" ? (
                      <Link key={tour.id} to={`/tours/${tour.id}`} className="flex items-center gap-2 py-2 active:bg-zinc-50">
                        {content}
                      </Link>
                    ) : (
                      <div key={tour.id} className="flex items-center gap-2 py-2">
                        {content}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/** The outing's text: opens its tour (a single tour), unfolds its tours (several), or nothing (an old bot outing). */
function OutingLink({ to, onToggle, children }: { to: string | null; onToggle?: () => void; children: ReactNode }) {
  const className = "-my-1 block min-w-0 flex-1 rounded-lg py-1 text-left";
  if (onToggle)
    return (
      <button type="button" onClick={onToggle} className={`${className} active:bg-zinc-50`}>
        {children}
      </button>
    );
  if (to)
    return (
      <Link to={to} className={`${className} active:bg-zinc-50`}>
        {children}
      </Link>
    );
  return <div className={className}>{children}</div>;
}
