import * as service from './checkout.service.js';
import { validateCheckoutPreview } from './checkout.validation.js';

export async function preview(req, res) {
  const input = validateCheckoutPreview(req.body);
  res.json(await service.previewCheckout(req.auth.user.id, input));
}
