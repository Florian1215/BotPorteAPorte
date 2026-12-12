import { Mail, Trash2, UserPlus, Users } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import type { TemporaryAccess } from "../api/types";
import { Alert, Button, EmptyState, inputClass, Loading, SectionTitle, Sheet, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { period } from "../lib/format";
import { ZonesOnMap } from "./SiteUsers";
import { initialsOfName } from "../lib/initials";

/** The member who received a temporary access from a site admin shares it: same zone, same days. */
export default function AccessShare() {
  const { id } = useParams();
  const { refresh } = useAuth();
  const [access, setAccess] = useState<TemporaryAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api<TemporaryAccess>(`/auth/me/accesses/${id}/shares/`)
      .then(setAccess)
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  const run = async (key: string, action: () => Promise<TemporaryAccess>, message?: string) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      setAccess(await action());
      if (message) setNotice(message);
      refresh(); // the count on the home page
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    const ok = await run(
      "add",
      () => api<TemporaryAccess>(`/auth/me/accesses/${id}/shares/`, { method: "POST", body: { email: address } }),
      `${address} a maintenant accès à la zone. Un email lui a été envoyé.`,
    );
    if (ok) setEmail("");
  };

  return (
    <Sheet
      title="Partager mon accès"
      subtitle={access ? `${access.place} · ${access.radius_km} km, ${period(access)}` : undefined}
      locate={false}
    >
      {access && <ZonesOnMap zones={[access]} />}
      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {!access && !error && <Loading />}

      {access && (
        <>
          <form onSubmit={add} className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Mail className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
              <input
                className={`${inputClass} pl-10`}
                type="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="adresse@email.org"
                aria-label="Adresse email"
                required
              />
            </div>
            <Button type="submit" icon={UserPlus} loading={busy === "add"} className="shrink-0">
              Ajouter
            </Button>
          </form>

          <SectionTitle>Personnes ajoutées</SectionTitle>
          {access.shares.length === 0 ? (
            <EmptyState icon={Users} title="Personne pour l'instant" />
          ) : (
            <div className="-mx-1 divide-y divide-zinc-950/[0.06]">
              {access.shares.map((share) => (
                <div key={share.id} className="flex items-center gap-3 px-1 py-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold text-zinc-600">
                    {initialsOfName(share.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold tracking-tight">{share.name}</p>
                    {share.name !== share.email && <p className="truncate text-sm text-zinc-500">{share.email}</p>}
                  </div>
                  <button
                    type="button"
                    aria-label={`Retirer l'accès de ${share.name}`}
                    className="flex size-9 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-red-600"
                    disabled={busy !== null}
                    onClick={() =>
                      run(`remove-${share.id}`, () =>
                        api<TemporaryAccess>(`/auth/me/accesses/${id}/shares/${share.id}/`, { method: "DELETE" }),
                      )
                    }
                  >
                    {busy === `remove-${share.id}` ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
