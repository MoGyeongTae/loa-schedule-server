import bcrypt from "bcryptjs";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app";
import {
  LOGIN_RATE_LIMIT_MAX,
  PASSWORD_MAX_LENGTH,
  loginRateLimitStore,
} from "./auth";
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
    // 로그인 시도 제한(rate limit) 기록은 모든 테스트가 같은 app을 쓰므로 공유된다.
    // 테스트끼리 영향을 주지 않도록 매 테스트 전에 기록을 비운다.
    loginRateLimitStore.resetAll();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  it("DB 조회 중 오류가 나면 500을 준다", async () => {
    maybeSingle.mockResolvedValue({
      data: null,
      error: { message: "db is down" },
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: PASSWORD });

    expect(res.status).toBe(500);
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

  it(`password가 ${PASSWORD_MAX_LENGTH}자를 넘으면 400과 'password is too long'을 준다`, async () => {
    const compareSpy = vi.spyOn(bcrypt, "compare");

    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: "a".repeat(PASSWORD_MAX_LENGTH + 1) });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "password is too long" });
    // 너무 긴 비밀번호는 bcrypt 비교까지 가지 않는다.
    expect(compareSpy).not.toHaveBeenCalled();
  });

  it(`password가 딱 ${PASSWORD_MAX_LENGTH}자면 길이 때문에 막지 않는다`, async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: "a".repeat(PASSWORD_MAX_LENGTH) });

    // 길이 검사는 통과하고, 비밀번호가 틀려서 401이 된다.
    expect(res.status).toBe(401);
  });

  it("없는 사용자여도 더미 해시와 비밀번호를 비교하고, 틀린 비밀번호와 같은 401 메시지를 준다", async () => {
    const compareSpy = vi.spyOn(bcrypt, "compare");
    maybeSingle.mockResolvedValue({ data: null, error: null });

    const noUser = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "nobody", password: PASSWORD });

    expect(noUser.status).toBe(401);
    // 사용자가 없어도 bcrypt 비교를 한 번 한다(응답 시간을 맞추기 위해).
    expect(compareSpy).toHaveBeenCalledTimes(1);
    const dummyHash = compareSpy.mock.calls[0][1];
    expect(dummyHash).toMatch(/^\$2[aby]\$12\$/);
    expect(dummyHash).not.toBe(fakeUser.password_hash);

    maybeSingle.mockResolvedValue({ data: fakeUser, error: null });
    const wrongPassword = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: "wrong-password" });

    expect(wrongPassword.status).toBe(401);
    expect(noUser.body).toEqual(wrongPassword.body);
    expect(noUser.body).toEqual({
      error: "아이디 또는 비밀번호가 올바르지 않습니다.",
    });
  });

  it("password_hash가 없는 사용자도 더미 해시와 비교하고 401을 준다", async () => {
    const compareSpy = vi.spyOn(bcrypt, "compare");
    maybeSingle.mockResolvedValue({
      data: { ...fakeUser, password_hash: null },
      error: null,
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: PASSWORD });

    expect(res.status).toBe(401);
    expect(compareSpy).toHaveBeenCalledTimes(1);
  });

  it(`같은 IP에서 ${LOGIN_RATE_LIMIT_MAX}번을 넘게 시도하면 429와 { error }를 준다`, async () => {
    // 빠르게 횟수를 채우려고 bcrypt까지 가지 않는 요청(user_id 누락 → 400)을 보낸다.
    for (let i = 0; i < LOGIN_RATE_LIMIT_MAX; i++) {
      const res = await request(app)
        .post("/api/auth/login")
        .send({ password: PASSWORD });
      expect(res.status).toBe(400);
    }

    // 한도를 넘으면 올바른 아이디/비밀번호여도 막힌다.
    const blocked = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: PASSWORD });

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    });
  });

  it("시도 제한 기록을 비우면 다시 로그인할 수 있다(테스트끼리 간섭하지 않음)", async () => {
    for (let i = 0; i < LOGIN_RATE_LIMIT_MAX; i++) {
      await request(app).post("/api/auth/login").send({ password: PASSWORD });
    }
    loginRateLimitStore.resetAll();

    const res = await request(app)
      .post("/api/auth/login")
      .send({ user_id: "tester", password: PASSWORD });

    expect(res.status).toBe(200);
  });
});
