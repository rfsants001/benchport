import { t } from "../i18n";
import { palettes, type Theme, type PaletteId } from "../appearance";
export function ThemePicker({
  family,
  setFamily,
  mode,
  setMode,
  dark,
}: {
  family: PaletteId;
  setFamily: (id: PaletteId) => void;
  mode: Theme;
  setMode: (mode: Theme) => void;
  dark: boolean;
}) {
  return (
    <fieldset className="appearance-options studio-picker">
      <legend>{t("theme")}</legend>
      <div className="row wrap">
        {(
          [
            ["paper", t("light")],
            ["carbon", t("dark")],
            ["system", t("system")],
          ] as const
        ).map(([modeId, title]) => (
          <button key={modeId} aria-pressed={mode === modeId} onClick={() => setMode(modeId)}>
            {title}
          </button>
        ))}
      </div>
      <div className="palette-grid">
        {palettes.map((p) => {
          const [background, color] = dark ? p.dark : p.light;
          return (
            <button className="theme-chip" key={p.id} aria-pressed={family === p.id} onClick={() => setFamily(p.id)}>
              <span aria-hidden="true" data-family={p.id} style={{ background, color }}>
                {t("aa")}
                <span>▂▄▆█</span>
              </span>
              {p.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
