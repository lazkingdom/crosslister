"use client";

import { useEffect, useState } from "react";

type Mode = "system" | "light" | "dark";
const NEXT: Record<Mode, Mode> = { system: "dark", dark: "light", light: "system" };
const LABEL: Record<Mode, string> = { system: "🖥️ Auto", dark: "🌙 Dark", light: "☀️ Light" };

/** Applies the saved theme (or the device setting) to <html>. Same logic as the head script. */
export function applyTheme(mode: Mode) {
  const dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [mode, setMode] = useState<Mode | null>(null);

  useEffect(() => {
    setMode((localStorage.getItem("theme") as Mode) || "system");
    // Follow the device when it switches between light and dark (e.g. at sunset).
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme((localStorage.getItem("theme") as Mode) || "system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  if (!mode) return <span className={className} />;
  return (
    <button
      type="button"
      title="Switch between automatic, dark and light"
      className={`rounded-md px-2 py-1 text-sm text-stone-600 hover:bg-stone-100 hover:text-stone-900 ${className}`}
      onClick={() => {
        const next = NEXT[mode];
        if (next === "system") localStorage.removeItem("theme");
        else localStorage.setItem("theme", next);
        setMode(next);
        applyTheme(next);
      }}
    >
      {LABEL[mode]}
    </button>
  );
}
