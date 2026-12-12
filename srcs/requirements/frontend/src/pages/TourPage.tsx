import {
  ArrowRight,
  CircleStop,
  Clock,
  DoorOpen,
  Flag,
  Footprints,
  House,
  Mail,
  MailX,
  Navigation,
  Route as RouteIcon,
  Share2,
  SkipForward,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Marker, Polyline } from "react-leaflet";
import { Link, useNavigate, useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import type { AbsentDetail, ResultValue, Stop, Tour } from "../api/types";
import { FitBounds, FlyTo, MapLayers, PinMarker, stopIcon } from "../components/map";
import TourStory, { recapOfTour } from "../components/TourStory";
import { Alert, Button, OverlaySpinner, ResultButtons, Sheet, StatTile } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import {
  ABSENT_DETAIL_BY_VALUE,
  NAVIGATION_APPS,
  RESULT_BY_VALUE,
  RESULTS,
  formatDistance,
  formatDuration,
  navigationUrl,
} from "../lib/constants";

export default function TourPage() {
  const { id } = useParams();
  const [tour, setTour] = useState<Tour | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Tour>(`/tours/${id}/`)
      .then(setTour)
      .catch((e) => setError(errorMessage(e)));
  }, [id]);
  useEffect(load, [load]);

  if (error && !tour)
    return (
      <Sheet title="Tournée introuvable">
        <Alert>{error}</Alert>
      </Sheet>
    );
  if (!tour) return <OverlaySpinner />;
  if (tour.status === "completed")
    return (
      <>
        <TourLayers tour={tour} groups={groupStops(tour.stops)} />
        <TourSummary tour={tour} />
      </>
    );
  return <TourControls tour={tour} setTour={setTour} />;
}

/** Pause on the chosen feedback before moving on to the next door. */
const ADVANCE_DELAY_MS = 700;

/** People living at the same address are visited together: one marker, one card, individual feedback. */
type Group = { key: string; stops: Stop[] };

function groupStops(stops: Stop[]): Group[] {
  const groups = new Map<string, Group>();
  for (const stop of stops) {
    const a = stop.address;
    const key = `${a.address}|${a.zip_code}|${a.city}`.toLowerCase().replace(/\s+/g, " ");
    const group = groups.get(key) ?? { key, stops: [] };
    group.stops.push(stop);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function groupColor(group: Group, isCurrent: boolean, skipped: Set<number>): string {
  const results = new Set(group.stops.map((s) => s.result));
  if (results.has(null)) {
    if (isCurrent) return "#d1271c";
    // Skipped for later: lighter, so the route ahead stands out.
    return group.stops.every((s) => s.result || skipped.has(s.id)) ? "#a1a1aa" : "#3f3f46";
  }
  return results.size === 1 ? RESULT_BY_VALUE[group.stops[0].result!].color : "#71717a";
}

const ABSENT_DETAIL_ICONS: Record<AbsentDetail, LucideIcon> = { leaflet: Mail, mailbox_inaccessible: MailX };

/** Light background of the "Adresse visitée" line, in the color of the feedback. */
const LAST_VISIT_TONES: Record<ResultValue, string> = {
  commitment_to_vote: "bg-emerald-50 text-emerald-800 ring-emerald-600/15",
  good_conversation: "bg-teal-50 text-teal-800 ring-teal-600/15",
  not_interested: "bg-violet-50 text-violet-800 ring-violet-600/15",
  do_not_contact: "bg-zinc-100 text-zinc-700 ring-zinc-500/15",
  address_to_retry: "bg-amber-50 text-amber-800 ring-amber-500/20",
  address_failure: "bg-red-50 text-red-800 ring-red-600/15",
};

/**
 * "Adresse visitée · Consulaire 2026" + the feedback as a small colored icon (same color and icon as its button).
 * The full wording (result, date) is in the tooltip / for screen readers.
 */
function LastVisit({ visit }: { visit: NonNullable<Stop["last_visit"]> }) {
  const result = RESULT_BY_VALUE[visit.result];
  const date = new Date(visit.at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const detail = visit.result === "address_to_retry" && visit.detail ? ABSENT_DETAIL_BY_VALUE[visit.detail] : null;
  const election = (visit.election ?? "").replace(/^pour (l'élection |l'|« )?/, "").replace(/ »$/, "");
  const full = `${result.label}${detail ? ` (${detail.label.toLowerCase()})` : ""} le ${date}${visit.election ? ` ${visit.election}` : ""}`;
  const DetailIcon = detail ? ABSENT_DETAIL_ICONS[detail.value] : null;
  return (
    <p
      className={`flex items-center gap-2 rounded-xl px-3 py-1.5 text-[13px] ring-1 ${LAST_VISIT_TONES[visit.result]}`}
      title={full}
      aria-label={`Adresse visitée : ${full}`}
    >
      <span className="min-w-0 flex-1 truncate">
        Adresse visitée
        {election && (
          <>
            {" "}
            · <span className="font-semibold">{election[0].toUpperCase() + election.slice(1)}</span>
          </>
        )}
      </span>
      <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-white ${result.disc}`}>
        <result.icon className="size-3.5" strokeWidth={2.5} />
      </span>
      {DetailIcon && (
        <span className="-ml-1 flex size-6 shrink-0 items-center justify-center rounded-full bg-white text-amber-700 ring-1 ring-amber-500/30">
          <DetailIcon className="size-3.5" strokeWidth={2.5} />
        </span>
      )}
    </p>
  );
}

/**
 * Addresses skipped "for later" during a tour: the next door after a feedback jumps over them, but they stay
 * in the tour (tap them on the map to visit them, or finish without them: they are released like any unvisited one).
 * Kept on this device only, per tour.
 */
function useSkipped(tourId: number) {
  const storageKey = `tour:${tourId}:skipped`;
  const [skipped, setSkipped] = useState<Set<number>>(() => {
    try {
      return new Set<number>(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
    } catch {
      return new Set<number>();
    }
  });
  useEffect(() => {
    try {
      if (skipped.size) localStorage.setItem(storageKey, JSON.stringify([...skipped]));
      else localStorage.removeItem(storageKey);
    } catch {
      /* storage unavailable (private mode): skipping still works until the page is reloaded */
    }
  }, [storageKey, skipped]);
  return [skipped, setSkipped] as const;
}

/** Full name (all first names + usage name): needed to find the right doorbell. */
function personName(stop: Stop) {
  return [stop.address.first_names || stop.address.first_name, stop.address.name].filter(Boolean).join(" ");
}

function TourLayers({
  tour,
  groups,
  currentKey,
  skipped = new Set(),
  onSelect,
}: {
  tour: Tour;
  groups: Group[];
  currentKey?: string;
  skipped?: Set<number>;
  onSelect?: (stopId: number) => void;
}) {
  const allPoints = useMemo<[number, number][]>(
    () => [
      [tour.start.lat, tour.start.lon],
      ...(tour.end ? [[tour.end.lat, tour.end.lon] as [number, number]] : []),
      ...tour.stops.map((s) => [s.address.lat, s.address.lon] as [number, number]),
    ],
    [tour.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const stopsLine = useMemo<[number, number][]>(
    () => [
      [tour.start.lat, tour.start.lon],
      ...groups.map((g) => [g.stops[0].address.lat, g.stops[0].address.lon] as [number, number]),
      ...(tour.end ? [[tour.end.lat, tour.end.lon] as [number, number]] : []),
    ],
    [groups, tour.start, tour.end],
  );
  const isActive = tour.status === "active";
  // User preference (Mon compte): the walking route along the streets, or straight lines door to door.
  const { user } = useAuth();
  const street = user?.route_display !== "straight" && !!tour.route;

  return (
    <MapLayers>
      <FitBounds points={allPoints} fitKey={`${tour.id}-${tour.status}`} />
      {street ? (
        <Polyline
          positions={tour.route!}
          interactive={false}
          pathOptions={{ color: "#d1271c", weight: 5, opacity: 0.55, lineCap: "round", lineJoin: "round" }}
        />
      ) : (
        <Polyline
          positions={stopsLine}
          interactive={false}
          pathOptions={{ color: "#d1271c", weight: 3, opacity: 0.7, dashArray: "6 8", lineCap: "round", lineJoin: "round" }}
        />
      )}
      <PinMarker point={tour.start} color="#059669" label="Départ" kind="start" />
      {tour.end && <PinMarker point={tour.end} color="#18181b" label="Arrivée" kind="end" />}
      {groups.map((group) => {
        const first = group.stops[0];
        const isCurrent = isActive && group.key === currentKey;
        const color = groupColor(group, isCurrent, skipped);
        const target = group.stops.find((s) => !s.result) ?? first;
        return (
          <Marker
            // Leaflet reads `interactive` only when a marker is created: a new key when the tour starts
            // (draft → active), otherwise the markers stay unclickable until the page is reloaded.
            key={`${group.key}-${color}-${isCurrent}-${!!onSelect}`}
            position={[first.address.lat, first.address.lon]}
            icon={stopIcon(first.position + 1, color, isCurrent, isCurrent ? 34 : 28, group.stops.length)}
            zIndexOffset={isCurrent ? 1000 : 0}
            interactive={!!onSelect}
            eventHandlers={onSelect ? { click: () => onSelect(target.id) } : {}}
          />
        );
      })}
    </MapLayers>
  );
}

function TourControls({ tour, setTour }: { tour: Tour; setTour: (t: Tour) => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const navigationAppLabel = NAVIGATION_APPS.find((a) => a.value === user?.navigation_app)?.label ?? "Google Maps";
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [browsing, setBrowsing] = useState(false);

  const isDraft = tour.status === "draft";
  const groups = useMemo(() => groupStops(tour.stops), [tour.stops]);
  const [skipped, setSkipped] = useSkipped(tour.id);
  const remaining = tour.stops.filter((s) => !s.result);
  // The doors still to do in order, without those skipped for later.
  const toVisit = remaining.filter((s) => !skipped.has(s.id));
  const skippedGroups = groups.filter((g) => g.stops.some((s) => !s.result) && g.stops.every((s) => s.result || skipped.has(s.id)));
  const visitedCount = tour.stops.length - remaining.length;
  // Every door done: stay on the last person visited (their feedback can still be changed), with "Terminer".
  const allDone = !isDraft && tour.stops.length > 0 && remaining.length === 0;
  const lastVisited = useMemo(
    () =>
      [...tour.stops]
        .filter((st) => st.result && st.visited_at)
        .sort((x, y) => (x.visited_at! < y.visited_at! ? 1 : x.visited_at! > y.visited_at! ? -1 : y.position - x.position))[0],
    [tour.stops],
  );
  const current: Stop | undefined = tour.stops.find((s) => s.id === selectedId) ?? toVisit[0] ?? (allDone ? lastVisited : undefined);
  const group = current ? groups.find((g) => g.stops.some((s) => s.id === current.id)) : undefined;

  // People already visited, in the order they were done: what "back" walks through.
  const history = useMemo(
    () =>
      tour.stops
        .filter((st) => st.result && st.visited_at)
        .sort((x, y) => (x.visited_at! === y.visited_at! ? x.position - y.position : x.visited_at! < y.visited_at! ? -1 : 1))
        .map((st) => st.id),
    [tour.stops],
  );

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const startTour = () => run("start", async () => setTour(await api<Tour>(`/tours/${tour.id}/start/`, { method: "POST" })));
  const cancelDraft = () =>
    run("cancel", async () => {
      await api(`/tours/${tour.id}/`, { method: "DELETE" });
      navigate("/", { replace: true });
    });
  const finish = () =>
    run("finish", async () => {
      if (visitedCount === 0) {
        // No door knocked: the tour is simply cancelled (addresses released, nothing recorded).
        await api(`/tours/${tour.id}/`, { method: "DELETE" });
        navigate("/", { replace: true });
        return;
      }
      setTour(await api<Tour>(`/tours/${tour.id}/finish/`, { method: "POST" }));
    });
  // After a feedback, stay a moment on the person (the chosen button shows as selected), then slide to the next door.
  const advanceTimer = useRef<number | undefined>(undefined);
  const [advancing, setAdvancing] = useState(false);
  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);
  const record = (stopIds: number[], result: ResultValue, absentDetail?: AbsentDetail) =>
    run(absentDetail ? `${result}:${absentDetail}` : result, async () => {
      window.clearTimeout(advanceTimer.current);
      const stay = current?.id ?? null;
      setSkipped((prev) => (stopIds.some((sid) => prev.has(sid)) ? new Set([...prev].filter((sid) => !stopIds.includes(sid))) : prev));
      const updated = await api<Tour>(`/tours/${tour.id}/results/`, {
        method: "POST",
        body: { stop_ids: stopIds, result, absent_detail: absentDetail ?? "" },
      });
      setSelectedId(stay);
      setTour(updated);
      setAdvancing(true);
      const building = groupStops(updated.stops).find((g) => g.stops.some((st) => st.id === stay));
      const nextInBuilding = building?.stops.find((st) => !st.result)?.id ?? null;
      advanceTimer.current = window.setTimeout(() => {
        setAdvancing(false);
        setBrowsing(false);
        setSelectedId(nextInBuilding);
      }, ADVANCE_DELAY_MS);
    });
  // Tapping the selected feedback again removes it: stay on the person, to visit again.
  const clear = (stopId: number) =>
    run("clear", async () => {
      window.clearTimeout(advanceTimer.current);
      setAdvancing(false);
      const updated = await api<Tour>(`/tours/${tour.id}/results/`, { method: "DELETE", query: { stop_ids: String(stopId) } });
      setBrowsing(true);
      setSelectedId(stopId);
      setTour(updated);
    });
  // Skip the whole address for later: go on to the next door; it stays on the map, to come back to it.
  const skipAddress = (stops: Stop[]) => {
    window.clearTimeout(advanceTimer.current);
    setAdvancing(false);
    setSkipped((prev) => new Set([...prev, ...stops.filter((st) => !st.result).map((st) => st.id)]));
    setBrowsing(false);
    setSelectedId(null);
  };
  const unskipAddress = (stops: Stop[]) => {
    const ids = new Set(stops.map((st) => st.id));
    setSkipped((prev) => new Set([...prev].filter((sid) => !ids.has(sid))));
  };
  const openStop = (stopId: number) => {
    window.clearTimeout(advanceTimer.current);
    setAdvancing(false);
    setBrowsing(true);
    setSelectedId(stopId);
  };

  // Back to the previous person, their feedback still selected (tap another one to change it).
  const viewedIndex = browsing && current ? history.indexOf(current.id) : -1;
  const backId = viewedIndex > 0 ? history[viewedIndex - 1] : viewedIndex === -1 ? history.at(-1) : undefined;
  const backStop = backId !== undefined ? tour.stops.find((st) => st.id === backId) : undefined;
  const goBack = () => {
    window.clearTimeout(advanceTimer.current);
    if (advancing) {
      setAdvancing(false); // still on the person just marked: simply stay there
      setBrowsing(true);
      return;
    }
    if (backStop) {
      setBrowsing(true);
      setSelectedId(backStop.id);
    }
  };

  const layers = (
    <>
      <TourLayers
        tour={tour}
        groups={groups}
        currentKey={group?.key}
        skipped={skipped}
        onSelect={isDraft ? undefined : (id) => (setBrowsing(true), setSelectedId(id))}
      />
      {!isDraft && current && (
        <MapLayers>
          <FlyTo point={[current.address.lat, current.address.lon]} />
        </MapLayers>
      )}
    </>
  );

  // Viewing another door than the next one (picked on the map, or after "back"): offer to resume instead.
  // Only skipped addresses left: back to the end screen (finish, or pick one of them).
  const nextLink = browsing && !advancing && remaining.length > 0 && (
    <button
      type="button"
      onClick={() => (setBrowsing(false), setSelectedId(null))}
      className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-zinc-500 active:bg-zinc-100"
    >
      <span className="truncate">{toVisit.length > 0 ? "Aller à la prochaine adresse" : "Fin de la tournée"}</span>
      <ArrowRight className="size-4 shrink-0" />
    </button>
  );

  // Discreet "back" next to "stop the tour" (footer of the visit screens).
  const backLink = (backStop || advancing) && (
    <button
      type="button"
      onClick={goBack}
      disabled={busy !== null}
      title={backStop ? `Revenir à ${personName(backStop)}` : undefined}
      className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-zinc-500 active:bg-zinc-100 disabled:opacity-60"
    >
      <Undo2 className="size-4 shrink-0" />
      <span className="truncate">Revenir au précédent</span>
    </button>
  );

  // End screen (only skipped addresses left): the same discreet link as "back", to the last door done.
  const lastDoorLink = backStop?.result && (
    <button
      type="button"
      onClick={goBack}
      disabled={busy !== null}
      className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-zinc-500 active:bg-zinc-100 disabled:opacity-60"
    >
      <Undo2 className="size-4 shrink-0" />
      <span className="truncate">Revenir à la dernière porte</span>
    </button>
  );

  if (isDraft)
    return (
      <>
        {layers}
        <Sheet
          title={`${tour.stops.length} personne${tour.stops.length > 1 ? "s" : ""} à visiter`}
          subtitle={`${tour.area?.name ?? "Tournée libre"} · ${groups.length} adresse${groups.length > 1 ? "s" : ""}`}
          footer={
            <div className="grid grid-cols-[auto_1fr] gap-2">
              <Button variant="secondary" icon={X} loading={busy === "cancel"} onClick={cancelDraft}>
                Annuler
              </Button>
              <Button icon={Footprints} loading={busy === "start"} onClick={startTour}>
                Démarrer la tournée
              </Button>
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-2">
            <Metric
              icon={RouteIcon}
              label="Distance"
              value={formatDistance(tour.route_distance_m)}
              hint={tour.route_approximate ? "à vol d'oiseau" : undefined}
            />
            <Metric icon={Clock} label="Marche" value={`~${formatDuration(tour.route_duration_s)}`} />
          </div>
          {tour.too_many_addresses && <Alert kind="warning">Limite de {tour.stops.length} portes</Alert>}
          {error && <Alert>{error}</Alert>}
        </Sheet>
      </>
    );

  // Only skipped addresses left: go back to one of them, or finish (they are released).
  if (!current)
    return (
      <>
        {layers}
        <Sheet
          title={
            skippedGroups.length
              ? `${skippedGroups.length} adresse${skippedGroups.length > 1 ? "s" : ""} passée${skippedGroups.length > 1 ? "s" : ""}`
              : "Toutes les portes sont faites"
          }
          footer={
            // Same "finish" as after the last door (then the recap), the way back to the last door above it.
            <div className="space-y-2">
              {lastDoorLink}
              <Button className="w-full" icon={Flag} loading={busy === "finish"} onClick={finish}>
                Terminer la tournée
              </Button>
            </div>
          }
        >
          {error && <Alert>{error}</Alert>}
          {skippedGroups.length > 0 && (
            <div className="-mx-1 divide-y divide-zinc-950/[0.06]">
              {skippedGroups.map((g) => {
                const first = g.stops.find((st) => !st.result)!;
                return (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => openStop(first.id)}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition active:bg-zinc-50"
                  >
                    <span className="flex h-6 shrink-0 items-center rounded-md bg-zinc-200 px-1.5 text-xs font-semibold text-zinc-700 tabular-nums">
                      #{first.position + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{g.stops.map(personName).join(", ")}</span>
                      <span className="block truncate text-xs text-zinc-500">{first.address.address}</span>
                    </span>
                    <ArrowRight className="size-4 shrink-0 text-zinc-400" />
                  </button>
                );
              })}
            </div>
          )}
        </Sheet>
      </>
    );

  const people = group?.stops ?? [current];
  const stepKey = String(current.id);
  const several = people.length > 1;
  const pending = people.filter((st) => !st.result);
  const isSkipped = pending.length > 0 && pending.every((st) => skipped.has(st.id));

  return (
    <>
      {layers}
      <Sheet
        title={
          // 1. who (the name on the doorbell)
          <span
            key={stepKey}
            className="block animate-[step-in_.35s_cubic-bezier(.2,.8,.2,1)] text-[1.6rem] short:text-[1.35rem] leading-tight font-bold tracking-[-0.025em]"
          >
            {personName(current)}
          </span>
        }
        subtitle={
          <span key={stepKey} className="block animate-[step-in_.35s_cubic-bezier(.2,.8,.2,1)]">
            {/* 2. street and number, 3. the rest of the address in small; tapping it opens the directions */}
            <a
              href={navigationUrl(current.address.lat, current.address.lon, user?.navigation_app)}
              target="_blank"
              rel="noreferrer"
              aria-label={`Itinéraire vers ${current.address.address} avec ${navigationAppLabel}`}
              className="-mx-1 mt-0.5 block rounded-lg px-1 active:bg-sky-50"
            >
              <span className="flex items-center gap-1.5 text-lg short:text-base leading-snug font-semibold text-sky-700">
                <span className="min-w-0">{current.address.address}</span>
                <Navigation className="size-4 shrink-0" strokeWidth={2.25} />
              </span>
              <span className="block text-xs text-zinc-400">
                {current.address.zip_code} {current.address.city}
              </span>
            </a>
          </span>
        }
        footer={
          allDone ? (
            // The last door is done: no "back" / "stop" any more, just finish (then the recap, to share).
            <Button className="w-full" icon={Flag} loading={busy === "finish"} onClick={finish}>
              Terminer la tournée
            </Button>
          ) : (
            <StopTourButton
              confirm={confirmStop}
              setConfirm={setConfirmStop}
              busy={busy === "finish"}
              onStop={finish}
              back={nextLink || backLink}
              empty={visitedCount === 0}
            />
          )
        }
      >
        <div className="flex items-center gap-3">
          <span className="flex h-7 items-center rounded-lg bg-zinc-900 px-2 text-xs font-semibold text-white tabular-nums">
            #{people[0].position + 1}
          </span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100">
            <div
              className="h-full rounded-full bg-brand-600 transition-all"
              style={{ width: `${(visitedCount / tour.stops.length) * 100}%` }}
            />
          </div>
          <span className="text-xs font-semibold text-zinc-500 tabular-nums">
            {visitedCount}/{tour.stops.length}
          </span>
          {pending.length > 0 &&
            (isSkipped ? (
              <button
                type="button"
                onClick={() => unskipAddress(pending)}
                title="Remettre cette adresse dans la suite de la tournée"
                className="flex h-7 shrink-0 items-center gap-1 rounded-lg bg-zinc-100 px-2 text-xs font-semibold text-zinc-600 active:bg-zinc-200"
              >
                Passée <Undo2 className="size-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => skipAddress(pending)}
                disabled={busy !== null}
                title="Passer cette adresse pour l'instant : elle reste sur la carte"
                className="flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-zinc-600 active:bg-zinc-100 disabled:opacity-60"
              >
                Passer <SkipForward className="size-3.5" />
              </button>
            ))}
        </div>

        <div key={stepKey} className="space-y-3 animate-[step-in_.35s_cubic-bezier(.2,.8,.2,1)]">
          {several && (
            // Same building: one person at a time; tap someone to switch to them.
            <div>
              <p className="mb-1.5 text-[13px] font-semibold text-zinc-500">À cette adresse ({people.length})</p>
              <div className="-mx-1 divide-y divide-zinc-950/[0.06]">
                {people.map((st) => {
                  const on = st.id === current.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        if (on) return;
                        openStop(st.id);
                      }}
                      aria-current={on}
                      className={`flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition ${on ? "bg-brand-50" : "active:bg-zinc-50"}`}
                    >
                      <span
                        className={`size-4 shrink-0 rounded-full ${on ? "border-[5px] border-brand-600" : "border-2 border-zinc-300"}`}
                      />
                      <span className={`min-w-0 flex-1 truncate text-[15px] ${on ? "font-semibold text-brand-700" : "font-medium"}`}>
                        {personName(st)}
                      </span>
                      {st.result ? <ResultDot value={st.result} /> : <span className="text-xs text-zinc-400">à faire</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {current.last_visit && <LastVisit visit={current.last_visit} />}
          {error && <Alert>{error}</Alert>}
          <ResultButtons
            busy={busy}
            selected={current.result}
            selectedDetail={current.absent_detail}
            onPick={(r, d) => record([current.id], r, d)}
            onClear={() => clear(current.id)}
          />
        </div>
      </Sheet>
    </>
  );
}

function StopTourButton({
  confirm,
  setConfirm,
  busy,
  onStop,
  back,
  empty = false,
}: {
  confirm: boolean;
  setConfirm: (v: boolean) => void;
  busy: boolean;
  onStop: () => void;
  back?: ReactNode;
  /** No door knocked yet: stopping cancels the tour without recording anything. */
  empty?: boolean;
}) {
  if (!confirm)
    return (
      <div className="flex items-center justify-between gap-2">
        {back || <span />}
        <button
          className="flex shrink-0 items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-red-600 active:bg-red-50"
          onClick={() => setConfirm(true)}
        >
          <CircleStop className="size-4" /> Arrêter la tournée
        </button>
      </div>
    );
  return (
    <div className="space-y-2">
      <p className="text-sm text-zinc-700">
        {empty
          ? "Arrêter ? Aucune porte n'a été frappée : la tournée sera annulée, sans rien enregistrer."
          : "Arrêter ? Les adresses non visitées seront libérées pour les autres militant·es."}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => setConfirm(false)}>
          Continuer
        </Button>
        <Button variant="dark" icon={CircleStop} loading={busy} onClick={onStop}>
          Arrêter
        </Button>
      </div>
    </div>
  );
}

function TourSummary({ tour }: { tour: Tour }) {
  const s = tour.summary;
  const { user } = useAuth();
  // The recap as an Instagram story (photo + recap).
  const [sharing, setSharing] = useState(false);
  const PromiseIcon = RESULT_BY_VALUE.commitment_to_vote.icon;
  const doors = RESULTS.reduce((n, r) => n + (s[r.value] ?? 0), 0);
  return (
    <Sheet
      title={
        <span className="flex items-center gap-2">
          Tournée terminée <span aria-hidden>🎉</span>
        </span>
      }
      subtitle="Les militant·es te remercient pour cette tournée de porte-à-porte, camarade !"
      footerDivider={false}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Link
            to="/"
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl font-semibold text-zinc-800 ring-1 ring-zinc-950/10 active:bg-zinc-50"
          >
            <House className="size-[18px]" /> Accueil
          </Link>
          <button
            type="button"
            onClick={() => setSharing(true)}
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-brand-600 font-semibold text-white active:bg-brand-700"
          >
            <Share2 className="size-[18px]" /> Partager
          </button>
        </div>
      }
    >
      {sharing && (
        <TourStory
          recap={recapOfTour(tour)}
          tourIds={[tour.id]}
          hint
          organization={user?.organization ? { name: user.organization.name, logo_url: user.organization.logo_url ?? null } : null}
          onClose={() => setSharing(false)}
        />
      )}
      {/* promesses de vote first (highlighted), bonnes conversations, all the doors knocked; the detail below */}
      <div className="grid grid-cols-3 gap-2">
        <StatTile value={s.commitment_to_vote} label={`promesse${s.commitment_to_vote > 1 ? "s" : ""} de vote`} icon={PromiseIcon} accent />
        <StatTile
          value={s.good_conversation}
          label={`bonne${s.good_conversation > 1 ? "s" : ""} conversation${s.good_conversation > 1 ? "s" : ""}`}
          icon={RESULT_BY_VALUE.good_conversation.icon}
        />
        <StatTile value={doors} label={`adresse${doors > 1 ? "s" : ""} au total`} icon={DoorOpen} />
      </div>

      {(s.address_to_retry > 0 || s.not_interested > 0 || s.do_not_contact > 0 || s.address_failure > 0 || s.not_visited > 0) && (
        // No frame: plain rows, each only when there are some.
        <div className="divide-y divide-zinc-950/[0.07]">
          {s.address_to_retry > 0 && <Row label={s.address_to_retry > 1 ? "Absent·es" : "Absent·e"} value={s.address_to_retry} />}
          {s.not_interested > 0 && <Row label="Personnes peu intéressées" value={s.not_interested} />}
          {s.do_not_contact > 0 && <Row label="Ne plus déranger" value={s.do_not_contact} />}
          {s.address_failure > 0 && <Row label="Adresses introuvables" value={s.address_failure} />}
          {s.not_visited > 0 && <Row label="Adresses non visitées" value={s.not_visited} />}
        </div>
      )}
    </Sheet>
  );
}

function Metric({ icon: Icon, label, value, hint }: { icon: typeof Clock; label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl bg-zinc-50 p-3 ring-1 ring-zinc-950/5">
      <p className="flex items-center gap-1.5 text-xs text-zinc-500">
        <Icon className="size-3.5" /> {label}
      </p>
      <p className="mt-1 text-lg font-semibold tracking-tight tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-zinc-400">{hint}</p>}
    </div>
  );
}

function ResultDot({ value, small = false }: { value: ResultValue; small?: boolean }) {
  const r = RESULT_BY_VALUE[value];
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full text-white ${r.disc} ${small ? "size-4" : "size-6"}`}
      title={r.label}
    >
      <r.icon className={small ? "size-2.5" : "size-3.5"} strokeWidth={2.5} />
    </span>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-3 px-0.5 py-2.5 text-sm text-zinc-600">
      <span>{label}</span>
      <span className="font-semibold text-zinc-900 tabular-nums">{value}</span>
    </div>
  );
}
