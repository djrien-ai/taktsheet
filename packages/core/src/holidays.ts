import type { HolidayCountry } from "./types.js";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatIsoDate(year: number, month1: number, day: number): string {
  return `${year}-${pad2(month1)}-${pad2(day)}`;
}

export function parsePeriodYm(periodYm: string): { year: number; month1: number } {
  const year = Number(periodYm.slice(0, 4));
  const month1 = Number(periodYm.slice(4, 6));
  return { year, month1 };
}

export function getDaysInMonth(periodYm: string): string[] {
  const { year, month1 } = parsePeriodYm(periodYm);
  const count = new Date(Date.UTC(year, month1, 0)).getUTCDate();
  const days: string[] = [];
  for (let d = 1; d <= count; d++) {
    days.push(formatIsoDate(year, month1, d));
  }
  return days;
}

export function getDayOfWeekUtc(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 6=Sat
}

export function isWeekend(isoDate: string): boolean {
  const dow = getDayOfWeekUtc(isoDate);
  return dow === 0 || dow === 6;
}

/** Anonymous Gregorian algorithm for Easter Sunday */
function getEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addDaysUtc(date: Date, offset: number): string {
  const copy = new Date(date.getTime() + offset * 86400000);
  return formatIsoDate(copy.getUTCFullYear(), copy.getUTCMonth() + 1, copy.getUTCDate());
}

export function getPublicHolidays(year: number, country: HolidayCountry = "BE"): Record<string, string> {
  const easter = getEasterSunday(year);
  const easterMonday = addDaysUtc(easter, 1);
  const ascension = addDaysUtc(easter, 39);
  const whitMonday = addDaysUtc(easter, 50);

  if (country === "BE") {
    return {
      [`${year}-01-01`]: "New Year's Day",
      [easterMonday]: "Easter Monday",
      [`${year}-05-01`]: "Labour Day",
      [ascension]: "Ascension Day",
      [whitMonday]: "Whit Monday",
      [`${year}-07-21`]: "Belgian National Day",
      [`${year}-08-15`]: "Assumption of Mary",
      [`${year}-11-01`]: "All Saints' Day",
      [`${year}-11-11`]: "Armistice Day",
      [`${year}-12-25`]: "Christmas Day"
    };
  }

  if (country === "NL") {
    return {
      [`${year}-01-01`]: "New Year's Day",
      [easterMonday]: "Easter Monday",
      [`${year}-04-27`]: "King's Day",
      [`${year}-05-05`]: "Liberation Day",
      [ascension]: "Ascension Day",
      [whitMonday]: "Whit Monday",
      [`${year}-12-25`]: "Christmas Day",
      [`${year}-12-26`]: "Boxing Day"
    };
  }

  if (country === "FR") {
    return {
      [`${year}-01-01`]: "Jour de l'An",
      [easterMonday]: "Lundi de Paques",
      [`${year}-05-01`]: "Fete du Travail",
      [`${year}-05-08`]: "Victoire 1945",
      [ascension]: "Ascension",
      [whitMonday]: "Lundi de Pentecote",
      [`${year}-07-14`]: "Fete Nationale",
      [`${year}-08-15`]: "Assomption",
      [`${year}-11-01`]: "Toussaint",
      [`${year}-11-11`]: "Armistice",
      [`${year}-12-25`]: "Noel"
    };
  }

  if (country === "DE") {
    const goodFriday = addDaysUtc(easter, -2);
    return {
      [`${year}-01-01`]: "Neujahr",
      [goodFriday]: "Karfreitag",
      [easterMonday]: "Ostermontag",
      [`${year}-05-01`]: "Tag der Arbeit",
      [ascension]: "Christi Himmelfahrt",
      [whitMonday]: "Pfingstmontag",
      [`${year}-10-03`]: "Tag der Deutschen Einheit",
      [`${year}-12-25`]: "1. Weihnachtstag",
      [`${year}-12-26`]: "2. Weihnachtstag"
    };
  }

  return {
    [`${year}-01-01`]: "New Year's Day",
    [`${year}-07-04`]: "Independence Day",
    [`${year}-12-25`]: "Christmas Day"
  };
}

export function isWorkingDay(isoDate: string, country: HolidayCountry = "BE"): boolean {
  if (isWeekend(isoDate)) return false;
  const year = Number(isoDate.slice(0, 4));
  const holidays = getPublicHolidays(year, country);
  return !holidays[isoDate];
}

export function getWorkingDaysInMonth(periodYm: string, country: HolidayCountry = "BE"): string[] {
  return getDaysInMonth(periodYm).filter((d) => isWorkingDay(d, country));
}

export function countWorkingDaysBetween(
  fromIso: string,
  toIso: string,
  country: HolidayCountry = "BE"
): number {
  if (fromIso >= toIso) return 0;
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const cur = new Date(Date.UTC(fy, fm - 1, fd));
  const end = new Date(Date.UTC(ty, tm - 1, td));
  let count = 0;
  while (cur < end) {
    cur.setUTCDate(cur.getUTCDate() + 1);
    const iso = formatIsoDate(cur.getUTCFullYear(), cur.getUTCMonth() + 1, cur.getUTCDate());
    if (isWorkingDay(iso, country)) count++;
  }
  return count;
}

/**
 * Default FinOps cutoff algorithm:
 * - Consultant cutoff: 2nd working day of M+1
 * - Approver cutoff: 3rd working day of M+1
 */
export function proposeWorkingDayCutoffs(
  periodYm: string,
  country: HolidayCountry = "BE",
  consultantNthWorkingDay = 2,
  approverOffsetWorkingDays = 1
): { consultantCutoff: string; approverCutoff: string } {
  const { year, month1 } = parsePeriodYm(periodYm);
  const nextYear = month1 === 12 ? year + 1 : year;
  const nextMonth = month1 === 12 ? 1 : month1 + 1;
  const nextPeriodYm = `${nextYear}${pad2(nextMonth)}`;
  const workingDays = getWorkingDaysInMonth(nextPeriodYm, country);

  const consultantCutoff = workingDays[Math.max(0, consultantNthWorkingDay - 1)] ?? `${nextYear}-${pad2(nextMonth)}-02`;
  const approverCutoff =
    workingDays[Math.max(0, consultantNthWorkingDay - 1 + approverOffsetWorkingDays)] ??
    `${nextYear}-${pad2(nextMonth)}-03`;

  return { consultantCutoff, approverCutoff };
}

export function shiftPeriodYm(periodYm: string, deltaMonths: number): string {
  const { year, month1 } = parsePeriodYm(periodYm);
  const total = year * 12 + (month1 - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}${pad2(nm)}`;
}

export interface CalendarWeek {
  index: number;
  label: string;
  days: string[];
}

export function getWeeksInMonth(periodYm: string): CalendarWeek[] {
  const days = getDaysInMonth(periodYm);
  const weeks: CalendarWeek[] = [];
  let current: string[] = [];

  for (const day of days) {
    const dow = getDayOfWeekUtc(day); // 0=Sun, 1=Mon
    if (current.length > 0 && dow === 1) {
      weeks.push({ index: weeks.length + 1, label: "", days: current });
      current = [];
    }
    current.push(day);
  }
  if (current.length > 0) {
    weeks.push({ index: weeks.length + 1, label: "", days: current });
  }

  const monthShort = new Date(Date.UTC(Number(periodYm.slice(0, 4)), Number(periodYm.slice(4, 6)) - 1, 1))
    .toLocaleString("en-US", { month: "short", timeZone: "UTC" });

  return weeks.map((w) => {
    const firstDay = Number(w.days[0].slice(8, 10));
    const lastDay = Number(w.days[w.days.length - 1].slice(8, 10));
    return {
      ...w,
      label: `W${w.index}: ${firstDay}-${lastDay} ${monthShort}`
    };
  });
}
