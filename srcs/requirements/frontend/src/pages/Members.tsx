import {
  CalendarClock,
  Check,
  ChevronDown,
  Crown,
  Infinity as Permanent,
  Landmark,
  Mail,
  MapPinned,
  PauseCircle,
  PlayCircle,
  Search,
  Settings2,
  Shield,
  ShieldCheck,
  User,
  UserPlus,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import { useApi } from "../api/query";
import type { Member, OrganizationAdmin, Role } from "../api/types";
import { OrgLogo } from "../components/organization";
import { Alert, Button, DateInput, EmptyState, inputClass, Loading, SectionTitle, Sheet, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { notifyPendingChanged } from "../hooks/usePendingCount";
import { ROLE_LABEL, ROLES } from "../lib/constants";
import { accessEnd, todayIso } from "../lib/format";

const RANK: Record<Role, number> = { militant: 0, experienced: 1, manager: 2, circo_admin: 3, admin: 4 };

/**
 * One list: sign-ups waiting for approval on top, then the members.
 * Militant·es aguerri·es only see (and handle) the sign-ups; responsables and admins manage roles too.
 */
export default function Members() {
  const { user } = useAuth();
  const params = useParams();
  const code = params.code ?? user?.organization?.code ?? "";
  const canManage = Boolean(user?.is_administrator || user?.can_manage_organization);
  // Militant·es aguerri·es see every member and their role (read only); they validate and add militant·es.
  const canList = Boolean(canManage || user?.can_validate);
  const myRole = effectiveRole(user);
  const [pending, setPending] = useState<Member[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [organization, setOrganization] = useState<OrganizationAdmin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<Member[]>("/manage/members/", { query: { organization: code, status: "pending" } })
      .then(setPending)
      .catch((e) => setError(errorMessage(e)));
    if (canList)
      api<Member[]>("/manage/members/", { query: { organization: code, status: "active" } })
        .then(setMembers)
        .catch((e) => setError(errorMessage(e)));
    else setMembers([]);
  }, [code, canList]);

  useEffect(load, [load]);
  useEffect(() => {
    if (canManage && code)
      api<OrganizationAdmin>(`/manage/organizations/${code}/`)
        .then(setOrganization)
        .catch(() => null);
  }, [canManage, code]);

  const matches = (m: Member) => `${m.first_name} ${m.last_name} ${m.email}`.toLowerCase().includes(search.trim().toLowerCase());
  const visiblePending = useMemo(() => pending?.filter(matches), [pending, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibleMembers = useMemo(() => members?.filter(matches), [members, search]); // eslint-disable-line react-hooks/exhaustive-deps

  const approved = (m: Member) => {
    setPending((list) => (list ?? []).filter((p) => p.id !== m.id));
    if (canList) setMembers((list) => [...(list ?? []), m].sort((a, b) => displayName(a).localeCompare(displayName(b))));
    notifyPendingChanged();
  };
  const refused = (id: number) => {
    setPending((list) => (list ?? []).filter((p) => p.id !== id));
    notifyPendingChanged();
  };
  // Suspended members stay in the list (marked as such), to be reactivated from there.
  const updated = (m: Member) => setMembers((list) => (list ?? []).map((x) => (x.id === m.id ? m : x)));

  const loading = (!pending || !members) && !error;
  const total = (pending?.length ?? 0) + (members?.length ?? 0);

  return (
    <Sheet
      title={canList ? `Membres${members ? ` (${members.length})` : ""}` : "Inscriptions à valider"}
      subtitle={
        <span className="flex items-center gap-1.5">
          {organization?.name ?? user?.organization?.name}
          {user?.is_administrator && params.code && (
            <Link to={`/organizations/${code}`} className="inline-flex items-center gap-1 font-semibold text-brand-600">
              <Settings2 className="size-3.5" /> réglages
            </Link>
          )}
        </span>
      }
      action={
        !adding && (
          <Button size="sm" icon={UserPlus} onClick={() => (setAdding(true), setAdded(null))}>
            Ajouter
          </Button>
        )
      }
      locate={false}
    >
      {adding && (
        <AddMember
          organization={code}
          myRole={canManage ? myRole : null}
          onCancel={() => setAdding(false)}
          onAdded={(m) => {
            setAdding(false);
            setAdded(`${m.email} peut maintenant se connecter.`);
            setPending((list) => (list ?? []).filter((p) => p.id !== m.id));
            if (canList) setMembers((list) => [...(list ?? []).filter((x) => x.id !== m.id), m]);
            notifyPendingChanged();
          }}
        />
      )}
      {added && <Alert kind="success">{added}</Alert>}
      {error && <Alert>{error}</Alert>}
      {loading && <Loading />}

      {total > 8 && (
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
          <input className={`${inputClass} pl-10`} placeholder="Rechercher…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}

      {visiblePending && visiblePending.length > 0 && (
        <>
          <SectionTitle>
            À valider{" "}
            <span className="ml-1 rounded-full bg-brand-600 px-1.5 py-0.5 text-xs text-white tabular-nums">{visiblePending.length}</span>
          </SectionTitle>
          {visiblePending.map((m) => (
            <PendingCard key={m.id} member={m} onApproved={approved} onRefused={refused} />
          ))}
        </>
      )}

      {canList && visibleMembers && visibleMembers.length > 0 && (
        <>
          {visiblePending && visiblePending.length > 0 && <div className="h-1" />}
          <div className="-mx-3 divide-y divide-zinc-950/[0.06]">
            {visibleMembers.map((m) => (
              <UserRow
                key={m.id}
                member={m}
                isMe={m.id === user?.id}
                // Not a responsable: the roles are shown, not changeable (no menu).
                myRole={canManage ? myRole : "militant"}
                onChange={(changed) => updated({ ...m, ...changed })}
                // The user page (temporary accesses) is the site admins'.
                to={user?.is_administrator ? `/users/${m.id}` : undefined}
              />
            ))}
          </div>
        </>
      )}

      {!loading && visiblePending?.length === 0 && (!canList || visibleMembers?.length === 0) && (
        <EmptyState
          icon={search ? Search : Users}
          title={search ? "Aucun résultat" : canList ? "Aucun membre" : "Aucune inscription en attente"}
        ></EmptyState>
      )}
    </Sheet>
  );
}

function displayName(m: Member) {
  return [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email;
}

function Avatar({ member }: { member: Member }) {
  const letter = (member.first_name || member.email).trim().charAt(0).toUpperCase();
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-sm font-semibold text-zinc-600">
      {letter}
    </span>
  );
}

function PendingCard({
  member,
  onApproved,
  onRefused,
}: {
  member: Member;
  onApproved: (m: Member) => void;
  onRefused: (id: number) => void;
}) {
  const [busy, setBusy] = useState<"approve" | "refuse" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (kind: "approve" | "refuse") => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "approve")
        onApproved(await api<Member>(`/manage/members/${member.id}/`, { method: "PATCH", body: { is_approved: true } }));
      else {
        await api(`/manage/members/${member.id}/`, { method: "DELETE" });
        onRefused(member.id);
      }
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3 rounded-2xl bg-white p-3.5 ring-1 ring-zinc-950/[0.08]">
      <div className="flex items-center gap-3">
        <Avatar member={member} />
        <div className="min-w-0">
          <p className="truncate font-semibold tracking-tight">{displayName(member)}</p>
          <p className="truncate text-sm text-zinc-500">{member.email}</p>
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" size="sm" icon={X} loading={busy === "refuse"} onClick={() => act("refuse")} disabled={busy !== null}>
          Refuser
        </Button>
        <Button size="sm" icon={Check} loading={busy === "approve"} onClick={() => act("approve")} disabled={busy !== null}>
          Accepter
        </Button>
      </div>
    </div>
  );
}

/** What a user row shows: a member, plus (site admins' list) their organization and temporary accesses. */
export type UserRowData = Member & { n_accesses?: number; organization_name?: string | null; organization_logo_url?: string | null };

/**
 * A user: name and role label on top, email (or access state) below; with `showOrganization`, their organization on
 * a last line. The temporary-accesses tag sits bottom right. With `to`, the whole row opens that page; the role
 * label stays its own menu (change their rights, suspend them).
 */
export function UserRow({
  member,
  isMe,
  myRole,
  onChange,
  to,
  showOrganization = false,
}: {
  member: UserRowData;
  isMe: boolean;
  myRole: Role;
  onChange: (m: Member) => void;
  to?: string;
  showOrganization?: boolean;
}) {
  const suspended = !member.is_approved && member.suspended_at !== null;
  const pending = !member.is_approved && member.suspended_at === null && member.role !== "admin";
  const expired = member.access_until !== null && new Date(member.access_until) <= new Date();
  const neverLoggedIn = !suspended && !member.access_until && !pending && !member.last_login;
  const n = member.n_accesses ?? 0;
  const accesses = n > 0 && (
    <span className="relative inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-1.5 py-px text-xs font-semibold text-sky-700">
      <MapPinned className="size-3" /> {n} accès temporaire{n > 1 ? "s" : ""}
    </span>
  );

  return (
    <div className={`relative flex items-center gap-3 px-3 py-3 ${to ? "hover:bg-zinc-50 has-[>a:active]:bg-zinc-100" : ""}`}>
      {/* The link covers the whole row; the role menu (positioned, after it) stays on top of it. */}
      {to && <Link to={to} aria-label={displayName(member)} className="absolute inset-0" />}
      <div className={suspended || expired ? "opacity-40 grayscale" : ""}>
        <Avatar member={member} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className={`truncate font-semibold tracking-tight ${suspended ? "text-zinc-400" : ""}`}>
              {displayName(member)} {isMe && <span className="text-sm font-normal text-zinc-500">(toi)</span>}
            </p>
            {neverLoggedIn && <NeverLoggedIn />}
          </div>
          <RoleMenu member={member} isMe={isMe} myRole={myRole} onChange={onChange} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <StatusLine member={member} />
          {!showOrganization && accesses}
        </div>
        {showOrganization && (
          <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-zinc-600">
            <p className="flex min-w-0 items-center gap-1.5">
              {member.organization_name ? (
                <>
                  <OrgLogo
                    organization={{ name: member.organization_name, logo_url: member.organization_logo_url ?? null }}
                    className="size-4 text-[9px]"
                    round
                  />
                  <span className="truncate font-medium">{member.organization_name}</span>
                </>
              ) : (
                <span className="text-zinc-400">Aucune organisation</span>
              )}
            </p>
            {accesses}
          </div>
        )}
      </div>
    </div>
  );
}

/** Under the name: email (and "à valider"), or the suspension / one-day access. */
function StatusLine({ member }: { member: UserRowData }) {
  const suspended = !member.is_approved && member.suspended_at !== null;
  const pending = !member.is_approved && member.suspended_at === null && member.role !== "admin";
  const expired = member.access_until !== null && new Date(member.access_until) <= new Date();
  return (
    <p className="min-w-0 truncate text-sm text-zinc-500">
      {suspended ? (
        <span className="font-medium text-zinc-500">
          <PauseCircle className="mr-1 inline size-3.5 -translate-y-px" />
          Accès suspendu
        </span>
      ) : member.access_until ? (
        <span className={expired ? "font-medium text-zinc-500" : "font-medium text-sky-700"}>
          <CalendarClock className="mr-1 inline size-3.5 -translate-y-px" />
          {expired ? "Accès d'un jour terminé" : `Accès d'un jour, jusqu'au ${accessEnd(member.access_until)}`}
        </span>
      ) : (
        <>
          {member.email}
          {pending && <span className="text-amber-600"> · à valider</span>}
        </>
      )}
    </p>
  );
}

/** Avatar, name ("(toi)", never logged in) and status line of a user: the first cell of the site admins' users table. */
export function UserIdentity({ member, isMe }: { member: UserRowData; isMe: boolean }) {
  const suspended = !member.is_approved && member.suspended_at !== null;
  const pending = !member.is_approved && member.suspended_at === null && member.role !== "admin";
  const expired = member.access_until !== null && new Date(member.access_until) <= new Date();
  const neverLoggedIn = !suspended && !member.access_until && !pending && !member.last_login;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className={suspended || expired ? "opacity-40 grayscale" : ""}>
        <Avatar member={member} />
      </div>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <p className={`truncate font-semibold tracking-tight ${suspended ? "text-zinc-400" : ""}`}>
            {displayName(member)} {isMe && <span className="text-sm font-normal text-zinc-500">(toi)</span>}
          </p>
          {neverLoggedIn && <NeverLoggedIn />}
        </div>
        <StatusLine member={member} />
      </div>
    </div>
  );
}

/** Small orange-outlined diamond with a "!" next to the name: this person never logged in (hover: says so). */
function NeverLoggedIn() {
  return (
    <span aria-label="Jamais connecté·e" className="group/never relative flex size-4 shrink-0 cursor-default items-center justify-center">
      <span className="absolute size-[11px] rotate-45 rounded-[2px] border-[1.5px] border-amber-500" />
      <span className="relative text-[9px] leading-none font-extrabold text-amber-500">!</span>
      <span className="pointer-events-none absolute top-full left-1/2 z-20 mt-1.5 -translate-x-1/2 rounded-lg bg-zinc-900 px-2 py-1 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-float transition-opacity group-hover/never:opacity-100">
        Jamais connecté·e
      </span>
    </span>
  );
}

/**
 * The member's role label; tap it to change their rights, make a temporary access permanent or suspend them
 * (a suspended member: "Réactiver" instead). Used by the members list and the site admins' users list.
 */
export function RoleMenu({
  member,
  isMe,
  myRole,
  onChange,
}: {
  member: Member;
  isMe: boolean;
  myRole: Role;
  onChange: (m: Member) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // Rendered in a portal (fixed position) so the sheet's scroll area can't clip it.
  const [pos, setPos] = useState<{ right: number; top?: number; bottom?: number } | null>(null);
  // Site admins change anyone; the others only someone below them.
  const editable = !isMe && (myRole === "admin" || RANK[member.role] < RANK[myRole]);
  const suspended = !member.is_approved && member.suspended_at !== null;

  // Open below the label, or above it when there isn't enough room below in the viewport.
  useLayoutEffect(() => {
    if (!open) return setPos(null);
    const place = () => {
      if (!menu.current) return;
      const anchor = menu.current.getBoundingClientRect();
      const height = (popup.current?.offsetHeight ?? 0) + 8;
      const below = window.innerHeight - anchor.bottom;
      const right = Math.max(8, window.innerWidth - anchor.right);
      setPos(
        below < height && anchor.top > below ? { right, bottom: window.innerHeight - anchor.top + 6 } : { right, top: anchor.bottom + 6 },
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, confirmSuspend, error]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menu.current?.contains(target) || popup.current?.contains(target)) return;
      setOpen(false);
      setConfirmSuspend(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const patch = async (body: { role?: Role; is_approved?: boolean; access_until?: null }, key: string) => {
    setBusy(key);
    setError(null);
    try {
      onChange(await api<Member>(`/manage/members/${member.id}/`, { method: "PATCH", body }));
      setOpen(false);
      setConfirmSuspend(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div ref={menu} className="relative shrink-0">
      {suspended ? (
        editable && (
          <>
            <Button
              variant="secondary"
              size="sm"
              icon={PlayCircle}
              loading={busy === "reactivate"}
              onClick={() => patch({ is_approved: true }, "reactivate")}
            >
              Réactiver
            </Button>
            {error && <p className="absolute top-full right-0 mt-1 w-48 text-right text-xs text-red-600">{error}</p>}
          </>
        )
      ) : editable ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-haspopup="menu"
          className="rounded-full active:opacity-80"
        >
          <RoleBadge role={member.role} chevron />
        </button>
      ) : (
        <RoleBadge role={member.role} />
      )}

      {open &&
        createPortal(
          <div
            ref={popup}
            role="menu"
            style={{ ...pos, visibility: pos ? "visible" : "hidden" }}
            className="fixed z-[1150] w-64 rounded-2xl bg-white p-1.5 shadow-float ring-1 ring-zinc-950/10"
          >
            {error && <p className="px-2.5 py-1.5 text-xs text-red-600">{error}</p>}
            {ROLES.filter((r) => canGiveRole(myRole, r.value) || r.value === member.role).map((r) => {
              const Icon = ROLE_ICONS[r.value];
              const current = r.value === member.role;
              return (
                <button
                  key={r.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  disabled={busy !== null}
                  onClick={() => (current ? setOpen(false) : patch({ role: r.value }, r.value))}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left ${
                    current ? "bg-brand-50 text-brand-700" : "active:bg-zinc-50"
                  }`}
                >
                  <span className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${ROLE_STYLES[r.value]}`}>
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-semibold">{r.label}</span>
                  {busy === r.value ? (
                    <Spinner className="size-4 text-brand-600" />
                  ) : (
                    current && <Check className="size-4 shrink-0 text-brand-600" strokeWidth={3} />
                  )}
                </button>
              );
            })}
            <div className="my-1 border-t border-zinc-950/5" />
            {member.access_until && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => patch({ access_until: null }, "permanent")}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold active:bg-zinc-50"
              >
                {busy === "permanent" ? <Spinner className="size-4 text-brand-600" /> : <Permanent className="size-4" />} Rendre l'accès
                permanent
              </button>
            )}
            {confirmSuspend ? (
              <div className="space-y-2 px-2.5 py-1.5">
                <p className="text-xs text-zinc-600">Plus d'accès au porte-à-porte. Tu pourras le réactiver depuis cette liste.</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button variant="secondary" size="sm" onClick={() => setConfirmSuspend(false)} disabled={busy !== null}>
                    Annuler
                  </Button>
                  <Button variant="dark" size="sm" loading={busy === "suspend"} onClick={() => patch({ is_approved: false }, "suspend")}>
                    Suspendre
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmSuspend(true)}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold text-red-600 active:bg-red-50"
              >
                <PauseCircle className="size-4" /> Suspendre l'accès
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** The email (the person fills in their name at their first login) and, for responsables, the role. */
export function AddMember({
  organization: fixedOrganization,
  myRole,
  onCancel,
  onAdded,
}: {
  /** The GA the person joins; null: picked in the form (admin panel, Utilisateurs). */
  organization: string | null;
  /** Role of the person adding, when they can give roles (responsables); null: militant·e only. */
  myRole: Role | null;
  onCancel: () => void;
  onAdded: (m: Member) => void;
}) {
  const [email, setEmail] = useState("");
  const [picked, setPicked] = useState("");
  const organization = fixedOrganization ?? picked;
  // The GAs of the constituency, when the form has to ask for one.
  const { data: organizations } = useApi<OrganizationAdmin[]>("/manage/organizations/", undefined, { enabled: fixedOrganization === null });
  const [role, setRole] = useState<Role>("militant");
  const [oneDay, setOneDay] = useState(false);
  const [day, setDay] = useState(todayIso);
  const roles = myRole ? ROLES.filter((r) => canGiveRole(myRole, r.value)) : [];
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      onAdded(
        await api<Member>("/manage/members/", { method: "POST", body: { email, organization, role: oneDay ? "militant" : role, access_day: oneDay ? day : null } }),
      );
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  };

  return (
    // In the admin pop-up (no fixed GA): no box of its own, the pop-up is the box.
    <form onSubmit={submit} className={fixedOrganization === null ? "space-y-3" : "space-y-3 rounded-2xl bg-zinc-50 p-3.5 ring-1 ring-zinc-950/5"}>
      {error && <Alert>{error}</Alert>}
      <div className="relative">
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
          autoFocus
        />
      </div>
      {fixedOrganization === null && (
        <div className="relative">
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 size-[18px] -translate-y-1/2 text-zinc-400" />
          <select
            className={`${inputClass} appearance-none pr-10 ${picked ? "" : "text-zinc-400"}`}
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
            aria-label="Groupe d'action"
            required
          >
            <option value="" disabled>
              {organizations ? "Groupe d'action…" : "Chargement…"}
            </option>
            {organizations?.map((o) => (
              <option key={o.code} value={o.code} className="text-zinc-900">
                {o.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="space-y-2 rounded-xl bg-white p-2.5 ring-1 ring-zinc-950/5">
        <label className="flex cursor-pointer items-center gap-2.5">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-brand-600"
            checked={oneDay}
            onChange={(e) => setOneDay(e.target.checked)}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Accès d'une journée</span>
          </span>
        </label>
        {oneDay && <DateInput value={day} min={todayIso()} onChange={setDay} aria-label="Jour de l'accès" required />}
      </div>
      {/* A one-day access is a plain militant·e: no role to pick. */}
      {roles.length > 1 && !oneDay && (
        <div role="radiogroup" aria-label="Rôle" className="space-y-1">
          <p className="px-0.5 text-xs font-semibold text-zinc-500">Rôle</p>
          {roles.map((r) => {
            const Icon = ROLE_ICONS[r.value];
            const selected = role === r.value;
            return (
              <button
                key={r.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setRole(r.value)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                  selected ? "bg-brand-50 ring-1 ring-brand-200" : "bg-white ring-1 ring-zinc-950/5 active:bg-zinc-50"
                }`}
              >
                <span className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${ROLE_STYLES[r.value]}`}>
                  <Icon className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm font-semibold ${selected ? "text-brand-700" : ""}`}>{r.label}</span>
                  <span className="block truncate text-xs text-zinc-500">{r.description}</span>
                </span>
                <span
                  className={`flex size-5 shrink-0 items-center justify-center rounded-full ${
                    selected ? "bg-brand-600 text-white" : "ring-2 ring-zinc-300"
                  }`}
                >
                  {selected && <Check className="size-3.5" strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" size="sm" icon={UserPlus} loading={loading}>
          Ajouter
        </Button>
      </div>
    </form>
  );
}

const ROLE_ICONS: Record<Role, LucideIcon> = {
  militant: User,
  experienced: ShieldCheck,
  manager: Shield,
  circo_admin: Landmark,
  admin: Crown,
};

const ROLE_STYLES: Record<Role, string> = {
  militant: "bg-zinc-100 text-zinc-600",
  experienced: "bg-sky-50 text-sky-700",
  manager: "bg-brand-50 text-brand-700",
  circo_admin: "bg-violet-50 text-violet-700",
  admin: "bg-zinc-900 text-white",
};

const SHORT_ROLE: Record<Role, string> = {
  militant: "Militant·e",
  experienced: "Aguerri·e",
  manager: "Responsable",
  circo_admin: "Admin circo",
  admin: "Admin",
};

/**
 * The roles one may give: site admins any; the others only those below their own (circo admin → up to Responsable
 * GA, Responsable GA → up to Militant·e aguerri·e, Militant·e aguerri·e → Militant·e). Same rule as the server.
 */
export function canGiveRole(myRole: Role, role: Role): boolean {
  return myRole === "admin" || RANK[role] < RANK[myRole];
}

/** The role that counts for the rights: a site admin (superuser too) is "admin" whatever their role field. */
export function effectiveRole(user: { role: Role; is_site_admin?: boolean } | null | undefined): Role {
  return user?.is_site_admin ? "admin" : (user?.role ?? "militant");
}

export function RoleBadge({ role, chevron = false }: { role: Role; chevron?: boolean }) {
  const Icon = ROLE_ICONS[role];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full py-1 pr-2 pl-2 text-xs font-semibold ${ROLE_STYLES[role]}`}
      title={ROLE_LABEL[role]}
    >
      <Icon className="size-3.5" />
      {SHORT_ROLE[role]}
      {chevron && <ChevronDown className="size-3.5 opacity-60" />}
    </span>
  );
}
