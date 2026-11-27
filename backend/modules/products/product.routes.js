import { Router } from "express";
import * as controller from "./product.controller.js";

export const productRoutes = Router();
productRoutes.get("/", controller.list);
productRoutes.get("/:id", controller.details);

export const categoryRoutes = Router();
categoryRoutes.get("/", controller.categories);
