import { Router } from "express";
import * as controller from "./routine.controller.js";

const router = Router();

router.get("/", controller.list);
router.get("/occurrences", controller.listOccurrences);
router.post("/", controller.create);
router.patch("/:id", controller.update);
router.delete("/:id", controller.archive);
router.patch("/:id/occurrences/:occurrenceId", controller.updateOccurrence);

export default router;
