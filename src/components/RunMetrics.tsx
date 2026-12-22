import { t } from "../i18n";
import type { Sample } from "../api";

export const SAMPLE_COUNT = 36;
const MIB = 1024 ** 2;
const SEGMENTS = 12;

function Plot({
  label,
  interval,
  unit,
  values,
  max,
  live,
  paused,
}: {
  label: string;
  interval: number;
  unit: string;
  values: (number | null | undefined)[];
  max: number;
  live: boolean;
  paused?: boolean;
}) {
  const current = live ? values[values.length - 1] : null;
  const value = current == null ? "—" : current.toFixed(unit === "%" ? 1 : 0) + (unit === "%" ? "%" : " " + unit);
  const gaps = values.filter((v) => v === null).length;
  return (
    <div className={"run-plot " + label.toLowerCase()}>
      <div className="run-plot-heading">
        <span>{label}</span>
        <small title={t("scaleCeiling")}>
          ↑ {max} {unit}
        </small>
        <strong>{value}</strong>
      </div>
      <div className="run-plot-grid" aria-hidden="true">
        {Array.from({ length: SAMPLE_COUNT }, (_, index) => {
          const reading = values[index - (SAMPLE_COUNT - values.length)];
          const level = reading == null ? 0 : Math.min(SEGMENTS, Math.ceil((reading * SEGMENTS) / max));
          // Reveal a fixed grid instead of stretching each pixel or changing layout on every sample.
          const fill = reading === null ? "100%" : reading === 0 ? "2px" : (level * 100) / SEGMENTS + "%";
          return (
            <div
              key={index}
              className={"run-plot-column" + (reading === null ? " gap" : reading === 0 ? " zero" : "")}
              style={{ clipPath: `inset(calc(100% - ${fill}) 0 0)` }}
            />
          );
        })}
      </div>
      <div className="run-plot-axis">
        <span>{interval === 1000 ? t("35S") : t("70Seconds")}</span>
        <span>
          {t("peak")}{" "}
          {values.some((v) => v != null)
            ? Math.max(...values.map((v) => v ?? 0)).toFixed(unit === "%" ? 1 : 0) + " " + unit
            : "—"}
          {gaps ? " / " + gaps + " " + t("gapCount") : ""}
        </span>
        <span>{live && !paused ? t("now") : t("last")}</span>
      </div>
    </div>
  );
}

export function RunMetrics({
  samples,
  interval = 1000,
  live,
  paused,
}: {
  paused?: boolean;
  samples: { at: number; value: Sample | null }[];
  interval?: number;
  live: boolean;
}) {
  const end = samples[samples.length - 1]?.at;
  const slots: (Sample | null | undefined)[] = Array(SAMPLE_COUNT).fill(undefined);
  if (end) {
    const start = end - (SAMPLE_COUNT - 1) * interval;
    slots.fill(null, Math.max(0, Math.round((samples[0].at - start) / interval)));
    for (const point of samples) {
      const index = Math.round((point.at - start) / interval);
      if (index >= 0) slots[index] = point.value;
    }
  }
  const cpu = slots.map((x) => (x ? x.cpu_percent : x));
  const ram = slots.map((x) => (x ? x.mem_bytes / MIB : x));
  const cpuMax = Math.max(100, Math.ceil(Math.max(0, ...cpu.map((value) => value ?? 0)) / 100) * 100);
  const ramMax = 2 ** Math.ceil(Math.log2(Math.max(64, ...ram.map((value) => value ?? 0))));
  return (
    <section className="run-metrics mono" aria-label={t("processTreeMetrics")}>
      <Plot interval={interval} label={t("cpu")} unit="%" values={cpu} max={cpuMax} live={live} paused={paused} />
      <Plot interval={interval} label={t("ram")} unit="MiB" values={ram} max={ramMax} live={live} paused={paused} />
    </section>
  );
}
