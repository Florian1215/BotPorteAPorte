/** "mai 2026": the date of a voter list (LEC), from its file name (YYYY-MM-DD) or its import. */
export const lecDate = (isoDate: string) => {
  const [y, m] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
};

/** "15 novembre 2025": the day a voter list was imported. */
export const importDate = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** "sam. 6 déc.": end of a temporary access (the day only, not the hour). */
export const accessEnd = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });

/** Today as YYYY-MM-DD (local), for <input type="date">. */
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** "6 déc." / "6 déc. 2027" (the year only when it isn't this one). */
function day(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: y === new Date().getFullYear() ? undefined : "numeric" });
}

export function period(access: { starts_on: string; ends_on: string }) {
  return access.starts_on === access.ends_on ? `le ${day(access.starts_on)}` : `du ${day(access.starts_on)} au ${day(access.ends_on)}`;
}

/** "jeu. 10 déc.": a day given as YYYY-MM-DD (e.g. the last day of a temporary access). */
export function lastDay(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
}

/** Lower case, without accents: "Zürich" matches "zurich" (searches). */
export const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Every word of `query` is in `text` (accents and case ignored). */
export const matchesQuery = (text: string, query: string) => {
  const haystack = fold(text);
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
};
