import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { fold } from "../lib/format";

/** A value to sort a row by: numbers and dates (as numbers) compare as numbers, text alphabetically (accents folded). */
export type SortValue = number | string | null | undefined;

export type Sort<K extends string> = { key: K; desc: boolean } | null;

/**
 * Sorting of an admin table by one of its columns. The first click on a column sorts it the "interesting" way first
 * (the most at the top for numbers and dates, A → Z for text), the second click the other way, the third goes back
 * to the table's own order. Empty values always go last.
 */
export function useSort<T, K extends string>(rows: T[] | null | undefined, columns: Record<K, (row: T) => SortValue>) {
  const [sort, setSort] = useState<Sort<K>>(null);

  const sorted = useMemo(() => {
    if (!rows || !sort) return rows ?? null;
    const value = columns[sort.key];
    return [...rows].sort((a, b) => compare(value(a), value(b), sort.desc));
    // `columns` is a fresh object each render; what it reads is in `rows`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);

  /** Click on the header of `key`, whose values are numbers (most first) or text (A → Z first). */
  const toggle = (key: K, numeric: boolean) => setSort((current) => nextSort(current, key, numeric));

  return { sorted, sort, toggle };
}

/** The sort after a click on `key`: the interesting way first, then the other way, then none (the table's order). */
export function nextSort<K extends string>(current: Sort<K>, key: K, numeric: boolean): Sort<K> {
  if (current?.key !== key) return { key, desc: numeric };
  if (current.desc === numeric) return { key, desc: !numeric };
  return null;
}

function compare(a: SortValue, b: SortValue, desc: boolean): number {
  const emptyA = a === null || a === undefined || a === "";
  const emptyB = b === null || b === undefined || b === "";
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1; // empty last, either way
  const order =
    typeof a === "number" && typeof b === "number" ? a - b : fold(String(a)).localeCompare(fold(String(b)), "fr", { numeric: true });
  return desc ? -order : order;
}

/**
 * A clickable column header: its label, and an arrow for the sort (a faint double arrow on hover when it isn't the
 * sorted column). `className`: the table's own header classes (sticky, padding…); `align`: the column's alignment.
 */
export function SortHeader<K extends string>({
  label,
  column,
  numeric = false,
  sort,
  onSort,
  className = "",
  align = "left",
  title,
}: {
  label: ReactNode;
  column: K;
  numeric?: boolean;
  sort: Sort<K>;
  onSort: (key: K, numeric: boolean) => void;
  className?: string;
  align?: "left" | "right" | "center";
  title?: string;
}) {
  const active = sort?.key === column;
  const Arrow = !active ? ChevronsUpDown : sort.desc ? ArrowDown : ArrowUp;
  return (
    // The button fills the whole cell (the cell's padding moves into it): the hover covers the column's header, and
    // the arrow sits at its right edge. First / last cells keep the table's narrower outer padding.
    <th className={`${className} p-0!`} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"} title={title}>
      <button
        type="button"
        onClick={() => onSort(column, numeric)}
        className={`group/sort flex w-full items-center gap-1.5 px-3 py-2.5 font-semibold whitespace-nowrap hover:bg-zinc-200/60 hover:text-zinc-800 [:first-child>&]:pl-1 [:last-child>&]:pr-1 ${
          active ? "text-zinc-900" : ""
        }`}
      >
        <span className={`flex min-w-0 flex-1 ${align === "right" ? "justify-end" : align === "center" ? "justify-center" : ""}`}>
          {label}
        </span>
        <Arrow className={`size-3.5 shrink-0 ${active ? "" : "opacity-0 group-hover/sort:opacity-60"}`} strokeWidth={2.5} />
      </button>
    </th>
  );
}
