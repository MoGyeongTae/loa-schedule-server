import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app";
import { signAuthToken } from "../util/auth/jwt";

// 실제 Supabase(DB)에 접속하지 않도록 supabase 모듈을 가짜로 바꾼다.
// 메모 API는 select/insert/update/eq/order 등을 이어 부르므로, 어떤 메서드를 불러도
// 자기 자신을 돌려주는 가짜 쿼리 객체를 만든다. await 하면 dbResult 값을 돌려주고,
// single()/maybeSingle() 은 각각 single/maybeSingle mock 의 값을 돌려준다.
// from 이 몇 번 불렸는지로 "DB까지 갔는지"를 확인한다.
const { from, single, maybeSingle, dbResult } = vi.hoisted(() => {
  const dbResult = { value: { data: [] as unknown, error: null as unknown } };
  const single = vi.fn();
  const maybeSingle = vi.fn();
  const query: Record<string, unknown> = {};
  for (const name of ["select", "insert", "update", "delete", "eq", "order"]) {
    query[name] = () => query;
  }
  query.single = single;
  query.maybeSingle = maybeSingle;
  query.then = (resolve: (v: unknown) => unknown) => resolve(dbResult.value);
  const from = vi.fn(() => query);
  return { from, single, maybeSingle, dbResult };
});

vi.mock("../supabase", () => ({ supabase: { from } }));

process.env.JWT_SECRET = "test-jwt-secret";

const token = signAuthToken({
  id: 1,
  user_id: "tester",
  user_role: 2,
  display_name: "테스터",
});
const auth = `Bearer ${token}`;

const memoRow = (memo_month: string) => ({
  id: 10,
  created_at: "2026-12-01T00:00:00Z",
  memo_month,
  title: "제목",
  body: "내용",
  uid: 1,
  users: { display_name: "테스터" },
});

const FORMAT_ERROR = { error: "month must be in YYYY-MM format" };
const OUT_OF_RANGE = ["0000-01", "0000-12", "0001-06", "1899-12", "3000-01"];

beforeEach(() => {
  from.mockClear();
  dbResult.value = { data: [], error: null };
  single.mockResolvedValue({ data: memoRow("2026-12-01"), error: null });
  maybeSingle.mockResolvedValue({ data: memoRow("2026-12-01"), error: null });
});

describe("GET /api/memo?month= 연도 범위", () => {
  it.each(OUT_OF_RANGE)("%s 이면 DB에 가지 않고 400을 준다", async (month) => {
    const res = await request(app)
      .get("/api/memo")
      .query({ month })
      .set("Authorization", auth);

    expect(res.status).toBe(400);
    expect(res.body).toEqual(FORMAT_ERROR);
    expect(from).not.toHaveBeenCalled();
  });

  it.each(["1900-01", "2026-12", "2999-12"])(
    "%s 은 허용해서 200을 준다",
    async (month) => {
      const res = await request(app)
        .get("/api/memo")
        .query({ month })
        .set("Authorization", auth);

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    },
  );
});

describe("POST /api/memo 연도 범위", () => {
  it.each(OUT_OF_RANGE)("%s 이면 DB에 가지 않고 400을 준다", async (month) => {
    const res = await request(app)
      .post("/api/memo")
      .set("Authorization", auth)
      .send({ month, title: "제목", body: "내용" });

    expect(res.status).toBe(400);
    expect(res.body).toEqual(FORMAT_ERROR);
    expect(from).not.toHaveBeenCalled();
  });

  it("범위 안의 연도는 201로 만든다", async () => {
    const res = await request(app)
      .post("/api/memo")
      .set("Authorization", auth)
      .send({ month: "2026-12", title: "제목", body: "내용" });

    expect(res.status).toBe(201);
    expect(res.body.month).toBe("2026-12");
  });
});

describe("PUT /api/memo/:id 연도 범위", () => {
  it.each(OUT_OF_RANGE)(
    "%s 이면 수정 쿼리 없이 400을 준다",
    async (month) => {
      const res = await request(app)
        .put("/api/memo/10")
        .set("Authorization", auth)
        .send({ month });

      expect(res.status).toBe(400);
      expect(res.body).toEqual(FORMAT_ERROR);
      // 메모 조회(findMemo) 한 번만 하고 update 까지는 가지 않는다.
      expect(from).toHaveBeenCalledTimes(1);
      expect(single).not.toHaveBeenCalled();
    },
  );

  it("범위 안의 연도는 200으로 수정한다", async () => {
    single.mockResolvedValue({ data: memoRow("2999-01-01"), error: null });

    const res = await request(app)
      .put("/api/memo/10")
      .set("Authorization", auth)
      .send({ month: "2999-01" });

    expect(res.status).toBe(200);
    expect(res.body.month).toBe("2999-01");
  });
});
