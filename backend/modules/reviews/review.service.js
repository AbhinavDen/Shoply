import { randomUUID } from 'node:crypto';
import { httpError } from '../../shared/errors.js';
import { getReviewPurchase } from '../orders/index.js';
import * as repository from './review.repository.js';

export const getReviewSummaries = repository.summaries;
export async function listReviews(productId, filters) {
  if (!await repository.visibleProduct(productId)) throw httpError(404, 'Product not found.');
  const [result, summary] = await Promise.all([repository.list({ productId, ...filters }), repository.summaries([productId])]);
  return { ...result, summary: summary[productId] || { count: 0, average: null } };
}
export async function eligibility(userId, productId) {
  const [purchase, review] = await Promise.all([getReviewPurchase(userId, productId), repository.ownReview(userId, productId)]);
  return { eligible: Boolean(purchase), review };
}
export async function createReview(userId, productId, input) {
  const purchase = await getReviewPurchase(userId, productId);
  if (!purchase) throw httpError(403, 'You can review this product after a purchased item has been delivered.');
  try {
    const id = randomUUID();
    await repository.insert(id, userId, productId, purchase.id, input);
    return { id };
  } catch (error) {
    if (error.code === '23505') throw httpError(409, 'You have already reviewed this product. Edit your existing review instead.');
    throw error;
  }
}
export async function changeReview(action, userId, id, input) {
  const result = await repository[action](userId, id, input);
  if (!result.rowCount) throw httpError(404, 'Review not found.');
  return { productId: result.rows[0].product_id };
}
export const listOwnReviews = (userId, filters) => repository.list({ userId, ...filters });
export const listAdminReviews = (filters) => repository.list({ admin: true, ...filters });
export async function moderateReview(id, adminId, input) {
  const result = await repository.moderate(id, adminId, input);
  if (!result.rowCount) throw httpError(404, 'Review not found.');
  return { productId: result.rows[0].product_id };
}
