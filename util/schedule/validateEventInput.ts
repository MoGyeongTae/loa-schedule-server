// 일정(POST/PUT /api/schedule/events) 본문 필드의 타입·형식·길이 검사.
// 잘못된 값이 DB까지 가서 500이 나지 않도록, 라우트에서 먼저 400으로 돌려보낸다.
// "" / null / undefined 는 검사하지 않는다(기존처럼 emptyToNull 로 null 처리되거나, PUT에서 "안 보냄"으로 처리됨).

export const NAME_MAX_LENGTH = 100;
export const EVENT_OPTIONS_MAX_BYTES = 4096;

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
// 형식 수준 검사만 한다(존재하지 않는 날짜까지 막는 엄격한 검사는 하지 않음).
const DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/;

type EventFields = {
  name?: unknown;
  start_time?: unknown;
  end_time?: unknown;
  week_days?: unknown;
  event_options?: unknown;
  event_date?: unknown;
};

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateTime(field: string, value: unknown): string | null {
  if (isEmpty(value)) {
    return null;
  }
  if (typeof value !== "string" || !TIME_PATTERN.test(value)) {
    return `${field} must be in HH:MM or HH:MM:SS format`;
  }
  return null;
}

function validateWeekDays(value: unknown): string | null {
  if (isEmpty(value)) {
    return null;
  }
  if (
    !Array.isArray(value) ||
    !value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)
  ) {
    return "week_days must be an array of integers from 0 to 6";
  }
  if (value.length > 7) {
    return "week_days must have at most 7 items";
  }
  if (new Set(value).size !== value.length) {
    return "week_days must not contain duplicate days";
  }
  return null;
}

function validateEventOptions(value: unknown): string | null {
  if (isEmpty(value)) {
    return null;
  }
  if (!isPlainObject(value)) {
    return "event_options must be a JSON object";
  }
  const size = Buffer.byteLength(JSON.stringify(value), "utf8");
  if (size > EVENT_OPTIONS_MAX_BYTES) {
    return `event_options must be at most ${EVENT_OPTIONS_MAX_BYTES} bytes when serialized`;
  }
  return null;
}

function validateEventDate(value: unknown): string | null {
  if (isEmpty(value)) {
    return null;
  }
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    return "event_date must be a date string like YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS+09:00";
  }
  return null;
}

/**
 * name(보낸 경우) 길이와 name 외 필드 형식을 검사한다.
 * name 의 필수 여부·공백 검사는 라우트가 이미 하므로 여기서는 길이만 본다.
 * 문제가 있으면 영어 오류 메시지를, 없으면 null 을 돌려준다.
 */
export function validateEventFields(fields: EventFields): string | null {
  if (
    typeof fields.name === "string" &&
    fields.name.length > NAME_MAX_LENGTH
  ) {
    return `name must be at most ${NAME_MAX_LENGTH} characters`;
  }

  return (
    validateTime("start_time", fields.start_time) ??
    validateTime("end_time", fields.end_time) ??
    validateWeekDays(fields.week_days) ??
    validateEventOptions(fields.event_options) ??
    validateEventDate(fields.event_date)
  );
}
