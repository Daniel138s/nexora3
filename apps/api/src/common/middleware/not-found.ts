import type { RequestHandler } from "express";
import { AppError } from "../errors/app-error.js";

const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(AppError.notFound(`Route ${req.method} ${req.originalUrl}`));
};

export default notFoundHandler;
