/**
 * A person's initials for their round icon: first name then last name ("FG"); the first name's alone without a
 * last name; else the first letter of `fallback` (email or a full name, split on spaces).
 */
export function initialsOf(person: { first_name?: string | null; last_name?: string | null }, fallback = ""): string {
  const fromNames = [person.first_name, person.last_name].map((part) => part?.trim().charAt(0) ?? "").join("");
  if (fromNames) return fromNames.toUpperCase();
  return initialsOfName(fallback);
}

/** Initials of a full name ("Camille Martin" → "CM"); one letter for a single word or an email. */
export function initialsOfName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1 || name.includes("@")) return words[0].charAt(0).toUpperCase();
  return (words[0].charAt(0) + words[words.length - 1].charAt(0)).toUpperCase();
}
