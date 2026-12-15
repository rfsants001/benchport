export function readIds(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem("benchport." + key) ?? "[]");
    return Array.isArray(ids) ? ids.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}
