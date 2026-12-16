import type { Response } from "express";

export function ok<T>(res: Response, data: T, meta?: unknown, status = 200) {
  res.status(status).json({ success: true, data, ...(meta ? { meta } : {}) });
}

export function created<T>(res: Response, data: T) {
  ok(res, data, undefined, 201);
}

export function noContent(res: Response) {
  res.status(204).end();
}
