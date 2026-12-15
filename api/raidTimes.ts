import { Router } from "express";
import type { AuthUser } from "../util/auth/jwt";
import { supabase } from "../supabase";
import { sendServerError } from "../util/http/serverError";
import { TIME_PATTERN } from "../util/schedule/validateEventInput";

// 팀 공용 레이드 가능 시간 범위. 평일(weekday)·주말(weekend) 구분마다 시간 구간 목록을 가진다.
// 조회는 인증된 사용자 누구나, 변경(PUT, 통째로 교체)은 관리자(user_role 1, 2)만.
export const raidTimesRouter = Router();

const DAY_TYPES = ["weekday", "weekend"] as const;
type DayType = (typeof DAY_TYPES)[number];

const MAX_RANGES_PER_DAY_TYPE = 10;

type TimeRange = { start_time: string; end_time: string };
type RaidTimes = Record<DayType, TimeRange[]>;

type RaidTimeRow = {
  day_type: DayType;
  start_time: string;
  end_time: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// 일정 API와 같은 규칙: 관리자(user_role 1, 2)만.
function canManageRaidTimes(user: AuthUser): boolean {
  return user.user_role === 1 || user.user_role === 2;
}

// "HH:MM" 또는 "HH:MM:SS" -> "HH:MM". 초는 버린다(분 단위로만 다룬다).
function toHourMinute(value: string): string {
  return value.slice(0, 5);
}

// 구분별로 sort_order, start_time 순. 시간은 HH:MM(초 없이)으로 돌려준다.
async function readRaidTimes(): Promise<
  { data: RaidTimes; error: null } | { data: null; error: unknown }
> {
  const { data, error } = await supabase
    .from("raid_time_ranges")
    .select("day_type, start_time, end_time")
    .order("sort_order", { ascending: true })
    .order("start_time", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    return { data: null, error };
  }

  const result: RaidTimes = { weekday: [], weekend: [] };
  for (const row of (data ?? []) as RaidTimeRow[]) {
    if (!DAY_TYPES.includes(row.day_type)) {
      continue;
    }
    result[row.day_type].push({
      start_time: toHourMinute(row.start_time),
      end_time: toHourMinute(row.end_time),
    });
  }
  return { data: result, error: null };
}

/**
 * PUT 본문 검사. 문제가 있으면 영어 오류 메시지를, 없으면 HH:MM으로 정규화한 값을 돌려준다.
 */
function parseRaidTimesBody(
  body: unknown,
): { error: string } | { value: RaidTimes } {
  if (!isPlainObject(body)) {
    return { error: "body must be a JSON object" };
  }

  const value: RaidTimes = { weekday: [], weekend: [] };

  for (const dayType of DAY_TYPES) {
    const ranges = body[dayType];

    if (!Array.isArray(ranges)) {
      return { error: `${dayType} must be an array` };
    }

    if (ranges.length > MAX_RANGES_PER_DAY_TYPE) {
      return {
        error: `${dayType} must have at most ${MAX_RANGES_PER_DAY_TYPE} items`,
      };
    }

    for (const [index, range] of ranges.entries()) {
      const field = `${dayType}[${index}]`;

      if (!isPlainObject(range)) {
        return { error: `${field} must be an object` };
      }

      const { start_time, end_time } = range;

      if (typeof start_time !== "string" || !TIME_PATTERN.test(start_time)) {
        return {
          error: `${field}.start_time must be in HH:MM or HH:MM:SS format`,
        };
      }

      if (typeof end_time !== "string" || !TIME_PATTERN.test(end_time)) {
        return {
          error: `${field}.end_time must be in HH:MM or HH:MM:SS format`,
        };
      }

      const start = toHourMinute(start_time);
      const end = toHourMinute(end_time);

      // 같은 날 안의 구간만 받는다(같거나 역전·자정 넘김은 거부). HH:MM은 문자열 비교가 곧 시각 비교.
      if (start >= end) {
        return { error: `${field}.start_time must be before end_time` };
      }

      value[dayType].push({ start_time: start, end_time: end });
    }
  }

  return { value };
}

raidTimesRouter.get("/", async (_req, res) => {
  const { data, error } = await readRaidTimes();

  if (error) {
    sendServerError(res, error);
    return;
  }

  res.json(data);
});

raidTimesRouter.put("/", async (req, res) => {
  if (!req.user) {
    res.status(401).json({ error: "로그인이 필요합니다." });
    return;
  }

  if (!canManageRaidTimes(req.user)) {
    res.status(403).json({ error: "레이드 시간을 변경할 권한이 없습니다." });
    return;
  }

  const parsed = parseRaidTimesBody(req.body);

  if ("error" in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  // 삭제와 삽입을 한 트랜잭션에서 하도록 Postgres 함수로 교체한다(중간 실패 시 이전 값 유지).
  const ranges = DAY_TYPES.flatMap((day_type) =>
    parsed.value[day_type].map((range, sort_order) => ({
      day_type,
      start_time: range.start_time,
      end_time: range.end_time,
      sort_order,
    })),
  );

  const { error: replaceError } = await supabase.rpc(
    "replace_raid_time_ranges",
    { p_ranges: ranges, p_updated_by: req.user.id },
  );

  if (replaceError) {
    sendServerError(res, replaceError);
    return;
  }

  const { data, error } = await readRaidTimes();

  if (error) {
    sendServerError(res, error);
    return;
  }

  res.json(data);
});
