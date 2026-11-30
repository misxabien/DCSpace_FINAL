/**
 * Shared rules for the admin filter bar (Today / This Week / This Month /
 * This Year / All Time, Select Date, Select Organization, Select Course) on
 * the Users, Certificates and Feedback pages. Safe on server and client.
 */
import { COURSE_LABELS } from "@/lib/labels/academic";

export type FilterPeriod = "today" | "week" | "month" | "year" | "all";

export type AdminListFilters = {
  period?: FilterPeriod;
  /** A picked day, YYYY-MM-DD (campus calendar). Takes over from `period`. */
  date?: string;
  /** Organization label from the menu, e.g. "BSIT - Domini Xode". */
  organization?: string;
  /** Course label from the menu, e.g. "BS Information Technology". */
  course?: string;
};

export function parsePeriod(value: unknown): FilterPeriod {
  const text = String(value || "").trim().toLowerCase();
  return text === "today" || text === "week" || text === "month" || text === "year" ? text : "all";
}

// ─── Dates ──────────────────────────────────────────────────────────────────

/** Campus time (Asia/Manila) is UTC+8 all year — no daylight saving. */
const CAMPUS_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const campusMidnight = (year: number, month: number, day: number) =>
  Date.UTC(year, month, day) - CAMPUS_OFFSET_MS;

/**
 * [start, end) in epoch ms for the picked day or period, on campus time.
 * Periods roll back from today, the way people read them ("4 days ago" is
 * this week): This Week = today and the 6 days before, This Month = the
 * last 30 days, This Year = the last 365 days. null = no limit.
 */
export function filterRange(
  filters: Pick<AdminListFilters, "period" | "date">,
  now = Date.now(),
): { start: number; end: number } | null {
  const picked = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(filters.date || "").trim());
  if (picked) {
    const start = campusMidnight(Number(picked[1]), Number(picked[2]) - 1, Number(picked[3]));
    return { start, end: start + DAY_MS };
  }
  // Campus wall-clock time, read through the UTC getters.
  const local = new Date(now + CAMPUS_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  // Through the end of today on campus time.
  const end = campusMidnight(y, m, d + 1);
  switch (filters.period) {
    case "today":
      return { start: campusMidnight(y, m, d), end };
    case "week":
      return { start: campusMidnight(y, m, d - 6), end };
    case "month":
      return { start: campusMidnight(y, m, d - 29), end };
    case "year":
      return { start: campusMidnight(y, m, d - 364), end };
    default:
      return null;
  }
}

/** Is this timestamp inside the range? (No range = always.) */
export function inRange(value: unknown, range: { start: number; end: number } | null) {
  if (!range) return true;
  const time = value instanceof Date ? value.getTime() : new Date(String(value || "")).getTime();
  return Number.isFinite(time) && time >= range.start && time < range.end;
}

/**
 * Event times are saved without a zone ("2026-11-17T08:00") and mean campus
 * time; read them that way on the server too (which runs on UTC).
 */
export function campusTime(value: unknown): number {
  const text = String(value || "").trim();
  if (!text) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(text)) {
    const [day, time = "00:00"] = text.split("T");
    return Date.parse(`${day}T${time.length === 5 ? `${time}:00` : time}+08:00`);
  }
  return new Date(text).getTime();
}

// ─── Organizations ──────────────────────────────────────────────────────────

const words = (value: unknown) =>
  String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The menu lists "BSIT - Domini Xode" or "BSA/BSAIS - Junior Philippine
 * Institute of Accountants (JPIA)", but the organization on an account is
 * free text typed at sign-up ("Domini Xode", "JPIA", "bsit - domini xode").
 */
export function matchesOrganization(value: unknown, selected: string | undefined) {
  if (!selected) return true;
  const typed = words(value);
  if (!typed) return false;
  const label = String(selected);
  const dash = label.indexOf(" - ");
  const codes = dash > 0 ? label.slice(0, dash).split(/[/,]/).map(words).filter(Boolean) : [];
  const rest = dash > 0 ? label.slice(dash + 3) : label;
  const acronyms = Array.from(rest.matchAll(/\(([^)]+)\)/g), (match) => words(match[1])).filter(Boolean);
  const name = words(rest.replace(/\([^)]*\)/g, " "));
  const typedWords = typed.split(" ");

  if (name && (typed.includes(name) || (typed.length >= 4 && name.includes(typed)))) return true;
  if (acronyms.some((acronym) => typedWords.includes(acronym))) return true;
  // Only the program code typed ("BSIT").
  return codes.some((code) => typed === code);
}

// ─── Courses ────────────────────────────────────────────────────────────────

/**
 * Every spelling of each course in the menu: event course tags ("BSIT",
 * "BSBA-FM"), sign-up codes ("bs-information-technology") and their labels.
 */
const COURSE_ALIASES: Array<[string, string[]]> = [
  ["BS Accountancy", ["BSA", "bs-accountancy"]],
  ["BS Accounting Information System", ["BSAIS", "bs-accounting-information-system"]],
  ["BS Psychology", ["BS PSYCH", "bs-psychology"]],
  ["Bachelor of Elementary Education", ["BEED"]],
  ["Bachelor of Secondary Education", ["BSED"]],
  ["BS Information Technology", ["BSIT", "bs-information-technology"]],
  ["Bachelor of Multimedia Arts", ["BMMA", "bma"]],
  ["BA Communication", ["BA COMM", "bacomm", "ba-communication"]],
  ["BS Business Administration", ["BSBA"]],
  ["Major in Financial Management", ["BSBA-FM", "bsba-financial-management"]],
  ["Major in Marketing Management", ["BSBA-MM", "bsba-marketing-management"]],
  [
    "Major in Human Resource Development Management",
    ["BSBA-HRDM", "bsba-human-resource-development-management", "bsba-human-resource-management"],
  ],
  ["Major in Operations Management", ["BSBA-OM", "bsba-operations-management"]],
  ["BS Tourism Management", ["BSTM", "bs-tourism-management"]],
  ["BS Hospitality Management", ["BSHM"]],
  ["Specialization in Cruiseline Operations", ["BSHM-CLO", "bshm-cruiseline-operations"]],
  [
    "Specialization in Culinary Arts and Kitchen Operations",
    ["BSHM-CAKO", "bshm-culinary-arts-kitchen-operations"],
  ],
  ["BS Nursing", ["BSN", "bs-nursing"]],
  ["BS Physical Therapy", ["BSPT", "bs-physical-therapy"]],
  ["BS Radiologic Technology", ["BSRT", "bs-radiologic-technology"]],
  ["BS Pharmacy", ["BS PHARM", "bs-pharmacy"]],
  ["BS Medical Laboratory Science (Medical Technology)", ["BSMLS", "bs-medical-laboratory-science"]],
  ["BS Biology", ["BS BIO", "bs-biology"]],
];

/** Majors and specializations belong to their degree. */
const COURSE_PARENT: Record<string, string> = {
  "Major in Financial Management": "BS Business Administration",
  "Major in Marketing Management": "BS Business Administration",
  "Major in Human Resource Development Management": "BS Business Administration",
  "Major in Operations Management": "BS Business Administration",
  "Specialization in Cruiseline Operations": "BS Hospitality Management",
  "Specialization in Culinary Arts and Kitchen Operations": "BS Hospitality Management",
};

const compact = (value: unknown) => words(value).replace(/ /g, "");

const COURSE_BY_KEY = (() => {
  const map = new Map<string, string>();
  for (const [menu, aliases] of COURSE_ALIASES) {
    map.set(compact(menu), menu);
    for (const alias of aliases) {
      map.set(compact(alias), menu);
      const label = COURSE_LABELS[alias.toLowerCase()];
      if (label) map.set(compact(label), menu);
    }
  }
  return map;
})();

/** The menu course a stored value stands for ("" when unknown). */
export function canonicalCourse(value: unknown) {
  return COURSE_BY_KEY.get(compact(value)) || "";
}

const isAllPrograms = (value: unknown) => /^(all|allprograms?|allcourses?)$/.test(compact(value));

/**
 * Does a stored course (an account's course, or one of an event's course
 * tags) match the course picked in the menu? A degree and its majors match
 * each other: a BSBA event is open to Financial Management majors, and
 * "BS Business Administration" lists every BSBA major.
 */
export function matchesCourse(value: unknown, selected: string | undefined) {
  if (!selected) return true;
  if (isAllPrograms(value)) return true;
  const course = canonicalCourse(value);
  if (!course) return false;
  return course === selected || COURSE_PARENT[course] === selected || COURSE_PARENT[selected] === course;
}

/** For events: no course tags means open to every course. */
export function matchesAnyCourse(values: unknown, selected: string | undefined) {
  if (!selected) return true;
  const list = Array.isArray(values) ? values : [];
  if (!list.length) return true;
  return list.some((value) => matchesCourse(value, selected));
}
