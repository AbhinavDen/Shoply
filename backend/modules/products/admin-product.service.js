import * as repository from "./product.repository.js";
import { httpError } from "../../shared/errors.js";
import { pool } from "../../db/db.js";
import { randomUUID } from "node:crypto";
import { lockProduct, replaceProduct } from "./product.write.repository.js";
import { image, category } from "./product.mapper.js";
import { getProduct } from "./product.service.js";
import { readProductOverview } from './admin-product-overview.repository.js';

export async function getAdminProductOverview() {
  const data = await readProductOverview();
  return {
    total: data.total, active: data.active, draft: data.draft, archived: data.archived,
    categories: data.categories, lowStock: data.low_stock, outOfStock: data.out_of_stock,
    stockAlerts: data.items.map((item) => ({ productId: item.product_id, name: item.name, sku: item.sku, quantity: item.quantity })),
  };
}

export function getAdminProduct(id) {
  return getProduct(id, true);
}

export async function getAdminProducts(filters) {
  const { items, total } = await repository.listProducts(filters, {
    includeUnpublished: true,
  });

  return {
    items: items.map((row) => ({
      id: row.id,
      name: row.name,
      category: category(row),
      status: row.status,
      priceMinor: row.price_minor,
      hasPriceRange: row.max_price_minor !== row.price_minor,
      currency: "SEK",
      activeVariantCount: row.active_variant_count || 0,
      inStock: Boolean(row.in_stock),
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

export const getAdminCategories = async () => ({
  items: await repository.listCategories(true),
});

export async function createCategory(input) {
  try {
    return { category: await repository.insertCategory(randomUUID(), input) };
  } catch (error) {
    if (error.code === "23505")
      throw httpError(409, "A category with this name or slug already exists.");
    throw error;
  }
}

export async function saveProduct(product, existingId) {
  const id = existingId || randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (existingId) {
      const current = await lockProduct(client, id);
      if (!current) throw httpError(404, "Product not found.");
      if (current.version !== product.version)
        throw httpError(
          409,
          "This product changed. Reload before saving your edits.",
        );
    }
    await replaceProduct(client, id, product, !existingId);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505")
      throw httpError(
        409,
        "A slug, SKU, option name, value, or variant combination already exists.",
      );
    if (error.code === "23503")
      throw httpError(
        400,
        "Invalid category, option, variant, or image reference.",
      );
    if (error.code === "23514") throw httpError(400, error.message);
    throw error;
  } finally {
    client.release();
  }
  return getAdminProduct(id);
}
