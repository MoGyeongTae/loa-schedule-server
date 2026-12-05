import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app";
import { signAuthToken } from "../util/auth/jwt";
import { parseIsoDate } from "../util/date";

// 실제 Supabase(DB)에 접속하지 않도록 supabase 모듈을 가짜로 바꾼다.
// 기간 조회는 supabase.from().select().gte().lte().order() 순서로 부르므로
// gte/lte에 넘어간 값을 확인할 수 있게 vi.fn()으로 만들어 둔다.
const { gte, lte, order } = vi.hoisted(() => ({
  gte: vi.fn(),
  lte: vi.fn(),
  order: vi.fn(),
}));

vi.mock("../supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ gte }) }),
  },
}));

process.env.JWT_SECRET = "test-jwt-secret";

const token = signAuthToken({
  id: 1,
  user_id: "tester",
  user_role: 2,
  display_name: "테스터",
});

function listEvents(query: Record<string, string>) {
  return request(app)
    .get("/api/schedule/events")
    .query(query)
    .set("Authorization", `Bearer ${token}`);
}

describe("parseIsoDate", () => {
  it.each([
    ["2026-12-01", "2026-12-01T00:00:00.000Z"],
    ["2024-02-29", "2024-02-29T00:00:00.000Z"],
    ["2026-12-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"],
    ["2026-12-01T09:30Z", "2026-12-01T09:30:00.000Z"],
    ["2026-12-01T00:00:00+09:00", "2026-11-30T15:00:00.000Z"],
    ["2026-12-31T23:59:59.5-05:00", "2027-01-01T04:59:59.500Z"],
  ])("%s → %s", (input, expected) => {
    expect(parseIsoDate(input)).toBe(expected);
  });

  it.each([
    "1",
    "2026",
    "2026-12",
    "2026-02-31",
    "2025-02-29",
    "2026-13-01",
    "2026-00-10",
    "0000-01-01",
    "2026-12-01T24:00:00Z",
    "2026-12-01T12:60:00Z",
    "2026-12-01T12:00:60Z",
    "2026-12-01T12:00:00",
    "2026-12-01T12:00:00+0900",
    "2026-12-01 12:00:00Z",
    "Dec 1, 2026",
    "2026-12-01T00:00:00.000Z ",
  ])("%s → null", (input) => {
    expect(parseIsoDate(input)).toBeNull();
  });
});

describe("GET /api/schedule/events 날짜 검증", () => {
  beforeEach(() => {
    gte.mockReset().mockReturnValue({ lte });
    lte.mockReset().mockReturnValue({ order });
    order.mockReset().mockResolvedValue({ data: [], error: null });
  });

  it.each([
    ["숫자만", "1"],
    ["없는 날짜", "2026-02-31"],
    ["시간대 없는 시각", "2026-12-01T00:00:00"],
  ])("시작 날짜가 %s(%s)이면 400을 주고 DB를 부르지 않는다", async (_, value) => {
    const res = await listEvents({
      event_date_start: value,
      event_date_end: "2026-12-31",
    });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "event_date_start and event_date_end must be valid dates",
    });
    expect(gte).not.toHaveBeenCalled();
  });

  it("끝 날짜가 유효하지 않아도 400을 준다", async () => {
    const res = await listEvents({
      event_date_start: "2026-12-01",
      event_date_end: "2026-12-32",
    });

    expect(res.status).toBe(400);
    expect(gte).not.toHaveBeenCalled();
  });

  it("dayjs toISOString 형식은 통과하고 정규화된 값으로 조회한다", async () => {
    const res = await listEvents({
      event_date_start: "2026-12-01T00:00:00.000Z",
      event_date_end: "2026-12-31T23:59:59.999Z",
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
    expect(gte).toHaveBeenCalledWith("event_date", "2026-12-01T00:00:00.000Z");
    expect(lte).toHaveBeenCalledWith("event_date", "2026-12-31T23:59:59.999Z");
  });

  it("날짜만, 시간대 오프셋 형식도 UTC ISO 문자열로 바꿔 조회한다", async () => {
    const res = await listEvents({
      event_date_start: "2026-12-01",
      event_date_end: "2026-12-31T23:59:59+09:00",
    });

    expect(res.status).toBe(200);
    expect(gte).toHaveBeenCalledWith("event_date", "2026-12-01T00:00:00.000Z");
    expect(lte).toHaveBeenCalledWith("event_date", "2026-12-31T14:59:59.000Z");
  });

  it("오프셋을 고려해 시작이 끝보다 늦으면 400을 준다", async () => {
    const res = await listEvents({
      event_date_start: "2026-12-01T10:00:00+09:00",
      event_date_end: "2026-12-01T00:00:00Z",
    });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: "event_date_start must be before or equal to event_date_end",
    });
  });
});
