import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronRight, History, MapPin } from "lucide-react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import { apiKey } from "../api/query";
import type { TourHistoryItem, TourHistoryPage } from "../api/types";
import { Alert, Button, EmptyState, Loading, Sheet } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { RESULTS, formatDistance } from "../lib/constants";

type Scope = "mine" | "all";

/**
 * Tours done, newest first. "mine": the user's own (Historique, under Classement);
 * "all": every tour of the site, with who and in which group (Tournées, site admins).
 */
export default function TourHistory({ scope }: { scope: Scope }) {
  const query = useInfiniteQuery({
    queryKey: apiKey("/tours/history/", { scope }),
    queryFn: ({ pageParam }) => api<TourHistoryPage>("/tours/history/", { query: { scope, offset: pageParam } }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset,
  });
  const tours = query.data?.pages.flatMap((p) => p.tours) ?? [];
  const all = scope === "all";

  return (
    <Sheet title={all ? "Tournées" : "Historique"} subtitle={all ? "Toutes les tournées du site" : "Tes tournées"} locate={false}>
      {query.error && <Alert>{errorMessage(query.error)}</Alert>}
      {query.isPending && <Loading />}
      {query.data && tours.length === 0 && <EmptyState icon={History} title="Aucune tournée pour l'instant" />}
      {tours.length > 0 && (
        <ul className="space-y-2">
          {tours.map((tour) => (
            <TourRow key={tour.id} tour={tour} showWho={all} />
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <Button variant="secondary" className="w-full" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
          Voir plus
        </Button>
      )}
    </Sheet>
  );
}

const dateFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });

function TourRow({ tour, showWho }: { tour: TourHistoryItem; showWho: boolean }) {
  const { user } = useAuth();
  const start = new Date(tour.started_at);
  const where = [tour.area, tour.city].filter(Boolean).join(" · ") || (tour.kind === "free" ? "Tournée libre" : "Tournée préparée");
  const results = RESULTS.filter((r) => tour.results[r.value] > 0);
  // Only the militant who did it can open a tour (map + summary).
  const mine = tour.user.id === user?.id;

  const content = (
    <>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-baseline gap-2">
          <p className="min-w-0 flex-1 truncate font-semibold tracking-tight">{showWho ? tour.user.name : where}</p>
          <p className="shrink-0 text-xs text-zinc-500 tabular-nums">
            {dateFormat.format(start)} · {timeFormat.format(start)}
          </p>
        </div>
        <p className="flex items-center gap-1 truncate text-[13px] text-zinc-500">
          <MapPin className="size-3.5 shrink-0" />
          <span className="truncate">{showWho ? `${where} · ${tour.organization.name}` : tour.kind === "free" ? "Tournée libre" : "Tournée préparée"}</span>
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {tour.status === "active" && <span className="rounded-md bg-brand-50 px-1.5 py-0.5 font-semibold text-brand-700">En cours</span>}
          <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-semibold text-zinc-700 tabular-nums">
            {tour.doors}/{tour.n_stops} porte{tour.doors > 1 ? "s" : ""}
          </span>
          {tour.distance_m != null && <span className="text-zinc-400 tabular-nums">{formatDistance(tour.distance_m)}</span>}
          {results.map((r) => (
            <span key={r.value} title={r.label} className="flex items-center gap-1 font-semibold text-zinc-600 tabular-nums">
              <span className={`flex size-4 items-center justify-center rounded-full text-white ${r.disc}`}>
                <r.icon className="size-2.5" strokeWidth={2.5} />
              </span>
              {tour.results[r.value]}
            </span>
          ))}
        </div>
      </div>
      {mine && <ChevronRight className="size-4 shrink-0 self-center text-zinc-300" />}
    </>
  );
  const className = "flex w-full items-start gap-2 rounded-2xl bg-white p-3 text-left ring-1 ring-zinc-950/[0.08]";
  return (
    <li>
      {mine ? (
        <Link to={`/tours/${tour.id}`} className={`${className} active:bg-zinc-50`}>
          {content}
        </Link>
      ) : (
        <div className={className}>{content}</div>
      )}
    </li>
  );
}
