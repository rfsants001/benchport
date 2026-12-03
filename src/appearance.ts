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

export function readableAccent(accent: Accent, custom: string, theme: "paper" | "carbon") {
  if (accent === "default") return undefined;
  const base = channels(accent === "custom" ? custom : colors[accent]);
  const surface = luminance(channels(theme === "paper" ? "#f8f1e2" : "#222128"));
  const target = theme === "paper" ? 0 : 255;
  let rgb = base;
  for (let step = 1; step <= 40 && contrast(luminance(rgb), surface) < 4.5; step++) {
    rgb = base.map((value) => Math.round(value + (target - value) * step / 40));
  }
  return "#" + rgb.map((value) => value.toString(16).padStart(2, "0")).join("");
}
