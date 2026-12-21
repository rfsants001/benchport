import { t } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

interface OutputRow {
  key: string;
  runId: string;
  label: string;
  time: number;
  text: string;
}

export interface CombinedBuffer {
  rows: OutputRow[];
  discarded: boolean;
  partial: Map<string, OutputRow>;
}

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function CombinedOutput({ buffer, visible }: { buffer: RefObject<CombinedBuffer>; visible: boolean }) {
  const [snapshot, setSnapshot] = useState<Pick<CombinedBuffer, "rows" | "discarded">>({ rows: [], discarded: false });
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const [following, setFollowing] = useState(true);
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!visible) return;
    let previousKey: string | undefined;
    let previousLength = -1;
    let discarded = false;
    let previousPartial = "";
    function refresh() {
      const contents = buffer.current;
      if (!contents) return;
      const key = contents.rows[contents.rows.length - 1]?.key;
      const partial = [...contents.partial.values()];
      const partialKey = partial.map((row) => row.key).join("|");
      if (
        previousKey === key &&
        previousLength === contents.rows.length &&
        discarded === contents.discarded &&
        previousPartial === partialKey
      )
        return;
      previousPartial = partialKey;
      previousKey = key;
      previousLength = contents.rows.length;
      discarded = contents.discarded;
      setSnapshot({ rows: [...contents.rows, ...partial].sort((a, b) => a.time - b.time), discarded });
    }
    refresh();
    const interval = window.setInterval(refresh, 250);
    return () => window.clearInterval(interval);
  }, [buffer, visible]);

  useLayoutEffect(() => {
    const host = viewport.current;
    if (host && visible && following) host.scrollTop = host.scrollHeight;
  }, [following, query, snapshot, source, visible]);

  const sources = new Map(snapshot.rows.map((row) => [row.runId, row.label]));
  const selectedSource = sources.has(source) ? source : "";
  const needle = query.trim().toLowerCase();
  const rows = snapshot.rows.filter(
    (row) => (!selectedSource || row.runId === selectedSource) && row.text.toLowerCase().includes(needle),
  );

  return (
    <section className="combined-output" hidden={!visible} aria-label={t("sessionOutput")}>
      <div className="terminal-toolbar">
        <strong>{t("sessionOutput")}</strong>
        <select
          aria-label={t("outputSource")}
          value={selectedSource}
          onChange={(event) => setSource(event.target.value)}
        >
          <option value="">{t("allRuns")}</option>
          {[...sources].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t("searchSessionOutput")}
          placeholder={t("searchOutput")}
        />
      </div>
      {snapshot.discarded && <p className="terminal-note">{t("earlierLinesHaveExpiredFromThisView")}</p>}
      <div
        className="combined-viewport"
        ref={viewport}
        role="region"
        tabIndex={0}
        aria-label={t("outputLines")}
        onScroll={() => {
          const host = viewport.current;
          if (host) setFollowing(host.scrollHeight - host.scrollTop - host.clientHeight <= 3);
        }}
      >
        {!rows.length && (
          <p className="terminal-note">{snapshot.rows.length ? t("noMatchingLines") : t("waitingForOutput")}</p>
        )}
        {rows.map((row) => (
          <div className="combined-line" key={row.key}>
            <span>{Number.isFinite(row.time) ? timeFormat.format(row.time) : "—"}</span>
            <span>{row.label}</span>
            <code>{row.text}</code>
          </div>
        ))}
      </div>
      <div className="terminal-toolbar terminal-footer">
        <span>{following ? t("followingOutput") : t("scrollPaused")}</span>
        <button
          onClick={() => {
            const host = viewport.current;
            if (host) host.scrollTop = host.scrollHeight;
            setFollowing(true);
          }}
        >
          {t("jumpToLatest")}
        </button>
      </div>
    </section>
  );
}
