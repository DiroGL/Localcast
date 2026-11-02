export const number = (value: number) => new Intl.NumberFormat('es-ES').format(value);
export function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
export function displayGroup(value: string) {
  return value.replace(
    /\b\p{L}+/gu,
    (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
  );
}
export function folderLabel(value: string) {
  return displayGroup(
    value.replace(/^(?:SERIES|CINE|PEL[IÍ]CULAS)\s+/i, '') || value || 'Sin grupo',
  );
}
