import { diagnostic, t } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import { onOutput, replayOutput, resizeRun, sendInput, type OutputEvent } from "../api";

interface Props {
  runId: string;
  label: string;
  interactive: boolean;
  onOutputEvent: (event: OutputEvent) => void;
  onOutputGap: () => void;
}

export function TerminalView({ runId, label, interactive, onOutputEvent, onOutputGap }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal>();
  const searchRef = useRef<SearchAddon>();
  const inputEnabled = useRef(interactive);
  const outputHandlers = useRef({ onOutputEvent, onOutputGap });
  useEffect(() => {
    outputHandlers.current = { onOutputEvent, onOutputGap };
  }, [onOutputEvent, onOutputGap]);
  const [query, setQuery] = useState("");
  const [match, setMatch] = useState<boolean>();
  const [following, setFollowing] = useState(true);
  const [outputError, setOutputError] = useState("");
  const [gap, setGap] = useState(false);

  useEffect(() => {
    inputEnabled.current = interactive;
  }, [interactive]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      convertEol: true,
      fontFamily: '"Adwaita Mono", ui-monospace, monospace',
      fontSize: 13,
      scrollback: 5000,
    });
    terminalRef.current = term;
    const fit = new FitAddon();
    const search = new SearchAddon();
    searchRef.current = search;
    term.loadAddon(fit);
    term.loadAddon(search);
    term.open(host);
    const updateTheme = () => {
      const style = getComputedStyle(document.documentElement);
      term.options.fontFamily = style.getPropertyValue("--mono").trim();
      term.options.fontSize = document.documentElement.dataset.large === "true" ? 16 : 13;
      term.options.theme = {
        background: style.getPropertyValue("--term-bg").trim(),
        foreground: style.getPropertyValue("--term-text").trim(),
      };
    };
    updateTheme();
    const theme = new MutationObserver(updateTheme);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-family", "data-large"],
    });

    const resize = new ResizeObserver(() => {
      if (!host.clientWidth || !host.clientHeight) return;
      fit.fit();
      void resizeRun(runId, term.rows, term.cols).catch(() => {});
    });
    resize.observe(host);
    const input = term.onData((data) => {
      if (inputEnabled.current) void sendInput(runId, data).catch((cause) => setOutputError(diagnostic(cause)));
    });
    const syncScroll = () => setFollowing(term.buffer.active.viewportY === term.buffer.active.baseY);
    const scroll = term.onScroll(syncScroll);

    let disposed = false;
    let loading = true;
    let cursor = 0;
    let unsubscribe: (() => void) | undefined;
    const pending: OutputEvent[] = [];
    function write(event: OutputEvent) {
      if (event.seq <= cursor) return;
      cursor = event.seq;
      outputHandlers.current.onOutputEvent(event);
      term.write(event.text, syncScroll);
    }
    async function connect() {
      try {
        const stop = await onOutput((payload) => {
          if (disposed || payload.run_id !== runId) return;
          if (loading) pending.push(payload.event);
          else write(payload.event);
        });
        if (disposed) return stop();
        unsubscribe = stop;
        const replay = await replayOutput(runId);
        if (disposed) return;
        if (replay) {
          const [events, truncated] = replay;
          setGap(truncated);
          if (truncated) outputHandlers.current.onOutputGap();
          pending.push(...events);
        }
      } catch (cause) {
        if (!disposed) setOutputError(diagnostic(cause));
      }
      if (disposed) return;
      pending.sort((left, right) => left.seq - right.seq).forEach(write);
      pending.length = 0;
      loading = false;
    }
    void connect();

    return () => {
      disposed = true;
      unsubscribe?.();
      theme.disconnect();
      resize.disconnect();
      input.dispose();
      scroll.dispose();
      terminalRef.current = undefined;
      searchRef.current = undefined;
      term.dispose();
    };
  }, [runId]);

  function find(text: string) {
    setQuery(text);
    if (!text) {
      searchRef.current?.clearDecorations();
      terminalRef.current?.clearSelection();
      setMatch(undefined);
      return;
    }
    setMatch(searchRef.current?.findNext(text));
  }

  return (
    <div className="terminal-chassis">
      <form
        className="terminal-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          find(query);
        }}
      >
        <strong>{t("terminal")}</strong>
        <input
          type="search"
          aria-label={t("findIn") + " " + label + " " + t("terminalOutput")}
          placeholder={t("findInOutput")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button disabled={!query}>{t("findNext")}</button>
      </form>
      {(outputError || gap) && (
        <p className="terminal-note" role="status">
          {outputError || t("earlierOutputHasExpiredFromTheScrollback")}
        </p>
      )}
      <div className="terminal-host" ref={hostRef} role="group" aria-label={label + " " + t("terminal")} />
      <div className="terminal-toolbar terminal-footer">
        <span>{match === false ? t("noMatch") : following ? t("followingOutput") : t("scrollPaused")}</span>
        <button
          onClick={() => {
            terminalRef.current?.scrollToBottom();
            setMatch(undefined);
          }}
        >
          {t("jumpToLatest")}
        </button>
      </div>
    </div>
  );
}
