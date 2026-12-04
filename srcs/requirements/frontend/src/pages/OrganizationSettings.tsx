import { ArrowRightLeft, ChevronRight, FileSpreadsheet, ImagePlus, Link2, MapPin, Plus, Trash2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";

import { api, errorMessage } from "../api/client";
import type { OrganizationAdmin, User } from "../api/types";
import AddressImport from "../components/AddressImport";
import { OrgLogo } from "../components/organization";
import VoterListPicker, { type VoterListChoice } from "../components/VoterListPicker";
import { Alert, Button, Card, IconTile, Loading, SectionTitle, Sheet } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { lecDate } from "../lib/format";

/**
 * An organization: link to its members, its logo (changeable). Name and city are fixed at creation; the LEC too,
 * unless the organization was created without one: a site admin then attaches it here (and imports its addresses).
 */
export default function OrganizationSettings() {
  const { user, setUser, refresh } = useAuth();
  const params = useParams();
  const code = params.code ?? user?.organization?.code;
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

  if (!code) return <Navigate to="/organizations" replace />;

  const isCurrent = user?.organization?.code === code;
  // The organization's responsable (or a site admin): logo, and its LEC (created and imported here).
  const canEditLogo = Boolean(user?.is_site_admin || (user?.can_manage_organization && isCurrent));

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

  return (
    <Sheet
      title={organization?.name ?? "Organisation"}
      subtitle={organization?.city || undefined}
      action={organization && <OrgLogo organization={organization} className="size-11 text-lg" />}
      locate={false}
    >
      {error && <Alert>{error}</Alert>}
      {saved && <Alert kind="success">{saved}</Alert>}
      {!organization && !error && (
<Loading />
      )}

      {organization && (
        <>
          <Link
            to={user?.is_site_admin && !isCurrent ? `/organizations/${code}/members` : "/members"}
            className="flex items-center gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-zinc-950/[0.08] active:bg-zinc-50"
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

          {canEditLogo && (
            <>
              <SectionTitle>Logo</SectionTitle>
              <Card className="flex items-center gap-3 p-3.5">
                <OrgLogo organization={organization} className="size-14 text-xl" />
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
                <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                  <Button variant="secondary" size="sm" icon={ImagePlus} loading={busy === "logo"} onClick={() => fileInput.current?.click()}>
                    {organization.logo_url ? "Changer" : "Ajouter un logo"}
                  </Button>
                  {organization.logo_url && (
                    <Button variant="ghost" size="sm" icon={Trash2} loading={busy === "logo-remove"} onClick={() => saveLogo(null)} aria-label="Retirer le logo" />
                  )}
                </div>
              </Card>
            </>
          )}

          <SectionTitle>Informations</SectionTitle>
          <Card className="divide-y divide-zinc-950/5">
            <div className="flex items-center gap-3 p-3.5">
              <IconTile icon={MapPin} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold tracking-tight">{organization.city || "Ville non renseignée"}</p>
                <p className="text-sm text-zinc-500">Ville de l'organisation</p>
              </div>
            </div>
            {user?.is_site_admin && organization.voter_list ? (
              <button
                type="button"
                aria-expanded={replacing !== null}
                onClick={() =>
                  setReplacing(replacing ? null : { voter_list: organization.voter_list, radius_km: organization.radius_km })
                }
                className="flex w-full items-center gap-3 p-3.5 text-left hover:bg-zinc-50 active:bg-zinc-50"
              >
                <LecSummary organization={organization} />
                <ChevronRight className={`size-5 shrink-0 text-zinc-300 transition ${replacing ? "rotate-90" : ""}`} />
              </button>
            ) : (
              <div className="flex items-center gap-3 p-3.5">
                <LecSummary organization={organization} />
              </div>
            )}
            {user?.is_site_admin && organization.voter_list && replacing && (
              <div className="space-y-3 p-3.5">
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
          </Card>

          {canEditLogo && !organization.voter_list && (
            <>
              <SectionTitle>Rattacher une LEC</SectionTitle>
              <Card className="space-y-3 p-3.5">
                <VoterListPicker value={lec} city={organization} onChange={setLec} />
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" icon={Plus} loading={busy === "lec-create"} onClick={() => attachLec(true)}>
                    Nouvelle LEC
                  </Button>
                  <Button icon={Link2} loading={busy === "lec"} disabled={!lec.voter_list} onClick={() => attachLec(false)}>
                    Rattacher
                  </Button>
                </div>
              </Card>
            </>
          )}

          {canEditLogo && organization.voter_list && (user?.is_site_admin || !organization.voter_list_shared) && (
            <>
              <SectionTitle>Importer la LEC</SectionTitle>
              <AddressImport voterList={organization.voter_list} />
            </>
          )}

          {user?.is_site_admin && !isCurrent && (
            <Button variant="dark" className="w-full" icon={ArrowRightLeft} onClick={enter} loading={busy === "enter"}>
              Basculer vers cette organisation
            </Button>
          )}
        </>
      )}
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
