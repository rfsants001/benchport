import { t } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { frame } from "../ascii";
import { LanguagePicker } from "./LanguagePicker";
import type { Page } from "./Navigation";

function Illustration({ step, still }: { step: number; still: boolean }) {
  const host = useRef<HTMLPreElement>(null);
  const elapsed = useRef(0);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    node.textContent = frame(step, elapsed.current / 1000);
    if (still) return;
    let loop = 0,
      last = performance.now();
    const draw = (t: number) => {
      if (t - last >= 65) {
        elapsed.current += Math.min(t - last, 100);
        node.textContent = frame(step, elapsed.current / 1000);
        last = t;
      }
      loop = requestAnimationFrame(draw);
    };
    loop = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(loop);
  }, [step, still]);
  return (
    <div className="tour-art" aria-hidden="true">
      <div className="tour-index">B / 0{step + 1}</div>
      <pre ref={host} />
      <div className="tour-wave">
        {Array.from({ length: 40 }, (_, i) => (
          <i
            key={i}
            style={{
              height: Math.round(25 + 60 * Math.sin(i * 0.31 + step) ** 2) + "%",
              animationDelay: -i * 0.1 + "s",
            }}
          />
        ))}
      </div>
    </div>
  );
}
export function Opening({
  reduceMotion,
  onClose,
  onVisit,
}: {
  reduceMotion: boolean;
  onClose: () => void;
  onVisit: (p: Page) => void;
}) {
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const next = useRef<HTMLButtonElement>(null);
  const tour = [
    [t("yourDesktopReadyInOneGo"), t("startWithTheToolsYouAlreadyUse"), t("openLibrary"), "projects"],
    [t("oneSessionOneRoutine"), t("combineAppsFilesLinksAndServicesReview"), t("openSessions"), "sessions"],
    [t("seeWhatSRunning"), t("compareCpuAndRamByProjectApp"), t("openMonitor"), "monitor"],
    [t("makeItYours"), t("chooseYourColorsTextSizeAndMotion"), t("preferences"), "appearance"],
  ] as const;
  const [title, body, action, page] = tour[step];
  useEffect(() => {
    next.current?.focus({ preventScroll: true });
  }, [step]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <main className="opening">
      <article className="opening-stage" data-paused={paused || reduceMotion}>
        <header>
          <strong>{t("benchportLabelAlt")}</strong>
          <LanguagePicker />
          <button onClick={onClose}>
            {t("skipIntro") + " "}
            <kbd>{t("esc")}</kbd>
          </button>
        </header>
        <div className="tour-body">
          <Illustration step={step} still={paused || reduceMotion} />
          <section key={step} className="tour-copy" aria-live="polite" aria-atomic="true">
            <div className="tour-progress mono">
              <span>
                0{step + 1} / 0{tour.length}
              </span>
              {tour.map((row, i) => (
                <i key={row[3]} data-lit={i <= step} />
              ))}
            </div>
            <h1>{title}</h1>
            <p>{body}</p>
            <button className="tour-shortcut" onClick={() => onVisit(page)}>
              {action} ↗
            </button>
          </section>
        </div>
        <footer>
          {!reduceMotion && (
            <button aria-pressed={paused} onClick={() => setPaused(!paused)}>
              {paused ? t("resumeAnimation") : t("pauseAnimation")}
            </button>
          )}
          <div className="row">
            <button disabled={!step} onClick={() => setStep(step - 1)}>
              {t("back")}
            </button>
            <button
              ref={next}
              className="primary"
              onClick={() => (step === tour.length - 1 ? onClose() : setStep(step + 1))}
            >
              {step === tour.length - 1 ? t("openWorkspace") : t("next")}
            </button>
          </div>
        </footer>
      </article>
    </main>
  );
}
