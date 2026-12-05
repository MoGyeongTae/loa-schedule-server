import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app";
import { signAuthToken } from "../util/auth/jwt";

// 실제 Supabase(DB) 대신 가짜를 쓴다(auth.test.ts 참고).
// 일정 API는 from().insert().select().single(), from().select().eq().maybeSingle(),
// from().update().eq().select().single() 순서로 부르므로, 어떤 메서드를 불러도 자기 자신을 돌려주는
// 체인 객체를 만들고 마지막 single / maybeSingle 만 vi.fn()으로 둔다.
// insert / update 에 넘어간 값은 확인할 수 있도록 vi.fn()으로 기록한다.
const { single, maybeSingle, insert, update } = vi.hoisted(() => ({
  single: vi.fn(),
  maybeSingle: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
}));

vi.mock("../supabase", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.insert = (value: unknown) => {
    insert(value);
    return chain;
  };
  chain.update = (value: unknown) => {
    update(value);
    return chain;
  };
  chain.single = single;
  chain.maybeSingle = maybeSingle;
  return { supabase: { from: () => chain } };
});

process.env.JWT_SECRET = "test-jwt-secret";

const user = { id: 1, user_id: "tester", user_role: 3, display_name: "테스터" };
const auth = `Bearer ${signAuthToken(user)}`;

const existingEvent = {
  id: 10,
  name: "카멘 하드",
  start_time: "20:00",
  end_time: "22:00",
  week_days: [3],
  event_options: { difficulty: "hard" },
  event_date: null,
  user_name: "테스터",
  uid: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  single.mockResolvedValue({ data: existingEvent, error: null });
  maybeSingle.mockResolvedValue({ data: existingEvent, error: null });
});

function post(body: unknown) {
  return request(app)
    .post("/api/schedule/events")
    .set("Authorization", auth)
    .send(body as object);
}

function put(body: unknown) {
  return request(app)
    .put("/api/schedule/events/10")
    .set("Authorization", auth)
    .send(body as object);
}

// [보낼 필드, 기대하는 오류 메시지]
const invalidCases: Array<[string, Record<string, unknown>, string]> = [
  [
    "name이 100자를 넘음",
    { name: "a".repeat(101) },
    "name must be at most 100 characters",
  ],
  [
    "start_time 형식이 틀림",
    { start_time: "8pm" },
    "start_time must be in HH:MM or HH:MM:SS format",
  ],
  [
    "start_time 시각 범위를 넘음",
    { start_time: "24:00" },
    "start_time must be in HH:MM or HH:MM:SS format",
  ],
  [
    "end_time이 문자열이 아님",
    { end_time: 2000 },
    "end_time must be in HH:MM or HH:MM:SS format",
  ],
  [
    "week_days가 배열이 아님",
    { week_days: 3 },
    "week_days must be an array of integers from 0 to 6",
  ],
  [
    "week_days에 범위 밖 값",
    { week_days: [1, 7] },
    "week_days must be an array of integers from 0 to 6",
  ],
  [
    "week_days에 정수가 아닌 값",
    { week_days: [1.5] },
    "week_days must be an array of integers from 0 to 6",
  ],
  [
    "week_days에 문자열",
    { week_days: ["1"] },
    "week_days must be an array of integers from 0 to 6",
  ],
  [
    "week_days가 7개를 넘음",
    { week_days: [0, 1, 2, 3, 4, 5, 6, 0] },
    "week_days must have at most 7 items",
  ],
  [
    "week_days에 중복",
    { week_days: [1, 1] },
    "week_days must not contain duplicate days",
  ],
  [
    "event_options가 배열",
    { event_options: [1, 2] },
    "event_options must be a JSON object",
  ],
  [
    "event_options가 문자열",
    { event_options: "hard" },
    "event_options must be a JSON object",
  ],
  [
    "event_options가 너무 큼",
    { event_options: { note: "a".repeat(5000) } },
    "event_options must be at most 4096 bytes when serialized",
  ],
  [
    "event_date가 문자열이 아님",
    { event_date: 20261210 },
    "event_date must be a date string like YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS+09:00",
  ],
  [
    "event_date 형식이 틀림",
    { event_date: "next friday" },
    "event_date must be a date string like YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS+09:00",
  ],
];

describe("POST /api/schedule/events 입력 검증", () => {
  it.each(invalidCases)("%s → 400", async (_title, fields, message) => {
    const res = await post({ name: "카멘 하드", ...fields });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: message });
    expect(insert).not.toHaveBeenCalled();
  });

  it("올바른 값이면 201로 만든다", async () => {
    const res = await post({
      name: "카멘 하드",
      start_time: "20:00",
      end_time: "22:00:30",
      week_days: [3, 0, 6],
      event_options: { difficulty: "hard" },
      event_date: "2026-12-10T20:00:00+09:00",
    });

    expect(res.status).toBe(201);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        start_time: "20:00",
        end_time: "22:00:30",
        week_days: [3, 0, 6],
        event_options: { difficulty: "hard" },
        event_date: "2026-12-10T20:00:00+09:00",
      }),
    );
  });

  it("날짜만 있는 event_date도 받는다", async () => {
    const res = await post({ name: "카멘 하드", event_date: "2026-12-10" });

    expect(res.status).toBe(201);
  });

  it('선택 필드의 ""와 null은 기존처럼 null로 저장한다', async () => {
    const res = await post({
      name: "카멘 하드",
      start_time: "",
      end_time: null,
      week_days: "",
      event_options: "",
      event_date: null,
    });

    expect(res.status).toBe(201);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        start_time: null,
        end_time: null,
        week_days: null,
        event_options: null,
        event_date: null,
      }),
    );
  });

  it("name이 없으면 기존처럼 'name is required'", async () => {
    const res = await post({ start_time: "bad" });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "name is required" });
  });

  it("본문이 100kb를 넘으면 413", async () => {
    const res = await post({ name: "a".repeat(110 * 1024) });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "request body is too large" });
  });
});

describe("PUT /api/schedule/events/:id 입력 검증", () => {
  it.each(invalidCases)("%s → 400", async (_title, fields, message) => {
    const res = await put(fields);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: message });
    expect(update).not.toHaveBeenCalled();
  });

  it("올바른 값만 보내면 200으로 수정한다", async () => {
    const res = await put({ start_time: "21:00", week_days: [1, 2] });

    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith({
      start_time: "21:00",
      week_days: [1, 2],
    });
  });

  it('선택 필드의 ""와 null은 기존처럼 null로 바꾼다', async () => {
    const res = await put({ event_options: null, end_time: "" });

    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ event_options: null, end_time: null });
  });
});
