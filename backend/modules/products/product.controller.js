import * as service from "./product.service.js";
import { validateId, validateList } from "./product.validation.js";

export async function list(req, res) {
  res.json(await service.getProducts(validateList(req.query)));
}
export async function details(req, res) {
  res.json(await service.getProduct(validateId(req.params.id)));
}
export async function categories(_req, res) {
  res.json(await service.getCategories());
}
