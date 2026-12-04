// Dev servers commonly print their local address with ANSI styling.
export function localWebAddress(line: string): string | null {
  const text = line
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'\\]+/gi)) {
    try {
      const url = new URL(match[0].replace(/[),.;]+$/, ""));
      if (url.username || url.password) continue;
      if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1";
      if (url.hostname === "[::]") url.hostname = "[::1]";
      if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return url.href;
    } catch {
      // A log line may contain an incomplete or malformed address.
    }
  }
  return null;
}
