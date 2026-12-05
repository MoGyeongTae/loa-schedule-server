import { Router } from "express";
import { supabase } from "../supabase";
import {
  INTERNAL_ERROR_MESSAGE,
  logServerError,
} from "../util/http/serverError";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  const { error } = await supabase
    .from("schedule_events")
    .select("id")
    .limit(1);

  if (error) {
    logServerError(res, error);
    res.status(500).json({ ok: false, error: INTERNAL_ERROR_MESSAGE });
    return;
  }

  res.json({ ok: true, project: "loa-schedule" });
});
