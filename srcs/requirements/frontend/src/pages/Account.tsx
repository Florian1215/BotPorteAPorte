import { ArrowLeft, Check, LogOut, Mail, MailCheck, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import type { LoginRequestResponse, User } from "../api/types";
import { Alert, Button, Field, inputClass, SectionTitle, Segmented, Sheet } from "../components/ui";
import { Modal } from "../components/Modal";
import { OrgLogo } from "../components/organization";
import { useAuth } from "../context/AuthContext";
import { RoleBadge } from "./Members";
import { NAVIGATION_APPS, ROUTE_DISPLAYS } from "../lib/constants";

/** The user's own settings: preferences, and email (changed only once the new address is confirmed). */
export default function Account() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ");

  return (
    <Sheet
      title="Mon compte"
      locate={false}
      action={
        <Button variant="ghost" size="sm" icon={LogOut} onClick={() => logout().then(() => navigate("/login"))}>
          Déconnexion
        </Button>
      }
    >
      {/* Name (read only: set at sign-up). */}
      {/* Who I am: the name, since when, then my organization and role; room around it. */}
      <div className="space-y-1 py-4 text-center">
        {fullName && <p className="truncate text-3xl font-semibold tracking-tight">{fullName}</p>}
        <p className="text-sm text-zinc-500">
          Membre depuis le {new Date(user.member_since).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}
        </p>
      </div>
      {/* My organization (logo, name) and, on the right, my role as on the Members page. */}
      <div className="flex items-center gap-3">
        <OrgLogo organization={user.organization ?? null} className="size-9 text-sm" />
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{user.organization?.name ?? "Aucune organisation"}</span>
        <RoleBadge role={user.role} />
      </div>
      {/* The sections, more room between them; each title close to its content. */}
      <div className="space-y-6 pt-4">
        <section className="space-y-2">
          <SectionTitle>Navigation</SectionTitle>
          <PreferenceChoice field="navigation_app" options={NAVIGATION_APPS} />
        </section>
        <section className="space-y-2">
          <SectionTitle>Tracé des tournées</SectionTitle>
          <PreferenceChoice field="route_display" options={ROUTE_DISPLAYS} />
        </section>
        <section className="space-y-2 pt-2">
          <SectionTitle>Adresse email</SectionTitle>
          <EmailChange current={user.email} />
        </section>
      </div>

      <div className="pt-4">
        <DeleteAccount />
      </div>
    </Sheet>
  );
}

type Preference = "navigation_app" | "route_display";

/**
 * A preference saved as soon as it is picked: the app opened when tapping an address during a tour,
 * or how the tour's path is drawn (along the streets / straight lines).
 */
function PreferenceChoice<F extends Preference>({ field, options }: { field: F; options: { value: User[F]; label: string }[] }) {
  const { user, updateProfile } = useAuth();
  const [value, setValue] = useState<User[F]>(user?.[field] ?? options[0].value);
  const [error, setError] = useState<string | null>(null);

  const pick = async (next: User[F]) => {
    const previous = value;
    setValue(next);
    setError(null);
    try {
      await updateProfile({ [field]: next });
    } catch (err) {
      setValue(previous);
      setError(errorMessage(err));
    }
  };

  return (
    <div className="space-y-2">
      {error && <Alert>{error}</Alert>}
      <Segmented options={options} value={value} onChange={pick} />
    </div>
  );
}

function EmailChange({ current }: { current: string }) {
  const { setUser } = useAuth();
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<{ email: string; minutes: number } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sentTo) codeInput.current?.focus();
  }, [sentTo]);

  const reset = () => {
    setEditing(false);
    setSentTo(null);
    setEmail("");
    setCode("");
    setError(null);
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy("send");
    setError(null);
    try {
      const r = await api<LoginRequestResponse>("/auth/me/email/", { method: "POST", body: { email } });
      setSentTo({ email: r.email, minutes: r.expires_in_minutes });
      setCode("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const verify = async (value: string) => {
    setBusy("verify");
    setError(null);
    try {
      const me = await api<User>("/auth/me/email/code/", { method: "POST", body: { code: value } });
      setUser(me);
      setDone(me.email);
      reset();
    } catch (err) {
      setError(errorMessage(err));
      setCode("");
      codeInput.current?.focus();
    } finally {
      setBusy(null);
    }
  };

  const onCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (digits.length === 6 && busy === null) verify(digits);
  };

  if (sentTo)
    return (
      <div className="space-y-3">
        <div className="flex gap-2.5 text-sm text-zinc-700">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-sky-600" />
          <p>
            Code envoyé à <strong className="font-semibold text-zinc-900">{sentTo.email}</strong>. Entre-le ici, ou clique sur le lien de
            l'email. Valable {sentTo.minutes} minutes.
          </p>
        </div>
        {error && <Alert>{error}</Alert>}
        <input
          ref={codeInput}
          className={`${inputClass} h-14 text-center font-mono text-2xl font-semibold tracking-[0.45em] placeholder:text-zinc-300`}
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="000000"
          aria-label="Code de confirmation"
        />
        <Button className="w-full" icon={Check} loading={busy === "verify"} disabled={code.length !== 6} onClick={() => verify(code)}>
          Confirmer la nouvelle adresse
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => (setSentTo(null), setError(null))}>
            Autre adresse
          </Button>
          <Button variant="ghost" size="sm" icon={RotateCcw} loading={busy === "send"} onClick={() => send()}>
            Renvoyer le code
          </Button>
        </div>
        <Button variant="ghost" size="sm" className="w-full" onClick={reset}>
          Annuler le changement
        </Button>
      </div>
    );

  if (editing)
    return (
      <div>
        <form onSubmit={send} className="space-y-3">
          {error && <Alert>{error}</Alert>}
          <Field label="Nouvelle adresse email" hint="Elle ne sera utilisée qu'après confirmation avec le code reçu dessus.">
            <input
              className={inputClass}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={reset}>
              Annuler
            </Button>
            <Button type="submit" size="sm" icon={Mail} loading={busy === "send"}>
              Envoyer un code
            </Button>
          </div>
        </form>
      </div>
    );

  return (
    <div className="space-y-3">
      {done && <Alert kind="success">Adresse confirmée : tu te connecteras désormais avec {done}.</Alert>}
      {/* Just the address and « Modifier », no box. */}
      <div className="flex items-center gap-3">
        <Mail className="size-5 shrink-0 text-zinc-400" />
        <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{current}</span>
        <Button variant="secondary" size="sm" icon={Pencil} onClick={() => (setEditing(true), setDone(null))}>
          Modifier
        </Button>
      </div>
    </div>
  );
}

/** Erases the personal data; tours and doors knocked stay in the organization's statistics. */
function DeleteAccount() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/auth/me/", { method: "DELETE" });
      await logout();
      navigate("/login", { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirm(true)}
        className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold text-red-600 active:bg-red-50"
      >
        <Trash2 className="size-4" /> Supprimer mon compte
      </button>
      {/* The confirmation in a pop-up, not in the panel. */}
      {confirm && (
        <Modal title="Supprimer mon compte ?" divider={false} centered narrow onClose={() => !busy && setConfirm(false)}>
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-zinc-600">
              Les portes que tu as frappées restent dans les statistiques, sans ton nom. Attention, cette action est définitive.
            </p>
            {error && <Alert>{error}</Alert>}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => setConfirm(false)} disabled={busy}>
                Annuler
              </Button>
              <Button variant="destructive" icon={Trash2} loading={busy} onClick={remove}>
                Supprimer
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
