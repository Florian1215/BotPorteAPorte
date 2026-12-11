import { ArrowUpRight, FileSpreadsheet, Footprints, Globe, Settings2, ShieldCheck, UsersRound, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "../context/AuthContext";
import { CIRCONSCRIPTION } from "../lib/circonscription";

type Tab = { to: string; icon: LucideIcon; label: string };

const TABS: Tab[] = [
  { to: "/administration/general", icon: Settings2, label: "Général" },
  { to: "/administration/tours", icon: Footprints, label: "Tournées" },
  { to: "/administration/users", icon: UsersRound, label: "Utilisateurs" },
  { to: "/administration/organizations", icon: Globe, label: "Organisations" },
  { to: "/administration/lec", icon: FileSpreadsheet, label: "LEC" },
];

/**
 * Site admins: one full-width page over the map (right of the side menu on large screens),
 * one tab per admin list. Details (a user, a LEC, an organization) still open as sheets over the map.
 */
export default function AdminLayout() {
  const { user } = useAuth();
  // The tours table takes the whole width of the page.
  const wide = useLocation().pathname.startsWith("/administration/tours");

  return (
    <div className="absolute inset-y-0 right-0 left-0 z-[1050] flex animate-[fade-in_.15s_ease-out] flex-col bg-zinc-50 lg:left-[var(--sidebar,0px)]">
      {/* Mobile: leaves room for the floating top bar (menu button). */}
      <header className="shrink-0 border-b border-zinc-950/5 bg-white pt-[calc(max(0.75rem,env(safe-area-inset-top))+3.5rem)] lg:pt-0">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 pt-3 lg:px-8 lg:pt-6">
          <ShieldCheck className="size-6 shrink-0 text-brand-600" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold tracking-[-0.02em] lg:text-2xl">Administration</h1>
            <p className="truncate text-sm text-zinc-500">Circo {CIRCONSCRIPTION}</p>
          </div>
        </div>
        <nav className="mx-auto max-w-5xl overflow-x-auto px-2 lg:px-6 [scrollbar-width:none]">
          <ul className="flex gap-1 pt-2">
            {TABS.map(({ to, icon: Icon, label }) => (
              <li key={to} className="shrink-0">
                <NavLink
                  to={to}
                  className={({ isActive }) =>
                    `flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition ${
                      isActive ? "border-brand-600 text-brand-700" : "border-transparent text-zinc-500 hover:text-zinc-800"
                    }`
                  }
                >
                  <Icon className="size-[18px]" strokeWidth={2} />
                  {label}
                </NavLink>
              </li>
            ))}
            {/* Django admin: last tab (after LEC), opens in a new browser tab. */}
            {user?.is_staff && (
              <li className="shrink-0">
                <a
                  href="/admin/"
                  target="_blank"
                  rel="noopener"
                  className="flex items-center gap-1.5 border-b-2 border-transparent px-3 py-3 text-sm font-semibold text-zinc-500 transition hover:text-zinc-800"
                >
                  Django
                  <ArrowUpRight className="size-4" strokeWidth={2.25} />
                </a>
              </li>
            )}
          </ul>
        </nav>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={`mx-auto px-4 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:px-8 lg:pt-6 ${wide ? "" : "max-w-5xl"}`}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}

/**
 * Content of an admin tab: title, subtitle and action on one line, then the list. No title when it would repeat
 * the tab's name: then only the action, on the right.
 */
export function AdminSection({
  title,
  subtitle,
  action,
  children,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      {title ? (
        <div className="flex items-start gap-3 pb-1">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg leading-tight font-semibold tracking-[-0.02em] text-zinc-950">{title}</h2>
            {subtitle && <div className="mt-1 text-sm text-zinc-500">{subtitle}</div>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      ) : (
        action && <div className="flex justify-end">{action}</div>
      )}
      {children}
    </section>
  );
}
