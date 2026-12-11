import { ArrowRight } from "lucide-react";
import { useState } from "react";

import { errorMessage } from "../api/client";
import { useApi } from "../api/query";
import type { Circonscription } from "../api/types";
import { Dropdown, DropdownItem } from "../components/Dropdown";
import { Alert, Loading } from "../components/ui";
import { CIRCONSCRIPTION, switchCirconscription } from "../lib/circonscription";
import { useAuth } from "../context/AuthContext";
import { AdminSection } from "./Admin";

/** "Circo" then the number in a red square, always the same width: the numbers of the list line up. */
function CircoNumber({ number, strong }: { number: number; strong?: boolean }) {
  return (
    <span className={`flex shrink-0 items-center gap-2 ${strong ? "font-semibold text-zinc-900" : "font-medium text-zinc-800"}`}>
      Circo
      <span className="flex size-7 items-center justify-center rounded-lg bg-brand-50 text-sm font-bold text-brand-700 tabular-nums">{number}</span>
    </span>
  );
}

/** "Circo 7 · Allemagne, Europe centrale et Balkans"; in the list, "Basculer" on the right. */
function Summary({ c, strong, action }: { c: Circonscription; strong?: boolean; action?: boolean }) {
  return (
    <span className="group flex items-center gap-3">
      <CircoNumber number={c.number} strong={strong} />
      {c.name && <span className="min-w-0 flex-1 truncate text-zinc-500">{c.name}</span>}
      {action && (
        <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-zinc-400 group-hover:text-brand-700">
          Basculer
          <ArrowRight className="size-3.5" strokeWidth={2.5} />
        </span>
      )}
    </span>
  );
}

/**
 * Site admins (Général tab): the constituency of the URL (/circo<number>/), in a dropdown of the 11 of the French
 * abroad (fixed). Picking another one opens the same page under its URL: the admin lists, new organizations and
 * the login page then belong to it.
 */
export default function Circonscriptions() {
  // Circo admins stay in theirs: shown, no switching (nor the list, reserved to site admins).
  const { user } = useAuth();
  const canSwitch = Boolean(user?.is_site_admin);
  const { data, error } = useApi<Circonscription[]>("/manage/circonscriptions/", undefined, { enabled: canSwitch });
  const [open, setOpen] = useState(false);
  const selected = data?.find((c) => c.number === CIRCONSCRIPTION) ?? null;

  return (
    <AdminSection title="Circonscription">
      {!canSwitch && (
        <div className="max-w-xl rounded-2xl bg-white p-3.5 ring-1 ring-zinc-950/[0.08]">
          <CircoNumber number={CIRCONSCRIPTION} strong />
        </div>
      )}
      {error && <Alert>{errorMessage(error)}</Alert>}
      {canSwitch && !data && !error && <Loading />}

      {data && (
        <Dropdown
          open={open}
          onOpenChange={setOpen}
          selected={
            selected ? <Summary c={selected} strong /> : <CircoNumber number={CIRCONSCRIPTION} strong />
          }
        >
          {data
            .filter((c) => c.number !== CIRCONSCRIPTION)
            .sort((a, b) => a.number - b.number)
            .map((c) => (
              <DropdownItem key={c.id} onClick={() => switchCirconscription(c.number)}>
                <Summary c={c} action />
              </DropdownItem>
            ))}
        </Dropdown>
      )}

    </AdminSection>
  );
}
