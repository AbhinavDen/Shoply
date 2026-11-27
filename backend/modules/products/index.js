export {
  productRoutes,
  categoryRoutes,
} from "./product.routes.js";
export { default as adminProductRoutes } from './admin-product.routes.js';
export { getAdminProductOverview } from './admin-product.service.js';
export { getCartVariant, lockCheckoutVariants, reserveStock, restoreStock, getOrderItemImages } from './product.service.js';
