import "dotenv/config";
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import { authRouter } from "./api/auth";
import { docsRouter } from "./api/docs";
import { memoRouter } from "./api/memo";
import { scheduleRouter } from "./api/schedule";
import { requireAuth } from "./util/auth/requireAuth";
import { supabase } from "./supabase";

const app = express();
const port = Number(process.env.PORT) || 3000;

app.use(
  cors({
    origin: ["http://localhost:3000", "http://127.0.0.1:3000"],
  }),
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// API 문서(/docs)는 개발 환경에서만, 로그인 없이 열리도록 requireAuth 앞에 둔다.
if (process.env.NODE_ENV !== "production") {
  app.use("/docs", docsRouter);
}

app.use(requireAuth);
app.use("/api/auth", authRouter);
app.use("/api/schedule", scheduleRouter);
app.use("/api/memo", memoRouter);

app.get("/health", async (_req, res) => {
  const { error } = await supabase
    .from("schedule_events")
    .select("id")
    .limit(1);

  if (error) {
    res.status(500).json({ ok: false, error: error.message });
    return;
  }

  res.json({ ok: true, project: "loa-schedule" });
});

const jsonParseErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (err?.type === "entity.parse.failed" && !res.headersSent) {
    res.status(400).json({ error: "invalid JSON body" });
    return;
  }

  next(err);
};

app.use(jsonParseErrorHandler);

app.listen(port, () => {
  console.log(`loa-schedule-server listening on http://localhost:${port}`);
});
