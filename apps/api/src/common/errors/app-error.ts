export type AppErrorDetail = {
  field: string;
  message: string;
};

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: AppErrorDetail[];

  constructor(
    message: string,
    statusCode: number,
    options: { code?: string; details?: AppErrorDetail[] } = {},
  ) {
    super(message);

    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = options.code ?? defaultCode(statusCode);

    if (options.details !== undefined) {
      this.details = options.details;
    }
  }

  static badRequest(message: string, details?: AppErrorDetail[]) {
    return new AppError(message, 400, details ? { details } : {});
  }
  static unauthorized(message = "Authentication required") {
    return new AppError(message, 401);
  }
  static notFound(what = "Resource") {
    return new AppError(`${what} not found`, 404);
  }
  static conflict(message: string, code?: string) {
    return new AppError(message, 409, code ? { code } : {});
  }
  static unprocessable(message: string, details?: AppErrorDetail[]) {
    return new AppError(message, 422, details ? { details } : {});
  }
}

function defaultCode(status: number): string {
  switch (status) {
    case 400:
      return "BAD_REQUEST";
    case 401:
      return "UNAUTHORIZED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 422:
      return "UNPROCESSABLE";
    case 429:
      return "RATE_LIMITED";
    default:
      return status >= 500 ? "INTERNAL_ERROR" : "ERROR";
  }
}
