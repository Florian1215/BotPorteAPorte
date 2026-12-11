import { ArrowRightLeft, ChevronRight, FileSpreadsheet, ImagePlus, Link2, MapPin, Plus, Trash2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import type { OrganizationAdmin, User } from "../api/types";
import AddressImport from "../components/AddressImport";
import { OrgLogo } from "../components/organization";
import VoterListPicker, { type VoterListChoice } from "../components/VoterListPicker";
import { Modal } from "../components/Modal";
import { Alert, Button, IconTile, Loading, SectionTitle, Sheet, Spinner } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { lecDate } from "../lib/format";

/**
 * An organization: link to its members, its logo (changeable). Name and city are fixed at creation; the LEC too,
 * unless the organization was created without one: a site admin then attaches it here (and imports its addresses).
 */
export default function OrganizationSettings({ code: codeProp, onClose }: { code?: string; onClose?: () => void } = {}) {
  const { user, setUser, refresh } = useAuth();
  const params = useParams();
  // `onClose`: opened in a pop-up of the admin page (Organisations tab) instead of a sheet over the map.
  const code = codeProp ?? params.code ?? user?.organization?.code;
  const [organization, setOrganization] = useState<OrganizationAdmin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [lec, setLec] = useState<VoterListChoice>({ voter_list: null, radius_km: 30 });
  // Site admins: replacing the LEC of an organization that already has one (null: closed).
  const [replacing, setReplacing] = useState<VoterListChoice | null>(null);

  useEffect(() => {
    if (!code) return;
    setOrganization(null);
    api<OrganizationAdmin>(`/manage/organizations/${code}/`)
      .then(setOrganization)
      .catch((e) => setError(errorMessage(e)));
  }, [code]);

  if (!code) return <Navigate to="/administration/organizations" replace />;

  const isCurrent = user?.organization?.code === code;
  // The organization's responsable (or a site admin): logo, and its LEC (created and imported here).
  const canEditLogo = Boolean(user?.is_administrator || (user?.can_manage_organization && isCurrent));

  const saveLogo = async (file: File | null) => {
    if (file && file.size > 20 * 1024 * 1024) return setError("Image trop lourde (20 Mo maximum).");
    setBusy(file ? "logo" : "logo-remove");
    setError(null);
    setSaved(null);
    try {
      let body: FormData | undefined;
      if (file) {
        body = new FormData();
        body.append("logo", file);
      }
      const updated = await api<OrganizationAdmin>(`/manage/organizations/${code}/logo/`, { method: file ? "PUT" : "DELETE", body });
      setOrganization((current) => (current ? { ...current, logo_url: updated.logo_url } : updated));
      setSaved(file ? "Logo mis à jour." : "Logo retiré.");
      if (isCurrent) await refresh(); // header logo
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const attachLec = async (create: boolean, choice: VoterListChoice = lec) => {
    setBusy(create ? "lec-create" : "lec");
    setError(null);
    setSaved(null);
    try {
      const updated = await api<OrganizationAdmin>(`/manage/organizations/${code}/voter-list/`, {
        method: "PUT",
        body: create ? { create: true, radius_km: choice.radius_km } : choice,
      });
      setOrganization(updated);
      setReplacing(null);
      setSaved(`LEC « ${updated.voter_list_name} » rattachée.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const enter = async () => {
    setBusy("enter");
    setError(null);
    try {
      setUser(await api<User>(`/manage/organizations/${code}/enter/`, { method: "POST" }));
      setSaved(`Tu es maintenant dans « ${organization?.name} ».`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const logo =
    organization &&
        (canEditLogo ? (
          <LogoEditor
            organization={organization}
            busy={busy === "logo" || busy === "logo-remove"}
            onPick={() => fileInput.current?.click()}
            onRemove={() => saveLogo(null)}
          />
        ) : (
          <OrgLogo organization={organization} className="size-16 text-2xl" bare />
        ));
  const title = organization?.name ?? "Organisation";
  const subtitle = organization?.city || undefined;
  // Built once here, then put in the pop-up or the sheet (not a component defined in render: no remounting).
  const content = (
    <>
      {error && <Alert>{error}</Alert>}
      {saved && <Alert kind="success">{saved}</Alert>}
      {!organization && !error && <Loading />}

      {organization && (
        <>
          <Link
            to={user?.is_administrator && !isCurrent ? `/organizations/${code}/members` : "/members"}
            className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-zinc-100 active:bg-zinc-100"
          >
            <IconTile icon={Users} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold tracking-tight">Gérer les membres</p>
              <p className="text-sm text-zinc-500">
                {organization.n_members ?? 0} membre{(organization.n_members ?? 0) > 1 ? "s" : ""}
                {organization.n_pending ? ` · ${organization.n_pending} inscription${organization.n_pending > 1 ? "s" : ""} à valider` : ""}
              </p>
            </div>
            <ChevronRight className="size-5 text-zinc-300" />
          </Link>

          {/* Picked from the logo at the top right (« Changer »). */}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) saveLogo(file);
              e.target.value = "";
            }}
          />

          <SectionTitle>Informations</SectionTitle>
          <div className="divide-y divide-zinc-950/5">
            <div className="flex items-center gap-3 px-1 py-2.5">
              <IconTile icon={MapPin} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold tracking-tight">{organization.city || "Ville non renseignée"}</p>
                <p className="text-sm text-zinc-500">Ville de l'organisation</p>
              </div>
            </div>
            {user?.is_administrator && organization.voter_list ? (
              <button
                type="button"
                aria-expanded={replacing !== null}
                onClick={() => setReplacing(replacing ? null : { voter_list: organization.voter_list, radius_km: organization.radius_km })}
                className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-zinc-100 active:bg-zinc-100"
              >
                <LecSummary organization={organization} />
                <ChevronRight className={`size-5 shrink-0 text-zinc-300 transition ${replacing ? "rotate-90" : ""}`} />
              </button>
            ) : (
              <div className="flex items-center gap-3 px-1 py-2.5">
                <LecSummary organization={organization} />
              </div>
            )}
            {user?.is_administrator && organization.voter_list && replacing && (
              <div className="space-y-3 px-1 py-3">
                <VoterListPicker value={replacing} city={organization} onChange={setReplacing} />
                <Alert kind="warning">
                  Les tournées en cours de l'organisation seront clôturées. Les visites déjà faites restent sur l'ancienne LEC.
                </Alert>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" onClick={() => setReplacing(null)} disabled={busy !== null}>
                    Annuler
                  </Button>
                  <Button
                    icon={Link2}
                    loading={busy === "lec"}
                    disabled={
                      !replacing.voter_list ||
                      (replacing.voter_list === organization.voter_list && replacing.radius_km === organization.radius_km)
                    }
                    onClick={() => attachLec(false, replacing)}
                  >
                    Changer
                  </Button>
                </div>
              </div>
            )}
          </div>

          {canEditLogo && !organization.voter_list && (
            <>
              <SectionTitle>Rattacher une LEC</SectionTitle>
              <div className="space-y-3 px-1">
                <VoterListPicker value={lec} city={organization} onChange={setLec} />
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" icon={Plus} loading={busy === "lec-create"} onClick={() => attachLec(true)}>
                    Nouvelle LEC
                  </Button>
                  <Button icon={Link2} loading={busy === "lec"} disabled={!lec.voter_list} onClick={() => attachLec(false)}>
                    Rattacher
                  </Button>
                </div>
              </div>
            </>
          )}

          {canEditLogo && organization.voter_list && (user?.is_administrator || !organization.voter_list_shared) && (
            <>
              <SectionTitle>Importer la LEC</SectionTitle>
              <AddressImport voterList={organization.voter_list} plain />
            </>
          )}

          {user?.is_administrator && !isCurrent && (
            <Button variant="dark" className="w-full" icon={ArrowRightLeft} onClick={enter} loading={busy === "enter"}>
              Basculer vers cette organisation
            </Button>
          )}
        </>
      )}
    </>
  );

  return onClose ? (
    <Modal title={title} subtitle={subtitle} action={logo} wide onClose={onClose}>
      <div className="space-y-3">{content}</div>
    </Modal>
  ) : (
    <Sheet title={title} subtitle={subtitle} action={logo} locate={false}>
      {content}
    </Sheet>
  );
}

/** The organization's LEC (with its month) and the area of its addresses. */
function LecSummary({ organization }: { organization: OrganizationAdmin }) {
  return (
    <>
      <IconTile icon={FileSpreadsheet} />
      <div className="min-w-0 flex-1">
        <p className="truncate">
          <span className="font-semibold tracking-tight">{organization.voter_list_name ?? "Aucune LEC"}</span>
          {organization.voter_list_name && (
            <span className="text-sm text-zinc-500" title={organization.voter_list_filename || undefined}>
              {" "}
              – {organization.voter_list_date ? lecDate(organization.voter_list_date) : "jamais importée"}
            </span>
          )}
        </p>
        <p className="text-sm text-zinc-500">
          {organization.voter_list_name
            ? organization.radius_km === null
              ? `Adresses dans la ville de ${organization.city || "l'organisation"}`
              : `Adresses à moins de ${organization.radius_km} km de ${organization.city || "la ville"}`
            : "Aucune liste d'adresses rattachée"}
        </p>
      </div>
    </>
  );
}

/**
 * The organization's logo at the top right, larger and bare. Hovering it (computer) or tapping it (phone) shows two
 * small buttons over it: change, remove.
 */
function LogoEditor({
  organization,
  busy,
  onPick,
  onRemove,
}: {
  organization: OrganizationAdmin;
  busy: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  // Fixed square, the logo filling it as a block (no inline gap below the image): the overlay covers it exactly.
  return (
    <div ref={root} className="group relative size-16 shrink-0 overflow-hidden rounded-xl">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label="Logo de l'organisation" className="block size-full">
        <OrgLogo organization={organization} className="size-full text-2xl" bare />
      </button>
      <div
        className={`absolute inset-0 flex flex-col overflow-hidden rounded-xl ring-1 ring-zinc-950/10 ring-inset transition ${
          open || busy ? "opacity-100" : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100"
        }`}
      >
        {/* Two halves over the whole logo: change on top, remove below (change alone when there is no logo). */}
        {busy ? (
          <span className="flex flex-1 items-center justify-center bg-white/90 backdrop-blur-sm">
            <Spinner className="size-5 text-zinc-500" />
          </span>
        ) : (
          <>
            <button
              type="button"
              className="flex w-full flex-1 items-center justify-center bg-white/90 text-zinc-600 backdrop-blur-sm transition hover:bg-zinc-100 hover:text-zinc-950"
              aria-label={organization.logo_url ? "Changer le logo" : "Ajouter un logo"}
              title={organization.logo_url ? "Changer le logo" : "Ajouter un logo"}
              onClick={() => (setOpen(false), onPick())}
            >
              <ImagePlus className="size-4" />
            </button>
            {organization.logo_url && (
              <button
                type="button"
                className="flex w-full flex-1 items-center justify-center border-t border-zinc-950/10 bg-white/90 text-zinc-600 backdrop-blur-sm transition hover:bg-red-50 hover:text-red-600"
                aria-label="Retirer le logo"
                title="Retirer le logo"
                onClick={() => (setOpen(false), onRemove())}
              >
                <Trash2 className="size-4" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
