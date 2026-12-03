import * as repository from "./product.repository.js";
import { image, category } from "./product.mapper.js";
import { httpError } from "../../shared/errors.js";
import { pool } from "../../db/db.js";
import { getReviewSummaries } from '../reviews/index.js';

export async function getProducts(filters) {
  const { items, total } = await repository.listProducts(filters);
  const ratings = await getReviewSummaries(items.map((item) => item.id));
  return {
    items: items.map((row) => ({
      id: row.id,
      reviewSummary: ratings[row.id] || { count: 0, average: null },
      slug: row.slug,
      name: row.name,
      category: category(row),
      priceMinor: row.price_minor,
      hasPriceRange: row.max_price_minor !== row.price_minor,
      currency: "SEK",
      inStock: row.in_stock,
      image: image(row),
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit),
    },
  };
}

export async function getProduct(id, admin = false) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const run = (sql, params) => client.query(sql, params);
    const product = await repository.findProduct(id, admin, run);
    if (!product) throw httpError(404, "Product not found.");
    const variants = await repository.findVariants(id, admin, run);
    const images = await repository.findImages(id, admin, run);
    const options = await repository.findOptions(id, run);
    const ratings = await getReviewSummaries([id], run);
    const result = {
      product: {
        id: product.id,
        reviewSummary: ratings[id] || { count: 0, average: null },
        slug: product.slug,
        name: product.name,
        description: product.description,
        specifications: product.specifications,
        options,
        ...(admin && {
          categoryId: product.category_id,
          status: product.status,
          version: product.version,
        }),
        category: category(product),
        images: images.map((row) => ({
          ...image(row),
          ...(admin && {
            id: row.id,
            storageKey: row.storage_key,
            variantId: row.variant_id,
          }),
        })),
        variants: variants.map((row) => ({
          id: row.id,
          sku: row.sku,
          optionValueIds: row.option_value_ids,
          priceMinor: row.price_minor,
          currency: "SEK",
          inStock: row.in_stock,
          active: row.active,
          ...(admin && { quantity: row.quantity }),
        })),
      },
    };
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export const getCategories = async () => ({
  items: await repository.listCategories(),
});

export async function getCartVariant(client, id) {
  return repository.findCartVariant(client, id);
}

export async function lockCheckoutVariants(client, variantIds) {
  await repository.lockCheckoutVariants(client, variantIds);
}

// Caller owns the transaction and must hold the checkout locks for these variants.
export async function reserveStock(client, items) {
  const sortedItems = [...items].sort((a, b) => a.variantId.localeCompare(b.variantId));
  for (const item of sortedItems) {
    const updated = await repository.decrementStock(client, item.variantId, item.quantity);
    if (updated === 0) {
      throw httpError(409, 'Some items are no longer available in the requested quantity. Update your cart before continuing.', undefined, {
        unavailableItems: [{ itemId: item.id, name: item.name }],
      });
    }
  }
}

// Caller owns the transaction; restoration takes the same locks as checkout.
export async function restoreStock(client, items) {
  if (items.some((item) => !item.variantId)) {
    throw httpError(409, 'Stock could not be restored because an ordered variant was deleted.');
  }
  const sortedItems = [...items].sort((a, b) => a.variantId.localeCompare(b.variantId));
  if (sortedItems.length > 0) {
    await repository.lockCheckoutVariants(client, sortedItems.map((item) => item.variantId));
  }
  for (const item of sortedItems) {
    const updated = await repository.incrementStock(client, item.variantId, item.quantity);
    if (updated === 0) {
      throw httpError(409, 'Stock could not be restored because an inventory record is missing.');
    }
  }
}

export async function getOrderItemImages(variantIds) {
  if (!variantIds.length) return [];
  const rows = await repository.findOrderItemImages(variantIds);
  return rows.map((row) => ({ variantId: row.variant_id, image: image(row) }));
}
