export const CATALOG_CARD_MIN_WIDTH = 220;
export const CATALOG_CARD_GAP = 18;
const TARGET_PAGE_SIZE = 36;

export function catalogLayout(width: number, mobile = false) {
  const columns = mobile
    ? Math.max(1, Math.min(2, Math.floor((width + 10) / 140)))
    : Math.max(
        1,
        Math.min(
          100,
          Math.floor((width + CATALOG_CARD_GAP) / (CATALOG_CARD_MIN_WIDTH + CATALOG_CARD_GAP)),
        ),
      );
  // A page ends at a row boundary; only the last page may have fewer items.
  const pageSize = Math.max(columns, Math.floor(TARGET_PAGE_SIZE / columns) * columns);
  return { columns, pageSize };
}
