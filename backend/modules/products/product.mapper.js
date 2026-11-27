export function image(row) {
  return row.storage_key
    ? {
        url: `/images/${row.storage_key}`,
        alt: row.alt_text,
        width: row.width,
        height: row.height,
        ...(row.variant_id && { variantId: row.variant_id }),
      }
    : null;
}
export const category = (row) => ({
  name: row.category_name,
  slug: row.category_slug,
});

