import { t } from "../i18n";
import { useRef, useState } from "react";

interface Question {
  title: string;
  lines: string[];
  accept: string;
  alternate?: string;
  danger?: boolean;
  sensitive?: boolean;
}

export function useDecision() {
  const [current, setCurrent] = useState<Question>();
  const [masked, setMasked] = useState(false);
  const resolve = useRef<(choice: string) => void>();
  function ask(question: Question) {
    if (resolve.current) return Promise.resolve("cancel");
    return new Promise<string>((done) => {
      resolve.current = done;
      setMasked(Boolean(question.sensitive && document.querySelector('.app[data-presenting="true"]')));
      setCurrent(question);
    });
  }
  function finish(value: string) {
    const done = resolve.current;
    resolve.current = undefined;
    setCurrent(undefined);
    done?.(value);
  }
  const dialog = current && (
    <dialog
      className="decision import-dialog"
      aria-labelledby="question-title"
      ref={(node) => {
        if (node && !node.open) node.showModal();
      }}
      onCancel={(event) => {
        event.preventDefault();
        finish("cancel");
      }}
    >
      <h2 id="question-title">{current.title}</h2>
      {masked ? (
        <p>
          {t("presentationModeIsOn") + " "}
          <button onClick={() => setMasked(false)}>{t("revealDetailsForReview")}</button>
        </p>
      ) : (
        current.lines.map((line, index) => <p key={index}>{line}</p>)
      )}
      <div className="row wrap import-actions">
        <button autoFocus onClick={() => finish("cancel")}>
          {t("cancel")}
        </button>
        {!masked && current.alternate && (
          <button className="primary" onClick={() => finish("alternate")}>
            {current.alternate}
          </button>
        )}
        <button disabled={masked} className={current.danger ? "danger" : "primary"} onClick={() => finish("accept")}>
          {current.accept}
        </button>
      </div>
    </dialog>
  );
  return { ask, dialog };
}
