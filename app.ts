import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import { authRouter } from "./api/auth";
import { docsRouter } from "./api/docs";
import { memoRouter } from "./api/memo";
import { scheduleRouter } from "./api/schedule";
import { requireAuth } from "./util/auth/requireAuth";
import { supabase } from "./supabase";

// 테스트에서 서버를 띄우지 않고(listen 없이) 쓸 수 있도록 app만 만들어 export한다.
// 실제 서버 실행(listen)은 index.ts가 맡는다.
export const app = express();

// CORS 허용 Origin: CORS_ORIGINS(쉼표 구분)에서 읽는다.
// 값이 없으면 기본값 http://localhost:3000, http://127.0.0.1:3000 을 쓴다.
const defaultCorsOrigins = ["http://localhost:3000", "http://127.0.0.1:3000"];
const envCorsOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);
const corsOrigins =
  envCorsOrigins.length > 0 ? envCorsOrigins : defaultCorsOrigins;

app.use(
  cors({
    origin: corsOrigins,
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
