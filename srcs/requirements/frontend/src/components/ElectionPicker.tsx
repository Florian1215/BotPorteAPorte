import { Check, ChevronUp, Plus, Trash2, Vote, X } from "lucide-react";
import { useState, type FormEvent } from "react";

import { api, errorMessage } from "../api/client";
import { useApi } from "../api/query";
import type { Election, SiteElections } from "../api/types";
import { Button, Spinner, inputClass } from "./ui";

const fr = (n: number) => n.toLocaleString("fr");

/** "Élection consulaire 2026" → "Consulaire 2026". */
export function shortName(name: string) {
  const rest = name.trim().replace(/^[ée]lection\s+/i, "");
  return rest ? rest[0].toUpperCase() + rest.slice(1) : name;
}

/**
 * Current election of the whole site (site admins), at the bottom of the side menu above "Déconnexion":
 * tap it to pick another one (asks for confirmation: addresses are visited again) or to add one.
 */
export default function ElectionPicker() {
  const { data, error: loadError } = useApi<SiteElections>("/site/elections/");
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [confirming, setConfirming] = useState<Election | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Writes go through api(): the elections list (and every cached GET) is refreshed afterwards.
  const run = async (key: string, action: () => Promise<string | void>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    run("add", async () => {
      await api("/site/elections/", { method: "POST", body: { name } });
      setName("");
      setAdding(false);
    });
  };
  const activate = (election: Election) =>
    run(`activate-${election.id}`, async () => {
      const result = await api<{ reset: number }>(`/site/elections/${election.id}/activate/`, { method: "POST" });
      setConfirming(null);
      setOpen(false);
      return `${shortName(election.name)} : ${fr(result.reset)} adresse${result.reset > 1 ? "s" : ""} à revisiter.`;
    });
  const remove = (election: Election) => run(`remove-${election.id}`, () => api(`/site/elections/${election.id}/`, { method: "DELETE" }));

  const current = data?.elections.find((e) => e.is_current);
  const message = error ?? (loadError ? errorMessage(loadError) : null);

  return (
    <div className="space-y-1">
      {open && data && (
        <div className="max-h-[45vh] space-y-1 overflow-y-auto rounded-2xl bg-zinc-50 p-1.5 ring-1 ring-zinc-950/5">
          {data.elections.map((election) =>
            confirming?.id === election.id ? (
              <div key={election.id} className="space-y-2.5 rounded-xl bg-amber-50 p-3 text-sm text-amber-950 ring-1 ring-amber-200/70">
                <p>
                  Passer à <span className="font-semibold">{shortName(election.name)}</span> ? {fr(data.to_reset)} adresse
                  {data.to_reset > 1 ? "s" : ""} à revisiter.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setConfirming(null)} disabled={busy !== null}>
                    Annuler
                  </Button>
                  <Button size="sm" loading={busy === `activate-${election.id}`} onClick={() => activate(election)}>
                    Confirmer
                  </Button>
                </div>
              </div>
            ) : (
              <div key={election.id} className={`flex items-center rounded-xl ${election.is_current ? "bg-white ring-1 ring-brand-200" : ""}`}>
                <button
                  type="button"
                  className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm disabled:opacity-50 ${
                    election.is_current ? "cursor-default" : "hover:bg-white active:bg-white"
                  }`}
                  disabled={busy !== null && !election.is_current}
                  onClick={() => !election.is_current && (setConfirming(election), setAdding(false))}
                >
                  <span
                    className={`flex size-4 shrink-0 items-center justify-center rounded-full ${
                      election.is_current ? "bg-brand-600 text-white" : "ring-2 ring-zinc-300"
                    }`}
                  >
                    {election.is_current && <Check className="size-3" strokeWidth={3} />}
                  </span>
                  <span className={`truncate ${election.is_current ? "font-semibold text-brand-900" : "font-medium text-zinc-700"}`}>
                    {shortName(election.name)}
                  </span>
                </button>
                {!election.is_current && election.n_visits === 0 && (
                  <button
                    type="button"
                    aria-label={`Supprimer ${election.name}`}
                    className="mr-1 flex size-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-white hover:text-red-600"
                    disabled={busy !== null}
                    onClick={() => remove(election)}
                  >
                    {busy === `remove-${election.id}` ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
                  </button>
                )}
              </div>
            ),
          )}

          {adding ? (
            <form onSubmit={add} className="flex gap-1.5 pt-1">
              <input
                autoFocus
                className={`${inputClass} min-w-0`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex. Présidentielle 2027"
                maxLength={128}
              />
              <Button type="submit" size="sm" disabled={!name.trim()} loading={busy === "add"} className="shrink-0">
                Ajouter
              </Button>
              <Button type="button" size="sm" variant="ghost" icon={X} aria-label="Annuler" className="shrink-0 px-2" onClick={() => setAdding(false)} />
            </form>
          ) : (
            <button
              type="button"
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-brand-700 hover:bg-white active:bg-white"
              onClick={() => {
                setAdding(true);
                setConfirming(null);
                setName("");
              }}
            >
              <Plus className="size-4 shrink-0" strokeWidth={2.25} />
              Nouvelle élection
            </button>
          )}
        </div>
      )}

      {message && <p className="px-3 text-xs text-red-600">{message}</p>}
      {notice && <p className="px-3 text-xs text-emerald-700">{notice}</p>}

      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setConfirming(null);
          setAdding(false);
          setNotice(null);
        }}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-zinc-100 active:bg-zinc-100"
      >
        <Vote className="size-5 shrink-0 text-zinc-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-xs text-zinc-500">Élection en cours</span>
          <span className="block truncate text-[15px] font-semibold tracking-tight">
            {data ? (current ? shortName(current.name) : "Aucune") : "…"}
          </span>
        </span>
        <ChevronUp className={`size-4 shrink-0 text-zinc-400 transition ${open ? "" : "rotate-180"}`} />
      </button>
    </div>
  );
}
