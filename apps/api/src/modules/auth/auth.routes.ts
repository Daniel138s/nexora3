import { Router } from "express";
import { authAccountRateLimiter, authRateLimiter, emailActionRateLimiter, passwordResetRateLimiter } from "../../common/middleware/rate-limit.js";
import { requireClientHeader } from "../../common/middleware/require-client-header.js";
import { authenticate } from "./authenticate.js";
import * as controller from "./auth.controller.js";

const router = Router();

router.post("/register", authRateLimiter, authAccountRateLimiter, controller.register);
router.post("/login", authRateLimiter, authAccountRateLimiter, controller.login);
router.post("/password/forgot", authRateLimiter, passwordResetRateLimiter, controller.requestPasswordReset);
router.post("/password/reset", authRateLimiter, passwordResetRateLimiter, controller.resetPassword);
router.post("/email/verify", authRateLimiter, emailActionRateLimiter, controller.verifyEmail);

// Cookie-based endpoints: protected against CSRF by the custom header.
router.post("/refresh", authRateLimiter, requireClientHeader, controller.refresh);
router.post("/logout", requireClientHeader, controller.logout);

router.post("/logout-all", authenticate, controller.logoutAll);
router.post("/email/verification/resend", authRateLimiter, emailActionRateLimiter, controller.resendEmailVerification);
router.get("/sessions", authenticate, controller.listSessions);
router.delete("/sessions/:familyId", authenticate, controller.revokeSession);
router.post("/change-password", authenticate, authRateLimiter, controller.changePassword);
router.post("/delete-account", authenticate, authRateLimiter, controller.deleteAccount);

export default router;
