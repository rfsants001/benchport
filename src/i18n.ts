import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import en from "./locales/en.json";
import pt from "./locales/pt-BR.json";

type Language = "en" | "pt-BR";
type Key = keyof typeof en;
const catalogs: Record<Language, Record<Key, string>> = { en, "pt-BR": pt };
const saved = localStorage.getItem("benchport.language");
let current: Language =
  saved === "pt-BR" || saved === "en" ? saved : navigator.language.startsWith("pt") ? "pt-BR" : "en";
const listeners = new Set<() => void>();
export const language = () => current;
export const t = (key: Key) => catalogs[current][key];
// Only translate known application messages. Never rewrite a user path,
// command line, terminal output or third-party diagnostic.
const incoming = new Map(Object.entries(en).map(([key, value]) => [value, key as Key]));
export function diagnostic(value: unknown) {
  const original = String(value);
  const key = incoming.get(original);
  return key ? t(key) : original;
}
export function statusLabel(value: string) {
  if (incoming.has(value)) return diagnostic(value);
  const key = value === "unknown" ? "unknownState" : value;
  return Object.hasOwnProperty.call(en, key) ? t(key as Key) : value;
}
export function setLanguage(next: Language) {
  current = next;
  localStorage.setItem("benchport.language", next);
  for (const notify of listeners) notify();
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
export function useLanguage() {
  const locale = useSyncExternalStore(subscribe, language);
  useEffect(() => {
    document.documentElement.lang = locale;
    void invoke("set_language", { language: locale }).catch(() => {
      /* A tray is optional on Linux. */
    });
  }, [locale]);
  return locale;
}
