// 엄격한 ISO 8601 날짜/시각 검사.
// 허용 형식: YYYY-MM-DD 또는 YYYY-MM-DDTHH:mm[:ss[.sss]](Z|±HH:mm)
// (dayjs().toISOString() → "2026-12-01T00:00:00.000Z", dayjs().format() → "2026-12-01T00:00:00+09:00")
const ISO_DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-](\d{2}):(\d{2})))?$/;

function daysInMonth(year: number, month: number): number {
  // Date.UTC의 day 0은 이전 달의 마지막 날이다.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * 엄격한 ISO 8601 문자열이고 실제로 있는 날짜/시각이면 UTC 기준 정규화 ISO 문자열
 * (예 "2026-12-01T00:00:00.000Z")을 돌려주고, 아니면 null을 돌려준다.
 * 날짜만 있으면(YYYY-MM-DD) UTC 자정으로 본다(Date.parse와 같은 해석).
 */
export function parseIsoDate(value: string): string | null {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const [, y, mo, d, h, mi, s, , zone, oh, om] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);

  if (year < 1 || month < 1 || month > 12) {
    return null;
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    return null;
  }

  if (h !== undefined) {
    if (Number(h) > 23 || Number(mi) > 59) {
      return null;
    }
    if (s !== undefined && Number(s) > 59) {
      return null;
    }
    if (zone !== "Z" && (Number(oh) > 23 || Number(om) > 59)) {
      return null;
    }
  }

  const time = Date.parse(value);
  if (Number.isNaN(time)) {
    return null;
  }

  return new Date(time).toISOString();
}
