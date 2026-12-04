import type { Sample } from "../api";

export const SAMPLE_COUNT = 36;
const MIB = 1024 ** 2;
const SEGMENTS = 12;

function Plot({ label, unit, values, max, live }: {
  label: string;
  unit: string;
  values: (number | null)[];
  max: number;
  live: boolean;
}) {
  const current = live ? values[values.length - 1] : null;
  const value = current == null ? "—" : current.toFixed(unit === "%" ? 1 : 0) + (unit === "%" ? "%" : " " + unit);
  return (
    <div className={"run-plot " + label.toLowerCase()}>
      <div className="run-plot-heading">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      <div className="run-plot-grid" aria-hidden="true">
        {Array.from({ length: SAMPLE_COUNT }, (_, index) => {
          const reading = values[index - (SAMPLE_COUNT - values.length)];
          const level = reading == null ? 0 : Math.min(SEGMENTS, Math.ceil(reading * SEGMENTS / max));
          return <div key={index} className="run-plot-column"
            style={{ height: (level * 100 / SEGMENTS) + "%" }} />;
        })}
      </div>
      <div className="run-plot-axis" aria-hidden="true">
        <span>0</span>
        <span>{max}{unit === "%" ? "%" : " " + unit}</span>
      </div>
    </div>
  );
}

export function RunMetrics({ samples, live }: { samples: (Sample | null)[]; live: boolean }) {
  const cpu = samples.map((sample) => sample?.cpu_percent ?? null);
  const ram = samples.map((sample) => sample ? sample.mem_bytes / MIB : null);
  const cpuMax = Math.max(100, Math.ceil(Math.max(0, ...cpu.map((value) => value ?? 0)) / 100) * 100);
  const ramMax = 2 ** Math.ceil(Math.log2(Math.max(64, ...ram.map((value) => value ?? 0))));
  return (
    <section className="run-metrics mono" aria-label="Process tree metrics">
      <Plot label="CPU" unit="%" values={cpu} max={cpuMax} live={live} />
      <Plot label="RAM" unit="MiB" values={ram} max={ramMax} live={live} />
    </section>
  );
}
