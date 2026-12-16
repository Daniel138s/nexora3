import type { RequestHandler } from "express";
import { AppError } from "../../common/errors/app-error.js";
import { prisma } from "../../infrastructure/prisma.js";

/** Admin access is checked against the database on every request so role changes take effect immediately. */
export const requireAdmin: RequestHandler = async (req, _res, next) => {
  const userId = req.user?.id;
  if (!userId) {
    next(AppError.unauthorized());
    return;
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
  if (!user || user.status !== "active") {
    next(AppError.unauthorized("Account is not available"));
    return;
  }
  if (user.role !== "admin") {
    next(new AppError("Administrator access required", 403, { code: "ADMIN_REQUIRED" }));
    return;
  }
  next();
};
