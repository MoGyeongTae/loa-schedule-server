import { Router, type Response } from "express";
import type { AuthUser } from "../util/auth/jwt";
import { supabase } from "../supabase";
import { sendServerError } from "../util/http/serverError";
import { validateEventFields } from "../util/schedule/validateEventInput";
import { parseIsoDate } from "../util/date";

export const scheduleRouter = Router();

function emptyToNull<T>(value: T | "" | null | undefined): T | null {
  if (value === "" || value === undefined || value === null) {
    return null;
  }
  return value;
}

function queryString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function parseEventId(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function canManageEvent(user: AuthUser, uid: number): boolean {
  return user.user_role === 1 || user.user_role === 2 || user.id === uid;
}

function findScheduleEvent(id: number) {
  return supabase
    .from("schedule_events")
    .select("*")
    .eq("id", id)
    .maybeSingle();
}

function requireManagePermission(
  user: AuthUser | undefined,
  uid: number,
  res: Response,
): boolean {
  if (!user) {
    res.status(401).json({ error: "로그인이 필요합니다." });
    return false;
  }

  if (!canManageEvent(user, uid)) {
    res.status(403).json({ error: "일정을 변경할 권한이 없습니다." });
    return false;
  }

  return true;
}

/**
 * GET /events 조회 조건(PostgREST or 필터).
 * - 단일 일정(week_days가 null 또는 빈 배열): event_date가 start..end 안.
 * - 반복 일정(week_days에 요일이 하나 이상): 반복 시작일(event_date)이 end 이하이면 반환.
 *   반복 시작일이 조회 시작일보다 앞이어도 빠지지 않게 하기 위함.
 * 빈 배열 []은 검증을 통과해 저장될 수 있으므로(프론트는 length > 0일 때만 반복으로 봄) 단일 일정으로 다룬다.
 * 날짜 값은 parseIsoDate로 정규화된 ISO 문자열이며, 점·콜론이 있어 큰따옴표로 감싼다.
 */
function eventsInRangeFilter(start: string, end: string): string {
  const s = `"${start}"`;
  const e = `"${end}"`;
  return [
    `and(week_days.is.null,event_date.gte.${s},event_date.lte.${e})`,
    `and(week_days.eq.{},event_date.gte.${s},event_date.lte.${e})`,
    `and(week_days.neq.{},event_date.lte.${e})`,
  ].join(",");
}

scheduleRouter.get("/events", async (req, res) => {
  const rawStart = queryString(req.query.event_date_start);
  const rawEnd = queryString(req.query.event_date_end);

  if (!rawStart || !rawEnd) {
    res.status(400).json({
      error: "event_date_start and event_date_end are required",
    });
    return;
  }

  // 엄격한 ISO 8601 + 실제 달력 날짜만 받고, 정규화한 ISO 문자열로 조회한다.
  const event_date_start = parseIsoDate(rawStart);
  const event_date_end = parseIsoDate(rawEnd);

  if (!event_date_start || !event_date_end) {
    res.status(400).json({
      error: "event_date_start and event_date_end must be valid dates",
    });
    return;
  }

  if (Date.parse(event_date_start) > Date.parse(event_date_end)) {
    res.status(400).json({
      error: "event_date_start must be before or equal to event_date_end",
    });
    return;
  }

  const { data, error } = await supabase
    .from("schedule_events")
    .select("*")
    .or(eventsInRangeFilter(event_date_start, event_date_end))
    .order("id", { ascending: true });

  if (error) {
    sendServerError(res, error);
    return;
  }

  res.json(data);
});

scheduleRouter.post("/events", async (req, res) => {
  const { name, start_time, end_time, week_days, event_options, event_date } =
    req.body ?? {};

  if (typeof name !== "string" || name.trim() === "") {
    res.status(400).json({ error: "name is required" });
    return;
  }

  const fieldError = validateEventFields(req.body ?? {});
  if (fieldError) {
    res.status(400).json({ error: fieldError });
    return;
  }

  if (!req.user) {
    res.status(401).json({ error: "로그인이 필요합니다." });
    return;
  }

  const user_name = req.user.display_name;

  const { data, error } = await supabase
    .from("schedule_events")
    .insert({
      name,
      user_name,
      uid: req.user.id,
      start_time: emptyToNull(start_time),
      end_time: emptyToNull(end_time),
      week_days: emptyToNull(week_days),
      event_options: emptyToNull(event_options),
      event_date: emptyToNull(event_date),
    })
    .select()
    .single();

  if (error) {
    sendServerError(res, error);
    return;
  }

  res.status(201).json(data);
});

scheduleRouter.get("/events/:id", async (req, res) => {
  const id = parseEventId(req.params.id);

  if (id == null) {
    res.status(400).json({ error: "invalid id" });
    return;
  }

  const { data, error } = await findScheduleEvent(id);

  if (error) {
    sendServerError(res, error);
    return;
  }

  if (!data) {
    res.status(404).json({ error: "일정을 찾을 수 없습니다." });
    return;
  }

  res.json(data);
});

scheduleRouter.put("/events/:id", async (req, res) => {
  const id = parseEventId(req.params.id);

  if (id == null) {
    res.status(400).json({ error: "invalid id" });
    return;
  }

  const { data: event, error: findError } = await findScheduleEvent(id);

  if (findError) {
    sendServerError(res, findError);
    return;
  }

  if (!event) {
    res.status(404).json({ error: "일정을 찾을 수 없습니다." });
    return;
  }

  if (!requireManagePermission(req.user, event.uid, res)) {
    return;
  }

  const { name, start_time, end_time, week_days, event_options, event_date } =
    req.body ?? {};

  if (name !== undefined && (typeof name !== "string" || name.trim() === "")) {
    res.status(400).json({ error: "name is required" });
    return;
  }

  const fieldError = validateEventFields(req.body ?? {});
  if (fieldError) {
    res.status(400).json({ error: fieldError });
    return;
  }

  const updates = {
    ...(name !== undefined ? { name } : {}),
    ...(start_time !== undefined
      ? { start_time: emptyToNull(start_time) }
      : {}),
    ...(end_time !== undefined ? { end_time: emptyToNull(end_time) } : {}),
    ...(week_days !== undefined ? { week_days: emptyToNull(week_days) } : {}),
    ...(event_options !== undefined
      ? { event_options: emptyToNull(event_options) }
      : {}),
    ...(event_date !== undefined
      ? { event_date: emptyToNull(event_date) }
      : {}),
  };

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "at least one field to update is required" });
    return;
  }

  const { data, error } = await supabase
    .from("schedule_events")
    .update(updates)
    .eq("id", id)
    .select()
    .single();

  if (error) {
    sendServerError(res, error);
    return;
  }

  res.json(data);
});

scheduleRouter.delete("/events/:id", async (req, res) => {
  const id = parseEventId(req.params.id);

  if (id == null) {
    res.status(400).json({ error: "invalid id" });
    return;
  }

  const { data: event, error: findError } = await findScheduleEvent(id);

  if (findError) {
    sendServerError(res, findError);
    return;
  }

  if (!event) {
    res.status(404).json({ error: "일정을 찾을 수 없습니다." });
    return;
  }

  if (!requireManagePermission(req.user, event.uid, res)) {
    return;
  }

  const { error } = await supabase
    .from("schedule_events")
    .delete()
    .eq("id", id);

  if (error) {
    sendServerError(res, error);
    return;
  }

  res.status(204).send();
});
