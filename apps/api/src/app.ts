import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { randomUUID } from "node:crypto";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { logger } from "./infrastructure/logger.js";
import apiRouter from "./routes/index.js";
import notFoundHandler from "./common/middleware/not-found.js";
import errorHandler from "./common/middleware/error-handler.js";

/**
 * Builds the Express app. Kept separate from server.ts so tests can
 * create the app without opening a network port.
 */
export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  if (env.TRUST_PROXY) app.set("trust proxy", 1);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = req.headers["x-request-id"];
        const requestId = typeof id === "string" && id.length <= 100 ? id : randomUUID();
        res.setHeader("x-request-id", requestId);
        return requestId;
      },
      // Log method/url/status only; never bodies.
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(",").map((origin) => origin.trim()),
      credentials: true,
      allowedHeaders: ["content-type", "authorization", "x-nexora-client", "x-request-id", "x-workspace-id"],
    }),
  );
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  app.use("/api/v1", apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
