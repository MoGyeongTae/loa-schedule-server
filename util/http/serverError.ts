import type { Response } from "express";

/** 500 응답에서 클라이언트에 돌려주는 공통 메시지. DB 오류 내용은 담지 않는다. */
export const INTERNAL_ERROR_MESSAGE = "internal server error";

/** 상세 오류를 서버 로그에만 남긴다(요청 메서드·경로 포함). */
export function logServerError(res: Response, err: unknown): void {
  const req = res.req;
  console.error(`[500] ${req?.method ?? "?"} ${req?.originalUrl ?? "?"}`, err);
}

/** 상세 오류는 로그로 남기고, 클라이언트에는 일반화된 500 메시지만 보낸다. */
export function sendServerError(res: Response, err: unknown): void {
  logServerError(res, err);
  res.status(500).json({ error: INTERNAL_ERROR_MESSAGE });
}
