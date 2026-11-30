/** `value` as a search compares it: lower case, with accents dropped ("Cafe" with an accent matches "cafe"). */
export function normalizeForSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
