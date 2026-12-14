import { LayoutDashboard, Swords, TrendingUp, Gamepad2, SlidersHorizontal, Library, Target, Bell } from "lucide-react";

interface IconProps {
  size?: number;
}

export function CoachingIcon({ size = 22 }: IconProps) {
  return <LayoutDashboard size={size} strokeWidth={1.8} />;
}

export function SessionsIcon({ size = 22 }: IconProps) {
  return <Swords size={size} strokeWidth={1.8} />;
}

export function TrendsIcon({ size = 22 }: IconProps) {
  return <TrendingUp size={size} strokeWidth={1.8} />;
}

export function RivalsIcon({ size = 22 }: IconProps) {
  return <Target size={size} strokeWidth={1.8} />;
}

export function CornermanIcon({ size = 22 }: IconProps) {
  return <Bell size={size} strokeWidth={1.8} />;
}

export function CharactersIcon({ size = 22 }: IconProps) {
  return <Gamepad2 size={size} strokeWidth={1.8} />;
}

export function SettingsIcon({ size = 22 }: IconProps) {
  return <SlidersHorizontal size={size} strokeWidth={1.8} />;
}

export function LibraryIcon({ size = 22 }: IconProps) {
  return <Library size={size} strokeWidth={1.8} />;
}

// Alias — Dashboard uses LayoutDashboard, same icon historically exported as
// CoachingIcon. Kept as a named export so LiquidShell reads cleanly.
export function DashboardIcon({ size = 22 }: IconProps) {
  return <LayoutDashboard size={size} strokeWidth={1.8} />;
}

export function PracticeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 6v12M6 12h12" />
      <circle cx="12" cy="12" r="10" />
    </svg>
  );
}

/** Split orbital rings around a four-point iris. */
export function OracleIcon({ size = 32 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className="oracle-mark"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g className="oracle-orbit">
        <path d="M6.2 12A16 16 0 0 1 16 4.5M24 4.5A16 16 0 0 1 33.8 12M6.2 28A16 16 0 0 0 16 35.5M24 35.5A16 16 0 0 0 33.8 28" />
        <path d="M20 2v4m0 28v4" />
      </g>
      <path d="M2 20Q20 0 38 20Q20 40 2 20Z" strokeWidth="2" />
      <circle cx="20" cy="20" r="9.5" />
      <path
        d="M20 12.5C21.3 18 22 18.7 27.5 20C22 21.3 21.3 22 20 27.5C18.7 22 18 21.3 12.5 20C18 18.7 18.7 18 20 12.5Z"
        stroke="none"
        fill="currentColor"
      />
    </svg>
  );
}
