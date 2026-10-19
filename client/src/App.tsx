import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "./api";
import { ActivityPage } from "./pages/ActivityPage";
import { DraftPage } from "./pages/DraftPage";
import { ForecastPage } from "./pages/ForecastPage";
import { InboxPage } from "./pages/InboxPage";
import { LoginPage } from "./pages/LoginPage";
import { PrepPage } from "./pages/PrepPage";
import { TeamPage } from "./pages/TeamPage";
import { TeamsPage } from "./pages/TeamsPage";

function Shell({ children }: { children: ReactNode }) {
  const location = useLocation();
  async function logout() {
    await api.logout();
    window.location.href = "/login";
  }
  return (
    <div className="app">
      <header className="app__header">
        <Link className="app__brand" to="/teams">
          Fantasy Agent
        </Link>
        <nav className="app__nav">
          <Link className={location.pathname.startsWith("/teams") ? "app__link app__link--active" : "app__link"} to="/teams">
            Teams
          </Link>
          <Link className={location.pathname.startsWith("/prep") ? "app__link app__link--active" : "app__link"} to="/prep">
            Prep
          </Link>
          <Link className={location.pathname.startsWith("/forecast") ? "app__link app__link--active" : "app__link"} to="/forecast">
            Forecast
          </Link>
          <Link className={location.pathname.startsWith("/inbox") ? "app__link app__link--active" : "app__link"} to="/inbox">
            Inbox
          </Link>
        </nav>
        <button className="button button--ghost" type="button" onClick={() => void logout()}>
          Log out
        </button>
      </header>
      <main className="app__main">{children}</main>
    </div>
  );
}

function Guard({ children }: { children: ReactNode }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    api
      .me()
      .then(() => setOk(true))
      .catch(() => setOk(false));
  }, []);
  if (ok === null) return <div className="status">Loading…</div>;
  if (!ok) return <Navigate to="/login" replace />;
  return <Shell>{children}</Shell>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/teams"
        element={
          <Guard>
            <TeamsPage />
          </Guard>
        }
      />
      <Route
        path="/teams/:id"
        element={
          <Guard>
            <TeamPage />
          </Guard>
        }
      />
      <Route
        path="/teams/:id/activity"
        element={
          <Guard>
            <ActivityPage />
          </Guard>
        }
      />
      <Route
        path="/teams/:id/draft"
        element={
          <Guard>
            <DraftPage />
          </Guard>
        }
      />
      <Route
        path="/prep"
        element={
          <Guard>
            <PrepPage />
          </Guard>
        }
      />
      <Route
        path="/forecast"
        element={
          <Guard>
            <ForecastPage />
          </Guard>
        }
      />
      <Route
        path="/inbox"
        element={
          <Guard>
            <InboxPage />
          </Guard>
        }
      />
      <Route path="*" element={<Navigate to="/teams" replace />} />
    </Routes>
  );
}
