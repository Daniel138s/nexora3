import { Router } from "express";
import * as controller from "./workspace.controller.js";

const router = Router();

router.get("/", controller.list);
router.post("/", controller.create);
router.post("/invitations/accept", controller.acceptInvitation);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.deleteWorkspace);
router.get("/:id/members", controller.members);
router.get("/:id/invitations", controller.invitations);
router.post("/:id/invitations", controller.invite);
router.delete("/:id/invitations/:invitationId", controller.revokeInvitation);
router.patch("/:id/members/:memberId", controller.updateMember);
router.delete("/:id/members/:memberId", controller.removeMember);
router.post("/:id/transfer-ownership", controller.transferOwnership);
router.get("/:id/activity", controller.activity);
router.get("/:id/labels", controller.labels);
router.post("/:id/labels", controller.createLabel);
router.delete("/:id/labels/:labelId", controller.deleteLabel);

export default router;
