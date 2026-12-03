import { useEffect, useRef, useState } from "react";
import carbonVideo from "../../Benchport-abertura.mp4";
import paperVideo from "../assets/opening-paper.mp4";
import carbonPoster from "../assets/opening-carbon.png";
import paperPoster from "../assets/opening-paper.png";

export function Opening({ theme, reduceMotion, onClose }: { theme: "carbon" | "paper"; reduceMotion: boolean; onClose: () => void }) {
  const [systemReduce, setSystemReduce] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [finished, setFinished] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const callback = useRef(onClose);
  useEffect(() => { callback.current = onClose; }, [onClose]);

  useEffect(() => {
    button.current?.focus();
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setSystemReduce(preference.matches);
    preference.addEventListener("change", update);
    const skip = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      callback.current();
    };
    window.addEventListener("keydown", skip);
    return () => {
      preference.removeEventListener("change", update);
      window.removeEventListener("keydown", skip);
    };
  }, []);

  const poster = theme === "carbon" ? carbonPoster : paperPoster;
  return (
    <main className="opening" aria-label="Benchport opening">
      <div className="opening-stage">
      {reduceMotion || systemReduce || finished ? (
        <img src={poster} alt="" />
      ) : (
        <video src={theme === "carbon" ? carbonVideo : paperVideo} poster={poster} autoPlay muted playsInline onEnded={() => setFinished(true)} onError={() => setFinished(true)} aria-hidden="true" />
      )}
      <button className="opening-enter" ref={button} onClick={onClose}>Open workspace</button>
      <button className="opening-skip" onClick={onClose}>Skip intro <kbd>Esc</kbd></button>
      </div>
    </main>
  );
}
