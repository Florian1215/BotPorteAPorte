import { ChevronDown, LandPlot, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api, errorMessage } from "../api/client";
import type { CityPack, ZoneCity } from "../api/types";
import { Alert, Button, Card, inputClass, Spinner } from "./ui";

const fr = (n: number) => n.toLocaleString("fr");

/**
 * Site admins, on a LEC's page: zones (polling districts) of cities where no organization exists, imported from a
 * city pack. The members with a temporary access there get them for prepared tours.
 */
export default function ZoneCities({ voterList, plain = false }: { voterList: number; /** No box around the cities. */ plain?: boolean }) {
  const [data, setData] = useState<{ cities: ZoneCity[]; packs: CityPack[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pack, setPack] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ cities: ZoneCity[]; packs: CityPack[] }>(`/site/voter-lists/${voterList}/zones/`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [voterList]);
  useEffect(load, [load]);

  // Imports run in the background: follow them.
  const running = data?.cities.some((c) => c.import?.status === "running" || c.import?.status === "pending");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [running, load]);

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const importPack = (key: string) =>
    run(`import-${key}`, async () => {
      await api(`/site/voter-lists/${voterList}/zones/`, { method: "POST", body: { pack: key } });
      setAdding(false);
      setPack("");
    });

  if (!data) return error ? <Alert>{error}</Alert> : null;

  return (
    <>
      {error && <Alert>{error}</Alert>}

      {data.cities.length > 0 && (
        <Card className={`divide-y divide-zinc-950/5 ${plain ? "rounded-none! bg-transparent! ring-0!" : ""}`}>
          {data.cities.map((city) => {
            const job = city.import;
            const importing = job?.status === "running" || job?.status === "pending";
            return (
              <div key={city.id} className={`flex items-center ${plain ? "gap-2 py-1.5 text-sm" : "gap-3 px-3.5 py-3"}`}>
                <LandPlot className={`${plain ? "size-4" : "size-[18px]"} shrink-0 text-zinc-400`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{city.city}</p>
                  <p className={`truncate ${plain ? "text-xs" : "text-sm"} ${job?.status === "failed" ? "text-red-600" : "text-zinc-500"}`}>
                    {importing ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Spinner className="size-3.5" /> Import en cours…
                      </span>
                    ) : job?.status === "failed" ? (
                      job.message || "L'import a échoué."
                    ) : (
                      `${fr(city.n_districts)} ${city.level || "zones"}${city.election ? ` · ${city.election}` : ""}`
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Réimporter ${city.city}`}
                  title="Réimporter"
                  className={`flex ${plain ? "size-7 rounded-lg" : "size-9 rounded-xl"} shrink-0 items-center justify-center text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40`}
                  disabled={busy !== null || importing}
                  onClick={() => importPack(city.pack)}
                >
                  {busy === `import-${city.pack}` ? <Spinner className="size-4" /> : <RefreshCw className="size-4" />}
                </button>
                <button
                  type="button"
                  aria-label={`Supprimer les zones de ${city.city}`}
                  title="Supprimer"
                  className={`flex ${plain ? "size-7 rounded-lg" : "size-9 rounded-xl"} shrink-0 items-center justify-center text-zinc-400 hover:bg-zinc-100 hover:text-red-600 disabled:opacity-40`}
                  disabled={busy !== null || importing}
                  onClick={() => run(`remove-${city.id}`, () => api(`/site/zone-cities/${city.id}/`, { method: "DELETE" }))}
                >
                  {busy === `remove-${city.id}` ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
                </button>
              </div>
            );
          })}
        </Card>
      )}

      {adding ? (
        // In the pop-up: small and low (h-8), the same 8 px between the select, « Importer » and the cross.
        <div className={`flex ${plain ? "items-center gap-2" : "gap-2"}`}>
          <div className="relative min-w-0 flex-1">
            <ChevronDown
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-zinc-400 ${plain ? "right-2.5 size-4" : "right-3.5 size-[18px]"}`}
            />
            <select
              className={
                plain
                  ? `block h-8 w-full appearance-none rounded-lg border-0 bg-zinc-100 pr-8 pl-2.5 text-sm focus:bg-white focus:ring-2 focus:ring-brand-600 focus:outline-none ${pack ? "" : "text-zinc-400"}`
                  : `${inputClass} appearance-none pr-10 ${pack ? "" : "text-zinc-400"}`
              }
              value={pack}
              onChange={(e) => setPack(e.target.value)}
              aria-label="Ville"
              autoFocus
            >
              <option value="" disabled>
                Choisis la ville…
              </option>
              {data.packs.map((p) => (
                <option key={p.key} value={p.key} className="text-zinc-900">
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          {plain ? (
            <>
              <button
                type="button"
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
                disabled={!pack || busy !== null}
                onClick={() => importPack(pack)}
              >
                {busy === `import-${pack}` && <Spinner className="size-3.5" />}
                Importer
              </button>
              <button
                type="button"
                aria-label="Annuler"
                className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800"
                onClick={() => setAdding(false)}
              >
                <X className="size-4" />
              </button>
            </>
          ) : (
            <>
              <Button className="shrink-0" disabled={!pack} loading={busy === `import-${pack}`} onClick={() => importPack(pack)}>
                Importer
              </Button>
              <Button variant="ghost" icon={X} aria-label="Annuler" className="shrink-0 px-3" onClick={() => setAdding(false)} />
            </>
          )}
        </div>
      ) : (
        plain ? (
          // Small, not the whole width: the pop-up is busy enough.
          <Button variant="ghost" size="sm" icon={Plus} className="-ml-2 h-8 min-h-8 px-2 text-[13px] text-zinc-600" onClick={() => setAdding(true)}>
            Ajouter une ville
          </Button>
        ) : (
          <Button variant="secondary" className="w-full" icon={Plus} onClick={() => setAdding(true)}>
            Importer les zones d'une ville
          </Button>
        )
      )}
    </>
  );
}
