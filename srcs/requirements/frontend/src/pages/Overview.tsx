import { useState } from "react";
import { createPortal } from "react-dom";

import { useApi } from "../api/query";
import type { ResultValue } from "../api/types";
import { MiniMap } from "../components/map";
import { Alert, Loading } from "../components/ui";
import { errorMessage } from "../api/client";
import { RESULT_BY_VALUE, RESULTS } from "../lib/constants";
import { AdminSection } from "./Admin";

type Overview = {
  circonscription: number | null;
  election: string | null;
  n_organizations: number;
  addresses: number;
  to_visit: number;
  doors_knocked: number;
  doors_by_result: Record<ResultValue, number>;
  doors_last_week: number;
  militants: number;
  /** Doors knocked, latest first: [lat, lon, result]. */
  points: [number, number, ResultValue][];
  truncated: boolean;
};

const fr = (n: number) => n.toLocaleString("fr");

function percent(value: number, total: number): string {
  if (value === 0 || total === 0) return "0 %";
  const p = (value / total) * 100;
  return p < 1 ? "<1 %" : `${Math.round(p)} %`;
}

/**
 * Administration → Général, at the top: how far the canvassing of the constituency (of the URL) has gone for the
 * current election. Key figures, the doors knocked by result, and those doors on a map.
 */
export default function Overview() {
  const { data, error } = useApi<Overview>("/site/overview/");

  const visited = data ? data.addresses - data.to_visit : 0;
  const share = data && data.addresses > 0 ? visited / data.addresses : 0;

  return (
    <AdminSection title="Avancement">
      {error && <Alert>{errorMessage(error)}</Alert>}
      {!data && !error && <Loading />}
      {data && (
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          {/* Three things only: how many doors, how far along the addresses, how they answered. */}
          <div className="min-w-0 space-y-6">
            <div>
              <p className="text-4xl font-semibold tracking-[-0.03em] tabular-nums">{fr(data.doors_knocked)}</p>
              <p className="text-sm text-zinc-500">
                porte{data.doors_knocked > 1 ? "s" : ""} frappée{data.doors_knocked > 1 ? "s" : ""}
                {data.election ? ` pour ${data.election}` : ""}
                {data.doors_last_week > 0 && <> · dont {fr(data.doors_last_week)} cette semaine</>}
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium">Adresses visitées</span>
                <span className="font-semibold tabular-nums">{percent(visited, data.addresses)}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200">
                <div className="h-full rounded-full bg-brand-600" style={{ width: `${Math.max(share * 100, share > 0 ? 1 : 0)}%` }} />
              </div>
              <p className="text-xs text-zinc-500 tabular-nums">
                {fr(visited)} sur {fr(data.addresses)} · {fr(data.militants)} militant·e{data.militants > 1 ? "s" : ""} actif·ve
                {data.militants > 1 ? "s" : ""}
              </p>
            </div>

            {data.doors_knocked > 0 && (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">Retours</p>
                <ResultBar byResult={data.doors_by_result} total={data.doors_knocked} />
              </div>
            )}
          </div>

          {/* The doors knocked for the current election, colored by result. */}
          <div className="min-w-0">
            <MiniMap
              area={null}
              points={data.points.map(([lat, lon, result]) => [lat, lon, RESULT_BY_VALUE[result]?.color ?? "#71717a"])}
              className="h-64 md:h-full md:min-h-72"
            />
            {data.truncated && <p className="mt-1.5 text-xs text-zinc-500">Les {fr(data.points.length)} dernières portes sur la carte.</p>}
          </div>
        </div>
      )}
    </AdminSection>
  );
}

/**
 * The answers as one colored bar, no legend: hovering (or tapping) a part shows its answer and share in a small
 * bubble above it. The bubble is in a portal (fixed position), over everything, the map included, never cut.
 */
function ResultBar({ byResult, total }: { byResult: Record<ResultValue, number>; total: number }) {
  const [bubble, setBubble] = useState<{ text: string; share: string; x: number; y: number } | null>(null);

  const show = (el: HTMLElement, text: string, share: string) => {
    const rect = el.getBoundingClientRect();
    setBubble({ text, share, x: rect.left + rect.width / 2, y: rect.top });
  };

  return (
    <>
      <div className="flex h-2.5 w-full rounded-full bg-zinc-200" onMouseLeave={() => setBubble(null)}>
        {RESULTS.filter((r) => byResult[r.value] > 0).map((r) => {
          const share = percent(byResult[r.value], total);
          return (
            <span
              key={r.value}
              tabIndex={0}
              aria-label={`${r.label} ${share}`}
              className="h-full min-w-[3px] border-r border-white/70 outline-none first:rounded-l-full last:rounded-r-full last:border-r-0 hover:brightness-110 focus:brightness-110"
              style={{ width: `${(byResult[r.value] / total) * 100}%`, background: r.color }}
              onMouseEnter={(e) => show(e.currentTarget, r.label, share)}
              onFocus={(e) => show(e.currentTarget, r.label, share)}
              onBlur={() => setBubble(null)}
            />
          );
        })}
      </div>
      {bubble &&
        createPortal(
          <span
            role="tooltip"
            // Centered above the part, kept inside the window.
            style={{ top: bubble.y - 8, left: Math.min(Math.max(bubble.x, 90), window.innerWidth - 90) }}
            className="pointer-events-none fixed z-[1500] -translate-x-1/2 -translate-y-full rounded-lg bg-zinc-900 px-2.5 py-1.5 text-xs whitespace-nowrap text-white shadow-lg"
          >
            {bubble.text} <span className="font-semibold tabular-nums">{bubble.share}</span>
          </span>,
          document.body,
        )}
    </>
  );
}
