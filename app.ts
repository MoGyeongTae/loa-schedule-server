import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import { authRouter } from "./api/auth";
import { docsRouter } from "./api/docs";
import { healthRouter } from "./api/health";
import { memoRouter } from "./api/memo";
import { raidTimesRouter } from "./api/raidTimes";
import { scheduleRouter } from "./api/schedule";
import { requireAuth } from "./util/auth/requireAuth";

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

// 본문 크기 상한. 넘으면 413 (아래 payloadTooLargeHandler).
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
// API 문서(/docs)는 개발 환경에서만, 로그인 없이 열리도록 requireAuth 앞에 둔다.
if (process.env.NODE_ENV !== "production") {
  app.use("/docs", docsRouter);
}

app.use(requireAuth);
app.use("/api/auth", authRouter);
app.use("/api/schedule", scheduleRouter);
app.use("/api/memo", memoRouter);
app.use("/api/raid-times", raidTimesRouter);

app.use("/health", healthRouter);

const jsonParseErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (err?.type === "entity.parse.failed" && !res.headersSent) {
    res.status(400).json({ error: "invalid JSON body" });
    return;
  }

  next(err);
};

app.use(jsonParseErrorHandler);

const payloadTooLargeHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (err?.type === "entity.too.large" && !res.headersSent) {
    res.status(413).json({ error: "request body is too large" });
    return;
  }

  next(err);
};

app.use(payloadTooLargeHandler);
