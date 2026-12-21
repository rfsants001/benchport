export type Accent = "default" | "cobalt" | "berry" | "custom";

const colors = { cobalt: "#4b77c1", berry: "#b45e88" };

function channels(hex: string) {
  return [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
}

function luminance(rgb: number[]) {
  const [red, green, blue] = rgb.map((value) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function contrast(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function readableAccent(accent: Accent, custom: string, theme: "paper" | "carbon", surfaceColor: string) {
  if (accent === "default") return undefined;
  const base = channels(accent === "custom" ? custom : colors[accent]);
  const surface = luminance(channels(surfaceColor));
  const target = theme === "paper" ? 0 : 255;
  let rgb = base;
  for (let step = 1; step <= 40 && contrast(luminance(rgb), surface) < 4.5; step++) {
    rgb = base.map((value) => Math.round(value + ((target - value) * step) / 40));
  }
  return "#" + rgb.map((value) => value.toString(16).padStart(2, "0")).join("");
}

export const palettes = [
  { id: "classic", label: "Classic", dark: ["#222128", "#ffac73"], light: ["#f8f1e2", "#903d24"] },
  { id: "phosphor", label: "Phosphor", dark: ["#10221c", "#7bfa9b"], light: ["#edf7ee", "#126237"] },
  { id: "lagoon", label: "Lagoon", dark: ["#112637", "#61dcfa"], light: ["#eff8ff", "#005d8a"] },
  { id: "orchid", label: "Orchid", dark: ["#2d203b", "#d4a3ff"], light: ["#fbf5ff", "#78359d"] },
  { id: "arcade", label: "Arcade", dark: ["#351d25", "#ff8092"], light: ["#fff4df", "#a02049"] },
] as const;
export type PaletteId = (typeof palettes)[number]["id"];
export type Theme = "paper" | "carbon" | "system";
export function initialPalette(): PaletteId {
  return palettes.find((p) => p.id === localStorage.getItem("benchport.palette"))?.id ?? "classic";
}
