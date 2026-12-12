import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useSearchParams } from "react-router-dom";

import Layout from "./components/Layout";
import { MapShell } from "./components/map";
import { OverlaySpinner } from "./components/ui";
import type { User } from "./api/types";
import { useAuth } from "./context/AuthContext";
import { CIRCONSCRIPTION, switchCirconscription } from "./lib/circonscription";
import AccessShare from "./pages/AccessShare";
import AdminLayout from "./pages/Admin";
import Account from "./pages/Account";
import Districts from "./pages/Districts";
import FreeTour from "./pages/FreeTour";
import General from "./pages/General";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Members from "./pages/Members";
import Nearby from "./pages/Nearby";
import Organizations from "./pages/Organizations";
import OrganizationSettings from "./pages/OrganizationSettings";
import Pending, { AskName } from "./pages/Pending";
import Ranking from "./pages/Ranking";
import PredefinedTour from "./pages/PredefinedTour";
import SiteUsers from "./pages/SiteUsers";
import Stats from "./pages/Stats";
import TourHistory from "./pages/TourHistory";
import TourPage from "./pages/TourPage";
import VerifyEmail from "./pages/VerifyEmail";
import VerifyLink from "./pages/VerifyLink";
import VoterLists, { VoterListDetail } from "./pages/VoterLists";

function RequireCanvasser({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!user.first_name || !user.confidentiality_accepted_at) return <AskName />;
  // Site admins get in even without a current organization (to create / pick one).
  if (!user.can_canvass && !user.is_administrator) return <Pending />;
  return <>{children}</>;
}

function RequireRight({ allowed, children }: { allowed: (user: User) => boolean; children: React.ReactNode }) {
  const { user } = useAuth();
  return user && allowed(user) ? <>{children}</> : <Navigate to="/" replace />;
}

/** Responsables (and site admins inside an organization): zones. */
function RequireManager({ children }: { children: React.ReactNode }) {
  return (
    <RequireRight allowed={(u) => Boolean(u.organization && (u.can_manage_organization || u.is_administrator))}>{children}</RequireRight>
  );
}

/**
 * The zones map (responsables). A shared link to one zone (/areas?zone=…) opened by a militant leads to the
 * preparation of a tour in that zone instead.
 */
function AreasRoute() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const zone = params.get("zone");
  const manager = Boolean(user?.organization && (user.can_manage_organization || user.is_administrator));
  if (!manager && zone) return <Navigate to={`/tours/new/predefined?zone=${encodeURIComponent(zone)}`} replace />;
  return (
    <RequireManager>
      <Districts />
    </RequireManager>
  );
}

/** The map is always on screen; every route is an overlay on top of it. */
export default function App() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  // Everyone works in the constituency of their organization: in another one's URL (typed, or after logging in),
  // they are sent to theirs. Only site admins, in the administration panel, stay in any constituency (the URL is
  // the one they work on); leaving the panel brings them back to theirs.
  const inAdministration = pathname === "/administration" || pathname.startsWith("/administration/");
  const own = user && !(user.is_site_admin && inAdministration) ? user.organization?.circonscription_number : null;
  const elsewhere = Boolean(own && own !== CIRCONSCRIPTION);
  useEffect(() => {
    if (elsewhere && own) switchCirconscription(own);
  }, [elsewhere, own]);

  return (
    <MapShell>
      {loading || elsewhere ? (
        <OverlaySpinner />
      ) : (
        <Routes>
          <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
          <Route path="/login/verify" element={<VerifyLink />} />
          <Route path="/account/verify-email" element={<VerifyEmail />} />
          <Route path="/register" element={<Navigate to="/login" replace />} />
          <Route
            element={
              <RequireCanvasser>
                <Layout />
              </RequireCanvasser>
            }
          >
            <Route index element={<Home />} />
            <Route path="tours/new" element={<Navigate to="/" replace />} />
            <Route path="tours/new/free" element={<FreeTour />} />
            <Route path="tours/new/predefined" element={<PredefinedTour />} />
            <Route path="tours/:id" element={<TourPage />} />
            <Route path="nearby" element={<Nearby />} />
            <Route path="stats" element={<Stats />} />
            <Route path="ranking" element={<Ranking />} />
            <Route path="history" element={<TourHistory key="mine" scope="mine" />} />
            <Route path="account" element={<Account />} />
            <Route path="accesses/:id" element={<AccessShare />} />
            <Route path="areas" element={<AreasRoute />} />
            <Route
              path="members"
              element={
                <RequireRight allowed={(u) => u.can_validate || u.is_administrator}>
                  <Members />
                </RequireRight>
              }
            />
            <Route
              path="organization"
              element={
                <RequireRight allowed={(u) => u.can_manage_organization || u.is_administrator}>
                  <OrganizationSettings />
                </RequireRight>
              }
            />
            <Route
              path="administration"
              element={
                <RequireRight allowed={(u) => u.is_administrator}>
                  <AdminLayout />
                </RequireRight>
              }
            >
              <Route index element={<Navigate to="general" replace />} />
              <Route path="users" element={<SiteUsers />} />
              <Route path="tours" element={<TourHistory key="all" scope="all" />} />
              <Route path="lec" element={<VoterLists />} />
              <Route path="organizations" element={<Organizations />} />
              <Route path="general" element={<General />} />
            </Route>
            {/* Former addresses of the admin lists. */}
            <Route path="organizations" element={<Navigate to="/administration/organizations" replace />} />
            <Route path="lec" element={<Navigate to="/administration/lec" replace />} />
            <Route path="users" element={<Navigate to="/administration/users" replace />} />
            <Route path="tours" element={<Navigate to="/administration/tours" replace />} />
            <Route
              path="organizations/:code"
              element={
                <RequireRight allowed={(u) => u.is_administrator}>
                  <OrganizationSettings />
                </RequireRight>
              }
            />
            <Route
              path="lec/:id"
              element={
                <RequireRight allowed={(u) => u.is_administrator}>
                  <VoterListDetail />
                </RequireRight>
              }
            />
            <Route
              path="organizations/:code/members"
              element={
                <RequireRight allowed={(u) => u.is_administrator}>
                  <Members />
                </RequireRight>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </MapShell>
  );
}
