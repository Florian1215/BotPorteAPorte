/** "mai 2026": the date of a voter list (LEC), from its file name (YYYY-MM-DD) or its import. */
export const lecDate = (isoDate: string) => {
  const [y, m] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
};

/** "15 novembre 2025": the day a voter list was imported. */
export const importDate = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
