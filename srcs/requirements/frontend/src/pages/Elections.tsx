import { Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { api, errorMessage } from "../api/client";
import { useApi } from "../api/query";
import type { Election, SiteElections } from "../api/types";
import { Dropdown, DropdownItem } from "../components/Dropdown";
import { Alert, Button, Loading, Spinner, inputClass } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { AdminSection } from "./Admin";

const fr = (n: number) => n.toLocaleString("fr");
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** "Élection consulaire 2026" → "Consulaire 2026". */
export function shortName(name: string) {
  const rest = name.trim().replace(/^[ée]lection\s+/i, "");
  return rest ? rest[0].toUpperCase() + rest.slice(1) : name;
}

const visits = (n: number) => `${fr(n)} visite${n > 1 ? "s" : ""}`;

/**
 * Site admins (Général tab): the current election of the whole site, in a dropdown. Picking another one asks
 * for confirmation (addresses are visited again); elections without visits can be deleted; "Créer" adds one.
 */
export default function Elections() {
  const { data, error: loadError } = useApi<SiteElections>("/site/elections/");
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [confirming, setConfirming] = useState<Election | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toggle = (value: boolean) => {
    setOpen(value);
    if (!value) setCreating(false);
  };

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

  const create = (e: FormEvent) => {
    e.preventDefault();
    run("add", async () => {
      await api("/site/elections/", { method: "POST", body: { name } });
      setName("");
      setCreating(false);
    });
  };
  const activate = (election: Election) =>
    run(`activate-${election.id}`, async () => {
      const result = await api<{ reset: number }>(`/site/elections/${election.id}/activate/`, { method: "POST" });
      setConfirming(null);
      return `${shortName(election.name)} : ${fr(result.reset)} adresse${result.reset > 1 ? "s" : ""} à revisiter.`;
    });
  const remove = (election: Election) => run(`remove-${election.id}`, () => api(`/site/elections/${election.id}/`, { method: "DELETE" }));

  // One election for the whole site: circo admins see it, only site admins change it.
  const { user } = useAuth();
  const canChange = Boolean(user?.is_site_admin);
  const current = data?.elections.find((e) => e.is_current);
  const others = data?.elections.filter((e) => !e.is_current) ?? [];
  const message = error ?? (loadError ? errorMessage(loadError) : null);

  return (
    <AdminSection title="Élection en cours">
      {message && <Alert>{message}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {!data && !loadError && <Loading />}

      {data && !canChange && (
        <div className="max-w-xl rounded-2xl bg-white p-3.5 ring-1 ring-zinc-950/[0.08]">
          {current ? (
            <>
              <span className="block truncate font-semibold text-zinc-900">{shortName(current.name)}</span>
              <span className="block truncate text-xs text-zinc-500">
                {visits(current.n_visits)}
                {current.started_at && ` · depuis le ${dateFormat.format(new Date(current.started_at))}`}
              </span>
            </>
          ) : (
            <span className="text-zinc-500">Aucune élection en cours</span>
          )}
        </div>
      )}
      {data && canChange && (
        <Dropdown
          open={open}
          onOpenChange={toggle}
          selected={
            current ? (
              <>
                <span className="block truncate font-semibold text-zinc-900">{shortName(current.name)}</span>
                <span className="block truncate text-xs text-zinc-500">
                  {visits(current.n_visits)}
                  {current.started_at && ` · depuis le ${dateFormat.format(new Date(current.started_at))}`}
                </span>
              </>
            ) : (
              <span className="text-zinc-500">Aucune élection en cours</span>
            )
          }
          createLabel="Créer une élection"
          creating={creating}
          onCreate={() => (setCreating(true), setName(""))}
          createForm={
            <form onSubmit={create} className="flex gap-2 p-1">
              <input
                autoFocus
                className={`${inputClass} min-w-0`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex. Présidentielle 2027"
                maxLength={128}
              />
              <Button type="submit" disabled={!name.trim()} loading={busy === "add"} className="shrink-0">
                Créer
              </Button>
            </form>
          }
        >
          {others.length > 0 &&
            others.map((election) => (
              <DropdownItem
                key={election.id}
                disabled={busy !== null}
                onClick={() => (setConfirming(election), toggle(false))}
                actions={
                  election.n_visits === 0 && (
                    <button
                      type="button"
                      aria-label={`Supprimer ${election.name}`}
                      className="mr-2 flex size-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-red-600"
                      disabled={busy !== null}
                      onClick={() => remove(election)}
                    >
                      {busy === `remove-${election.id}` ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
                    </button>
                  )
                }
              >
                <span className="block truncate font-medium text-zinc-800">{shortName(election.name)}</span>
                <span className="block truncate text-xs text-zinc-500">{visits(election.n_visits)}</span>
              </DropdownItem>
            ))}
        </Dropdown>
      )}

      {data && confirming && (
        <div className="max-w-xl space-y-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950 ring-1 ring-amber-200/70">
          <p>
            Passer à <span className="font-semibold">{shortName(confirming.name)}</span> ? {fr(data.to_reset)} adresse
            {data.to_reset > 1 ? "s" : ""} à revisiter.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="sm" onClick={() => setConfirming(null)} disabled={busy !== null}>
              Annuler
            </Button>
            <Button size="sm" loading={busy === `activate-${confirming.id}`} onClick={() => activate(confirming)}>
              Confirmer
            </Button>
          </div>
        </div>
      )}
    </AdminSection>
  );
}
