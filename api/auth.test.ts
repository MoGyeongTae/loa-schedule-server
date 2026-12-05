import bcrypt from "bcryptjs";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app";
import { verifyAuthToken } from "../util/auth/jwt";

// 실제 Supabase(DB)에 접속하지 않도록 supabase 모듈을 가짜로 바꾼다.
// 이렇게 하면 .env 없이도 테스트가 돌고, DB가 돌려줄 값을 테스트마다 마음대로 정할 수 있다.
// 로그인 코드는 supabase.from().select().eq().maybeSingle() 순서로 부르므로
// 마지막 maybeSingle 만 vi.fn()으로 만들어 두고, 각 테스트에서 돌려줄 값을 지정한다.
// vi.mock 은 Vitest가 import 보다 먼저 실행되도록 파일 맨 위로 끌어올리므로,
// 위에서 import 한 app 도 이 가짜 supabase 를 쓰게 된다. 같이 쓸 값은 vi.hoisted 로 만든다.
const { maybeSingle } = vi.hoisted(() => ({ maybeSingle: vi.fn() }));

vi.mock("../supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  },
}));

// 토큰 서명에 쓰는 비밀값. 실제 .env 값 대신 테스트용 값을 쓴다.
process.env.JWT_SECRET = "test-jwt-secret";

// 가짜 DB에 들어 있는 사용자. 비밀번호 확인(verifyPassword)이 진짜로 돌도록 실제 bcrypt 해시를 넣는다.
// (테스트 속도를 위해 해시 강도(rounds)는 낮게 4로 둔다.)
const PASSWORD = "correct-password";
const fakeUser = {
  id: 1,
  user_id: "tester",
  user_role: 2,
  display_name: "테스터",
  password_hash: bcrypt.hashSync(PASSWORD, 4),
};

describe("POST /api/auth/login", () => {
  beforeEach(() => {
    // 기본값: DB에서 fakeUser 를 찾은 상황. 필요한 테스트에서만 바꾼다.
    maybeSingle.mockResolvedValue({ data: fakeUser, error: null });
  });

  // 각 테스트는 "요청 보내기 → 응답 상태 코드와 내용 확인" 순서로 되어 있다.

  it("user_id가 없으면 400과 'user_id is required'를 준다", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ password: PASSWORD });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "user_id is required" });
  });

  it("user_id가 빈 문자열이면 400과 'user_id is required'를 준다", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "", password: PASSWORD });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "user_id is required" });
  });

  it("password가 없으면 400과 'password is required'를 준다", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester" });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "password is required" });
  });

  it("JSON 형식이 깨져 있으면 400과 'invalid JSON body'를 준다", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send('{"user_id": "tester",');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid JSON body" });
  });

  it("없는 사용자면 401을 준다", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "nobody", password: PASSWORD });

    expect(res.status).toBe(401);
  });

  it("비밀번호가 틀리면 401을 준다", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: "wrong-password" });

    expect(res.status).toBe(401);
  });

  it("DB 조회 중 오류가 나면 500과 일반화된 메시지만 준다", async () => {
    maybeSingle.mockResolvedValue({
      data: null,
      error: { message: "db is down" },
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: PASSWORD });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "internal server error" });
  });

  it("아이디와 비밀번호가 맞으면 200과 사용자 정보가 담긴 토큰을 준다", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: PASSWORD });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");

    // 받은 토큰을 서버와 같은 방법으로 풀어서, 안에 든 사용자 정보가 맞는지 확인한다.
    expect(verifyAuthToken(res.body.token)).toEqual({
      id: fakeUser.id,
      user_id: fakeUser.user_id,
      user_role: fakeUser.user_role,
      display_name: fakeUser.display_name,
    });
  });
});
