import type { CookieOptions, Request, RequestHandler, Response } from "express";
import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app-error.js";
import { created, noContent, ok } from "../../common/http/response.js";
import { parse } from "../../common/http/parse.js";
import { requireUserId } from "../../common/http/auth-user.js";
import * as authService from "./auth.service.js";
import * as authSecurityService from "./auth-security.service.js";
import {
  changePasswordSchema,
  deleteAccountSchema,
  loginSchema,
  registerSchema,
  requestPasswordResetSchema,
  resetPasswordSchema,
  sessionFamilyIdSchema,
  verifyEmailSchema,
} from "./auth.schema.js";

const REFRESH_COOKIE = "nexora_rt";

const baseCookie: CookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "strict",
  // The cookie is only ever sent to the auth endpoints.
  path: "/api/v1/auth",
};

function setRefreshCookie(res: Response, session: authService.Session) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    ...baseCookie,
    expires: session.refreshExpiresAt,
  });
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, baseCookie);
}

function sessionBody(session: authService.Session) {
  return { user: session.user, accessToken: session.accessToken };
}

const userAgentOf = (req: Request) => req.get("user-agent");
const refreshTokenOf = (req: Request): string | undefined => req.cookies?.[REFRESH_COOKIE];

export const register: RequestHandler = async (req, res) => {
  const result = await authService.register(parse(registerSchema, req.body), userAgentOf(req));
  if (!result.session) {
    created(res, { user: result.user, verificationRequired: result.verificationRequired });
    return;
  }
  setRefreshCookie(res, result.session);
  created(res, sessionBody(result.session));
};

export const login: RequestHandler = async (req, res) => {
  const session = await authService.login(parse(loginSchema, req.body), userAgentOf(req));
  setRefreshCookie(res, session);
  ok(res, sessionBody(session));
};

export const refresh: RequestHandler = async (req, res) => {
  try {
    const session = await authService.refresh(refreshTokenOf(req), userAgentOf(req));
    setRefreshCookie(res, session);
    ok(res, sessionBody(session));
  } catch (error) {
    // Clear stale cookies only for an explicit authentication failure. A transient
    // database/provider/network error must not silently sign a valid user out.
    if (error instanceof AppError && (error.statusCode === 401 || error.code === "EMAIL_NOT_VERIFIED" || error.code === "ACCOUNT_SUSPENDED")) clearRefreshCookie(res);
    throw error;
  }
};

export const logout: RequestHandler = async (req, res) => {
  await authService.logout(refreshTokenOf(req));
  clearRefreshCookie(res);
  noContent(res);
};

export const logoutAll: RequestHandler = async (req, res) => {
  await authService.logoutAll(requireUserId(req));
  clearRefreshCookie(res);
  noContent(res);
};

export const changePassword: RequestHandler = async (req, res) => {
  const input = parse(changePasswordSchema, req.body);
  const session = await authService.changePassword(
    requireUserId(req),
    input.currentPassword,
    input.newPassword,
    userAgentOf(req),
  );
  setRefreshCookie(res, session);
  ok(res, sessionBody(session));
};

export const deleteAccount: RequestHandler = async (req, res) => {
  const input = parse(deleteAccountSchema, req.body);
  await authService.deleteAccount(requireUserId(req), input.password);
  clearRefreshCookie(res);
  noContent(res);
};


export const requestPasswordReset: RequestHandler = async (req, res) => {
  const input = parse(requestPasswordResetSchema, req.body);
  ok(res, await authSecurityService.requestPasswordReset(input.email));
};

export const resetPassword: RequestHandler = async (req, res) => {
  const input = parse(resetPasswordSchema, req.body);
  await authSecurityService.resetPassword(input.token, input.newPassword);
  clearRefreshCookie(res);
  noContent(res);
};

export const verifyEmail: RequestHandler = async (req, res) => {
  const input = parse(verifyEmailSchema, req.body);
  await authSecurityService.verifyEmail(input.token);
  ok(res, { emailVerified: true });
};

export const resendEmailVerification: RequestHandler = async (req, res) => {
  const input = parse(requestPasswordResetSchema, req.body);
  ok(res, await authSecurityService.resendEmailVerification(input.email));
};

export const listSessions: RequestHandler = async (req, res) => {
  ok(res, await authSecurityService.listDeviceSessions(requireUserId(req), refreshTokenOf(req)));
};

export const revokeSession: RequestHandler = async (req, res) => {
  const { familyId } = parse(sessionFamilyIdSchema, req.params);
  const revokedCurrent = await authSecurityService.revokeDeviceSession(requireUserId(req), familyId, refreshTokenOf(req));
  if (revokedCurrent) clearRefreshCookie(res);
  noContent(res);
};
