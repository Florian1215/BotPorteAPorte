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
export default function ZoneCities({ voterList }: { voterList: number }) {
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
        <Card className="divide-y divide-zinc-950/5">
          {data.cities.map((city) => {
            const job = city.import;
            const importing = job?.status === "running" || job?.status === "pending";
            return (
              <div key={city.id} className="flex items-center gap-3 px-3.5 py-3">
                <LandPlot className="size-[18px] shrink-0 text-zinc-400" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{city.city}</p>
                  <p className={`truncate text-sm ${job?.status === "failed" ? "text-red-600" : "text-zinc-500"}`}>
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
                  className="flex size-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
                  disabled={busy !== null || importing}
                  onClick={() => importPack(city.pack)}
                >
                  {busy === `import-${city.pack}` ? <Spinner className="size-4" /> : <RefreshCw className="size-4" />}
                </button>
                <button
                  type="button"
                  aria-label={`Supprimer les zones de ${city.city}`}
                  title="Supprimer"
                  className="flex size-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-red-600 disabled:opacity-40"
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
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
            <select
              className={`${inputClass} appearance-none pr-10 ${pack ? "" : "text-zinc-400"}`}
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
          <Button className="shrink-0" disabled={!pack} loading={busy === `import-${pack}`} onClick={() => importPack(pack)}>
            Importer
          </Button>
          <Button variant="ghost" icon={X} aria-label="Annuler" className="shrink-0 px-3" onClick={() => setAdding(false)} />
        </div>
      ) : (
        <Button variant="secondary" className="w-full" icon={Plus} onClick={() => setAdding(true)}>
          Importer les zones d'une ville
        </Button>
      )}
    </>
  );
}
