/** Role codes (SYSTEM_ADMIN) read as plain words (System admin); long lists are shortened. */
export function roleLabel(code: string) {
  const words = code.toLowerCase().split("_").filter(Boolean).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function rolesSummary(roles?: string[]) {
  const names = (roles || []).map(roleLabel).filter(Boolean);
  if (names.length === 0) return "Clinical operations";
  if (names.length <= 3) return names.join(" · ");
  return `${names.slice(0, 3).join(" · ")} and ${names.length - 3} more roles`;
}
