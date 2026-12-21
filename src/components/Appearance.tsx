import { useState, useEffect, useLayoutEffect } from "react";
import { readableAccent, initialPalette, palettes, type Accent, type Theme } from "../appearance";
import { useMotionPreference } from "../motion";
import { ThemePicker } from "./ThemePicker";
import { LanguagePicker } from "./LanguagePicker";
import type { Page } from "./Navigation";
import { t } from "../i18n";

export function useAppearance() {
  const [family, setFamily] = useState(initialPalette);
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem("benchport.theme");
    return stored === "paper" || stored === "system" ? stored : "carbon";
  });
  const [accent, setAccent] = useState<Accent>(() => {
    const stored = localStorage.getItem("benchport.accent");
    return stored === "cobalt" || stored === "berry" || stored === "custom" ? stored : "default";
  });
  const [customAccent, setCustomAccent] = useState(() => {
    const stored = localStorage.getItem("benchport.customAccent");
    return stored && /^#[0-9a-f]{6}$/i.test(stored) ? stored : "#d28558";
  });
  const [compact, setCompact] = useState(() => localStorage.getItem("benchport.compact") === "true");
  const [large, setLarge] = useState(() => localStorage.getItem("benchport.large") === "true");
  const [reduceMotion, setReduceMotion] = useState(() => localStorage.getItem("benchport.reduceMotion") === "true");
  const motionDisabled = useMotionPreference(reduceMotion);
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const resolvedTheme = theme === "system" ? (systemDark ? "carbon" : "paper") : theme;
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    localStorage.setItem("benchport.theme", theme);
    localStorage.setItem("benchport.reduceMotion", String(reduceMotion));
  }, [theme, resolvedTheme, reduceMotion]);

  useLayoutEffect(() => {
    document.documentElement.dataset.family = family;
    localStorage.setItem("benchport.palette", family);
    const palette = palettes.find((p) => p.id === family) ?? palettes[0];
    const surface = resolvedTheme === "carbon" ? palette.dark[0] : palette.light[0];
    const color = readableAccent(accent, customAccent, resolvedTheme, surface);
    if (color) document.documentElement.style.setProperty("--accent", color);
    else document.documentElement.style.removeProperty("--accent");
    localStorage.setItem("benchport.accent", accent);
    localStorage.setItem("benchport.customAccent", customAccent);
  }, [accent, customAccent, resolvedTheme, family]);

  useLayoutEffect(() => {
    localStorage.setItem("benchport.compact", String(compact));
    localStorage.setItem("benchport.large", String(large));
    document.documentElement.dataset.large = String(large);
  }, [compact, large]);
  useEffect(() => {
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => setSystemDark(scheme.matches);
    scheme.addEventListener("change", onScheme);

    return () => scheme.removeEventListener("change", onScheme);
  }, []);
  return {
    family,
    setFamily,
    compact,
    setCompact,
    theme,
    setTheme,
    resolvedTheme,
    reduceMotion,
    setReduceMotion,
    motionDisabled,
    large,
    setLarge,
    accent,
    setAccent,
    customAccent,
    setCustomAccent,
  };
}

export function Appearance({
  settings,
  home,
  setHome,
}: {
  settings: ReturnType<typeof useAppearance>;
  home: Page;
  setHome: (page: Page) => void;
}) {
  const {
    family,
    setFamily,
    compact,
    setCompact,
    theme,
    setTheme,
    resolvedTheme,
    reduceMotion,
    setReduceMotion,
    large,
    setLarge,
    accent,
    setAccent,
    customAccent,
    setCustomAccent,
  } = settings;
  return (
    <>
      <fieldset className="appearance-options">
        <legend>{t("desktop")}</legend>
        <div className="row wrap settings-grid">
          <LanguagePicker />
          <label>
            {t("openOn")}{" "}
            <select value={home} onChange={(e) => setHome(e.target.value as Page)}>
              <option value="sessions">{t("sessions")}</option>
              <option value="projects">{t("library")}</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
            {" " + t("compactControls")}
          </label>
          <label>
            <input type="checkbox" checked={large} onChange={(e) => setLarge(e.target.checked)} />
            {" " + t("largerText")}
          </label>
          <label>
            <input type="checkbox" checked={reduceMotion} onChange={(e) => setReduceMotion(e.target.checked)} />
            {t("reduceMotion")}
          </label>
        </div>
      </fieldset>
      <ThemePicker
        family={family}
        setFamily={setFamily}
        mode={theme}
        setMode={setTheme}
        dark={resolvedTheme === "carbon"}
      />

      <fieldset className="appearance-options">
        <legend>{t("accent")}</legend>
        <div className="row wrap">
          {(
            [
              ["default", t("themeColor")],
              ["cobalt", t("cobalt")],
              ["berry", t("berry")],
              ["custom", t("custom")],
            ] as const
          ).map(([value, label]) => (
            <button key={value} aria-pressed={accent === value} onClick={() => setAccent(value)}>
              {label}
            </button>
          ))}
          {accent === "custom" && (
            <input
              type="color"
              aria-label={t("customAccentColor")}
              value={customAccent}
              onChange={(event) => setCustomAccent(event.target.value)}
            />
          )}
        </div>
      </fieldset>
    </>
  );
}
