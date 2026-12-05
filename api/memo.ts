import { Router, type Response } from "express";
import type { AuthUser } from "../util/auth/jwt";
import { supabase } from "../supabase";

export const memoRouter = Router();

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
// 0000년은 PostgreSQL date에 없는 값이라 DB에서 500이 난다. 월 메모로 쓸 만한 범위만 받는다.
const MIN_YEAR = 1900;
const MAX_YEAR = 2999;
const TITLE_MAX_LENGTH = 50;
const BODY_MAX_LENGTH = 2000;

// users는 display_name만 가져온다. password_hash 등 다른 컬럼은 절대 select하지 않는다.
const MEMO_SELECT =
  "id, created_at, memo_month, title, body, uid, users(display_name)";

type MemoRow = {
  id: number;
  created_at: string;
  memo_month: string;
  title: string;
  body: string;
  uid: number;
  users: { display_name: string } | { display_name: string }[] | null;
};

function queryString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

// "YYYY-MM" -> "YYYY-MM-01" (memo_month 컬럼 값). 형식이 틀리거나 연도가 범위 밖이면 null.
function monthToMemoMonth(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = MONTH_PATTERN.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  if (year < MIN_YEAR || year > MAX_YEAR) {
    return null;
  }
  return `${value}-01`;
}

function textLength(value: string): number {
  return [...value].length;
}

function toMemoResponse(row: MemoRow) {
  const user = Array.isArray(row.users) ? row.users[0] : row.users;

  return {
    id: row.id,
    created_at: row.created_at,
    month: row.memo_month.slice(0, 7),
    title: row.title,
    body: row.body,
    uid: row.uid,
    display_name: user?.display_name ?? null,
  };
}

function parseMemoId(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// 일정 API(canManageEvent)와 같은 규칙: 관리자(user_role 1, 2) 또는 작성자.
function canManageMemo(user: AuthUser, uid: number): boolean {
  return user.user_role === 1 || user.user_role === 2 || user.id === uid;
}

function findMemo(id: number) {
  return supabase
    .from("monthly_memos")
    .select(MEMO_SELECT)
    .eq("id", id)
    .maybeSingle();
}

function requireMemoManagePermission(
  user: AuthUser | undefined,
  uid: number,
  res: Response,
): boolean {
  if (!user) {
    res.status(401).json({ error: "로그인이 필요합니다." });
    return false;
  }

  if (!canManageMemo(user, uid)) {
    res.status(403).json({ error: "메모를 변경할 권한이 없습니다." });
    return false;
  }

  return true;
}

memoRouter.get("/", async (req, res) => {
  const month = queryString(req.query.month);

  if (!month) {
    res.status(400).json({ error: "month is required" });
    return;
  }

  const memo_month = monthToMemoMonth(month);

  if (!memo_month) {
    res.status(400).json({ error: "month must be in YYYY-MM format" });
    return;
  }

  const { data, error } = await supabase
    .from("monthly_memos")
    .select(MEMO_SELECT)
    .eq("memo_month", memo_month)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  res.json((data as MemoRow[]).map(toMemoResponse));
});

memoRouter.post("/", async (req, res) => {
  if (!req.user) {
    res.status(401).json({ error: "로그인이 필요합니다." });
    return;
  }

  const { month, title, body } = req.body ?? {};

  const memo_month = monthToMemoMonth(month);

  if (!memo_month) {
    res.status(400).json({ error: "month must be in YYYY-MM format" });
    return;
  }

  if (typeof title !== "string" || title.trim() === "") {
    res.status(400).json({ error: "title is required" });
    return;
  }

  if (textLength(title.trim()) > TITLE_MAX_LENGTH) {
    res
      .status(400)
      .json({ error: `title must be at most ${TITLE_MAX_LENGTH} characters` });
    return;
  }

  if (typeof body !== "string" || body.trim() === "") {
    res.status(400).json({ error: "body is required" });
    return;
  }

  if (textLength(body.trim()) > BODY_MAX_LENGTH) {
    res
      .status(400)
      .json({ error: `body must be at most ${BODY_MAX_LENGTH} characters` });
    return;
  }

  const { data, error } = await supabase
    .from("monthly_memos")
    .insert({
      memo_month,
      title: title.trim(),
      body: body.trim(),
      uid: req.user.id,
    })
    .select(MEMO_SELECT)
    .single();

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  res.status(201).json(toMemoResponse(data as MemoRow));
});

memoRouter.get("/:id", async (req, res) => {
  const id = parseMemoId(req.params.id);

  if (id == null) {
    res.status(400).json({ error: "invalid id" });
    return;
  }

  const { data, error } = await findMemo(id);

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  if (!data) {
    res.status(404).json({ error: "메모를 찾을 수 없습니다." });
    return;
  }

  res.json(toMemoResponse(data as MemoRow));
});

memoRouter.put("/:id", async (req, res) => {
  const id = parseMemoId(req.params.id);

  if (id == null) {
    res.status(400).json({ error: "invalid id" });
    return;
  }

  const { data: memo, error: findError } = await findMemo(id);

  if (findError) {
    res.status(500).json({ error: findError.message });
    return;
  }

  if (!memo) {
    res.status(404).json({ error: "메모를 찾을 수 없습니다." });
    return;
  }

  if (!requireMemoManagePermission(req.user, (memo as MemoRow).uid, res)) {
    return;
  }

  const { month, title, body } = req.body ?? {};

  const memo_month = month !== undefined ? monthToMemoMonth(month) : undefined;

  if (memo_month === null) {
    res.status(400).json({ error: "month must be in YYYY-MM format" });
    return;
  }

  if (title !== undefined) {
    if (typeof title !== "string" || title.trim() === "") {
      res.status(400).json({ error: "title is required" });
      return;
    }

    if (textLength(title.trim()) > TITLE_MAX_LENGTH) {
      res.status(400).json({
        error: `title must be at most ${TITLE_MAX_LENGTH} characters`,
      });
      return;
    }
  }

  if (body !== undefined) {
    if (typeof body !== "string" || body.trim() === "") {
      res.status(400).json({ error: "body is required" });
      return;
    }

    if (textLength(body.trim()) > BODY_MAX_LENGTH) {
      res.status(400).json({
        error: `body must be at most ${BODY_MAX_LENGTH} characters`,
      });
      return;
    }
  }

  const updates = {
    ...(memo_month !== undefined ? { memo_month } : {}),
    ...(title !== undefined ? { title: title.trim() } : {}),
    ...(body !== undefined ? { body: body.trim() } : {}),
  };

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "at least one field to update is required" });
    return;
  }

  const { data, error } = await supabase
    .from("monthly_memos")
    .update(updates)
    .eq("id", id)
    .select(MEMO_SELECT)
    .single();

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  res.json(toMemoResponse(data as MemoRow));
});

memoRouter.delete("/:id", async (req, res) => {
  const id = parseMemoId(req.params.id);

  if (id == null) {
    res.status(400).json({ error: "invalid id" });
    return;
  }

  const { data: memo, error: findError } = await findMemo(id);

  if (findError) {
    res.status(500).json({ error: findError.message });
    return;
  }

  if (!memo) {
    res.status(404).json({ error: "메모를 찾을 수 없습니다." });
    return;
  }

  if (!requireMemoManagePermission(req.user, (memo as MemoRow).uid, res)) {
    return;
  }

  const { error } = await supabase.from("monthly_memos").delete().eq("id", id);

  if (error) {
    res.status(500).json({ error: error.message });
    return;
  }

  res.status(204).send();
});
