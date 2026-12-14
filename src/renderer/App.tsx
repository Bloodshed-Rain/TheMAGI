import { useCallback, useEffect, lazy, Suspense, useMemo, useState, useRef } from "react";
import { Gamepad2 } from "lucide-react";
import { Routes, Route, useNavigate, useLocation, Navigate } from "react-router-dom";

const ReplayPlayer = lazy(() => import("./components/ReplayPlayer").then((m) => ({ default: m.ReplayPlayer })));
const CommandPalette = lazy(() => import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette })));

import {
  Dashboard,
  PlayMode,
  Sessions,
  Library,
  Trends,
  Settings,
  Characters,
  Rivals,
  Practice,
  Oracle,
  GameTheater,
  Cornerman,
  SetupWizard,
  IDLE_PRELOAD_ORDER,
} from "./pageRegistry";
import { preloadWhenIdle } from "./lazyPage";
import { applyTheme, getResolvedTheme, THEMES, type ColorMode } from "./themes";
import {
  DashboardIcon,
  SessionsIcon,
  TrendsIcon,
  CharactersIcon,
  SettingsIcon,
  LibraryIcon,
  PracticeIcon,
  RivalsIcon,
  CornermanIcon,
} from "./components/NavIcons";
import { LiquidShell, type NavItem as LiquidNavItem } from "./components/LiquidShell";
import { OracleButton, OracleDock } from "./components/OracleDock";
import { useOracleStore } from "./stores/useOracleStore";
import { useGlobalStore, type Density } from "./stores/useGlobalStore";
import { useReplayPlayerStore } from "./stores/useReplayPlayerStore";
import { useOverallRecord } from "./hooks/queries";
import { resolveLiquidAppearanceSettings } from "../liquidAppearance";

import { useCornermanCoach } from "./hooks/useCornermanCoach";
import { shouldOfferSetup } from "../setupOnboarding";

type Page =
  | "dashboard"
  | "sessions"
  | "library"
  | "trends"
  | "characters"
  | "rivals"
  | "cornerman"
  | "practice"
  | "oracle"
  | "play"
  | "settings";

interface NavItem extends LiquidNavItem {
  id: Page;
}

const ANALYZE_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Dashboard", path: "/dashboard", Icon: DashboardIcon },
  { id: "sessions", label: "Sessions", path: "/sessions", Icon: SessionsIcon },
  { id: "library", label: "Library", path: "/library", Icon: LibraryIcon },
  { id: "trends", label: "Trends", path: "/trends", Icon: TrendsIcon },
  { id: "characters", label: "Characters", path: "/characters", Icon: CharactersIcon },
  { id: "rivals", label: "Rivals", path: "/rivals", Icon: RivalsIcon },
  { id: "cornerman", label: "Cornerman", path: "/cornerman", Icon: CornermanIcon },
  { id: "practice", label: "Practice", path: "/practice", Icon: PracticeIcon },
];

const SYSTEM_ITEMS: NavItem[] = [
  { id: "play", label: "Play Mode", path: "/play", Icon: Gamepad2 },
  { id: "settings", label: "Settings", path: "/settings", Icon: SettingsIcon },
];

export function App() {
  useCornermanCoach();
  const navigate = useNavigate();
  const location = useLocation();
  const returnPath = useRef("/dashboard");
  const initialPath = useRef(location.pathname);
  useEffect(() => {
    if (location.pathname !== "/play" && location.pathname !== "/overlay") returnPath.current = location.pathname;
  }, [location.pathname]);
  const setColorMode = useGlobalStore((state) => state.setColorMode);
  const colorMode = useGlobalStore((state) => state.colorMode);
  const density = useGlobalStore((state) => state.density);
  const setDensity = useGlobalStore((state) => state.setDensity);
  const liquidAppearance = useGlobalStore((state) => state.liquidAppearance);
  const setLiquidAppearance = useGlobalStore((state) => state.setLiquidAppearance);
  const watcherActive = useGlobalStore((state) => state.watcherActive);
  const gamesCount = useGlobalStore((state) => state.gamesCount);
  const setGamesCount = useGlobalStore((state) => state.setGamesCount);
  const refreshKey = useGlobalStore((state) => state.refreshKey);
  const triggerRefresh = useGlobalStore((state) => state.triggerRefresh);
  const oracleOpen = useOracleStore((state) => state.open);
  const replayPlayerOpen = useReplayPlayerStore((state) => state.open);
  const { data: record, refetch: refetchRecord } = useOverallRecord();

  useEffect(() => {
    async function loadTheme() {
      try {
        const config = await window.clippi.loadConfig();
        if (shouldOfferSetup(config ?? {}) && !["/overlay", "/play", "/setup"].includes(initialPath.current))
          navigate("/setup", { replace: true });
        const raw = config?.colorMode ?? "liquid";

        // Legacy id remap.
        const migrated: ColorMode = ((): ColorMode => {
          if (raw === "dark") return "telemetry";
          if (raw === "win98" || raw === "melee") return "liquid";
          return (raw in THEMES ? raw : "liquid") as ColorMode;
        })();

        setColorMode(migrated);
        applyTheme(getResolvedTheme(migrated, migrated));

        if (migrated !== raw) {
          window.clippi.saveConfig({ colorMode: migrated }).catch(() => {});
        }
        const savedDensity: Density = config?.density === "compact" ? "compact" : "comfortable";
        setDensity(savedDensity);
        setLiquidAppearance(resolveLiquidAppearanceSettings(config ?? {}));
      } catch {
        applyTheme(getResolvedTheme("liquid", "liquid"));
      }
    }
    loadTheme();
  }, [navigate, setColorMode, setDensity, setLiquidAppearance]);

  // Load the other pages' chunks in idle time so the first visit to each is as fast as a revisit.
  useEffect(() => preloadWhenIdle(IDLE_PRELOAD_ORDER), []);

  useEffect(() => {
    document.body.setAttribute("data-density", density);
  }, [density]);

  useEffect(() => {
    const root = document.documentElement;
    const cardOpacity = liquidAppearance.liquidCardOpacity / 100;
    const hoverOpacity = Math.min(0.9, cardOpacity + 0.12);

    root.style.setProperty("--liquid-character-visibility", `${liquidAppearance.liquidCharacterVisibility / 100}`);
    root.style.setProperty("--liquid-card-opacity", `${cardOpacity}`);
    root.style.setProperty("--liquid-card-hover-opacity", `${hoverOpacity}`);
    root.style.setProperty("--liquid-card-blur", `${liquidAppearance.liquidCardBlur}px`);
  }, [liquidAppearance]);

  useEffect(() => {
    setGamesCount(record?.totalGames ?? 0);
  }, [record?.totalGames, setGamesCount]);

  useEffect(() => {
    refetchRecord();
  }, [refreshKey, refetchRecord]);

  const handleCommandImport = useCallback(() => {
    navigate("/settings");
  }, [navigate]);

  // Shared nav handler used by both shells.
  // Fires the nav:reactivate event if the user clicks a nav item that's
  // already the active page (Characters.tsx listens for this to reset
  // its character selection back to the grid).
  const handleNavigate = useCallback(
    (item: LiquidNavItem, isActive: boolean) => {
      if (isActive) {
        window.dispatchEvent(new CustomEvent("nav:reactivate", { detail: { page: item.id } }));
      } else {
        navigate(item.path);
      }
    },
    [navigate],
  );

  const routes = useMemo(
    () => (
      <Suspense
        fallback={
          <div className="page-loading">
            <div className="spinner" />
          </div>
        }
      >
        <Routes location={location} key={location.pathname}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard refreshKey={refreshKey} />} />
          {/* Performance Lab was removed in 1.16.0; an old link lands on the Dashboard. */}
          <Route path="/performance" element={<Navigate to="/dashboard" replace />} />
          <Route path="/sessions" element={<Sessions refreshKey={refreshKey} />} />
          <Route path="/library" element={<Library refreshKey={refreshKey} />} />
          <Route path="/trends" element={<Trends refreshKey={refreshKey} />} />
          <Route path="/characters" element={<Characters refreshKey={refreshKey} />} />
          <Route path="/rivals" element={<Rivals refreshKey={refreshKey} />} />
          <Route path="/cornerman" element={<Cornerman refreshKey={refreshKey} />} />
          <Route path="/practice" element={<Practice refreshKey={refreshKey} />} />
          <Route path="/oracle" element={<Oracle />} />
          <Route path="/overlay" element={<Navigate to="/play" replace />} />
          <Route path="/setup" element={<SetupWizard onImport={triggerRefresh} />} />
          <Route path="/settings" element={<Settings onImport={triggerRefresh} />} />
          <Route path="/game/:id" element={<GameTheater />} />
        </Routes>
      </Suspense>
    ),
    [location, refreshKey, triggerRefresh],
  );

  if (location.pathname === "/play") {
    return (
      <Suspense
        fallback={
          <div className="page-loading">
            <div className="spinner" />
          </div>
        }
      >
        <PlayMode onExit={() => navigate(returnPath.current)} />
      </Suspense>
    );
  }

  return (
    <>
      <CommandPaletteHost
        navigateTo={(page) => {
          if (page === "oracle") {
            if (location.pathname === "/oracle" || oracleOpen) {
              document.querySelector<HTMLTextAreaElement>(".oracle-input")?.focus({ preventScroll: true });
            } else {
              useOracleStore.getState().setOpen(true);
            }
          } else navigate("/" + page);
        }}
        onImport={handleCommandImport}
      />
      <LiquidShell
        analyzeItems={ANALYZE_ITEMS}
        systemItems={SYSTEM_ITEMS}
        onNavigate={handleNavigate}
        isLiquidTheme={colorMode === "liquid"}
        watcherActive={watcherActive}
        gamesCount={gamesCount}
      >
        {routes}
      </LiquidShell>
      {location.pathname !== "/oracle" && (oracleOpen ? <OracleDock /> : <OracleButton />)}
      {replayPlayerOpen && (
        <Suspense fallback={null}>
          <ReplayPlayer />
        </Suspense>
      )}
    </>
  );
}

function CommandPaletteHost({ navigateTo, onImport }: { navigateTo: (page: Page) => void; onImport: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);

  const openPalette = useCallback(() => {
    setHasLoaded(true);
    setIsOpen(true);
  }, []);

  const setPaletteOpen = useCallback((nextOpen: boolean) => {
    if (nextOpen) setHasLoaded(true);
    setIsOpen(nextOpen);
  }, []);

  useEffect(() => {
    const handleOpen = () => openPalette();
    window.addEventListener("magi:open-palette", handleOpen);
    return () => window.removeEventListener("magi:open-palette", handleOpen);
  }, [openPalette]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      if (e.key === "k") {
        e.preventDefault();
        if (isOpen) {
          setPaletteOpen(false);
        } else {
          openPalette();
        }
        return;
      }

      if (!isOpen) {
        const pages: Page[] = [
          "dashboard",
          "sessions",
          "library",
          "trends",
          "characters",
          "rivals",
          "cornerman",
          "practice",
          "oracle",
          "settings",
        ];
        let num = parseInt(e.key, 10);
        if (e.key === "0") num = 10;
        if (num >= 1 && num <= pages.length) {
          e.preventDefault();
          const page = pages[num - 1]!;
          const oracle = useOracleStore.getState();
          if (page === "oracle" && e.repeat) return;
          if (page === "oracle" && oracle.open) oracle.setOpen(false);
          else navigateTo(page);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, navigateTo, openPalette, setPaletteOpen]);

  if (!hasLoaded) return null;

  return (
    <Suspense fallback={null}>
      <CommandPalette navigateTo={navigateTo} onImport={onImport} isOpen={isOpen} onOpenChange={setPaletteOpen} />
    </Suspense>
  );
}
