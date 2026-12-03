import path from "node:path";
import { Router } from "express";
import { Scalar } from "@scalar/express-api-reference";

// 개발용 API 문서. index.ts에서 NODE_ENV !== "production"일 때만 등록한다.
const OPENAPI_PATH = path.join(__dirname, "..", "openapi.yaml");

export const docsRouter = Router();

docsRouter.get("/openapi.yaml", (_req, res) => {
  res.type("application/yaml").sendFile(OPENAPI_PATH);
});

docsRouter.get(
  "/",
  Scalar({
    url: "/docs/openapi.yaml",
    pageTitle: "loa-schedule-server API",
  }),
);
