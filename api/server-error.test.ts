import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app";
import { signAuthToken } from "../util/auth/jwt";

// 실제 Supabase(DB)에 접속하지 않도록 supabase 모듈을 가짜로 바꾼다.
// 어떤 메서드를 어떤 순서로 부르든(select, eq, order, single ...) 같은 가짜 쿼리 객체를 돌려주고,
// await 하면 항상 DB 오류({ data: null, error })로 끝나게 만든다.
// 오류 메시지에는 테이블·컬럼 이름 같은 내부 정보가 들어 있다고 가정한다.
const { DB_ERROR } = vi.hoisted(() => ({
  DB_ERROR: {
    message: 'relation "secret_internal_table" does not exist',
    code: "42P01",
  },
}));

vi.mock("../supabase", () => {
  const result = { data: null, error: DB_ERROR };
  const query: Record<string, unknown> = {
    then: (
      resolve: (value: typeof result) => unknown,
      reject: (reason: unknown) => unknown,
    ) => Promise.resolve(result).then(resolve, reject),
  };
  for (const name of [
    "select",
    "insert",
    "update",
    "delete",
    "eq",
    "gte",
    "lte",
    "order",
    "limit",
    "single",
    "maybeSingle",
  ]) {
    query[name] = () => query;
  }
  return { supabase: { from: () => query } };
});

process.env.JWT_SECRET = "test-jwt-secret";

const token = signAuthToken({
  id: 1,
  user_id: "tester",
  user_role: 1,
  display_name: "테스터",
});
const auth = { Authorization: `Bearer ${token}` };

const GENERIC = "internal server error";

describe("DB 오류가 나면 500에 일반화된 메시지만 준다", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // 상세 오류는 서버 로그로 가므로, 테스트 출력이 지저분해지지 않게 가로채서 확인만 한다.
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  // 응답 어디에도 DB 오류 내용이 섞여 있지 않은지, 로그에는 남았는지 확인한다.
  function expectHidden(res: request.Response) {
    expect(res.status).toBe(500);
    expect(res.text).not.toContain(DB_ERROR.message);
    expect(res.text).not.toContain("secret_internal_table");
    expect(res.text).not.toContain(DB_ERROR.code);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("[500]"),
      DB_ERROR,
    );
  }

  it("POST /api/auth/login", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: "pw" });

    expectHidden(res);
    expect(res.body).toEqual({ error: GENERIC });
  });

  it("GET /health", async () => {
    const res = await request(app).get("/health").set(auth);

    expectHidden(res);
    expect(res.body).toEqual({ ok: false, error: GENERIC });
  });

  it.each([
    ["GET", "/api/schedule/events?event_date_start=2026-12-01&event_date_end=2026-12-31"],
    ["GET", "/api/schedule/events/1"],
    ["DELETE", "/api/schedule/events/1"],
    ["GET", "/api/memo?month=2026-12"],
    ["GET", "/api/memo/1"],
    ["DELETE", "/api/memo/1"],
  ] as const)("%s %s", async (method, path) => {
    const res =
      method === "GET"
        ? await request(app).get(path).set(auth)
        : await request(app).delete(path).set(auth);

    expectHidden(res);
    expect(res.body).toEqual({ error: GENERIC });
  });
});
