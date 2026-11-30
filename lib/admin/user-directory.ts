import type { Db } from "mongodb";
import { CASE_INSENSITIVE } from "@/lib/db/indexes";
import {
  filterRange,
  inRange,
  matchesCourse,
  matchesOrganization,
  type AdminListFilters,
} from "@/lib/admin/filter-match";

export type UserDirectorySort = "newest" | "name-asc" | "name-desc";

export type UserDirectoryRow = {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Latest logged activity (user_registered, user_login, event_joined, …). */
  activityType: string;
  activityAt: string;
  createdAt: string;
};

type UserDoc = {
  _id: unknown;
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
  course?: string;
  organizationPart?: string;
  createdAt?: string;
  lastLoginAt?: string;
};

const fullName = (user: UserDoc) =>
  `${String(user.firstName || "").trim()} ${String(user.lastName || "").trim()}`.trim() ||
  String(user.email || "");

/**
 * One page of the admin Users list (students, faculty, organizers — no admins),
 * filtered by the filter bar. A time range keeps people who signed up, signed
 * in or did anything in that range.
 */
export async function loadUserDirectoryPage(
  db: Db,
  options: { page: number; pageSize: number; sort: UserDirectorySort; filters: AdminListFilters },
) {
  const { filters } = options;
  const users = (await db
    .collection("users")
    .find(
      { role: { $nin: ["admin", "super-admin"] } },
      {
        projection: {
          firstName: 1,
          lastName: 1,
          email: 1,
          role: 1,
          course: 1,
          organizationPart: 1,
          createdAt: 1,
          lastLoginAt: 1,
        },
      },
    )
    .toArray()) as UserDoc[];

  const range = filterRange(filters);
  let activeEmails: Set<string> | null = null;
  if (range) {
    const emails = await db.collection("user_activities").distinct("actorEmail", {
      createdAt: { $gte: new Date(range.start).toISOString(), $lt: new Date(range.end).toISOString() },
    });
    activeEmails = new Set(emails.map((email) => String(email || "").trim().toLowerCase()));
  }

  let list = users.filter((user) => {
    if (range) {
      const email = String(user.email || "").trim().toLowerCase();
      const inPeriod =
        inRange(user.createdAt, range) || inRange(user.lastLoginAt, range) || activeEmails?.has(email);
      if (!inPeriod) return false;
    }
    if (filters.organization && !matchesOrganization(user.organizationPart, filters.organization)) return false;
    if (filters.course && !matchesCourse(user.course, filters.course)) return false;
    return true;
  });

  if (options.sort === "newest") {
    list = list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  } else {
    const dir = options.sort === "name-desc" ? -1 : 1;
    list = list.sort(
      (a, b) => fullName(a).localeCompare(fullName(b), undefined, { sensitivity: "base" }) * dir,
    );
  }

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / options.pageSize));
  const page = Math.min(Math.max(1, options.page), pages);
  const slice = list.slice((page - 1) * options.pageSize, page * options.pageSize);

  // Latest activity for the people on this page only (a handful of indexed lookups).
  const activities = db.collection("user_activities");
  const rows: UserDirectoryRow[] = await Promise.all(
    slice.map(async (user) => {
      const email = String(user.email || "").trim();
      const latest = email
        ? await activities
            .find({ actorEmail: email }, { collation: CASE_INSENSITIVE, projection: { type: 1, createdAt: 1 } })
            .sort({ createdAt: -1 })
            .limit(1)
            .next()
            .catch(() => null)
        : null;
      return {
        id: String(user._id),
        name: fullName(user),
        email,
        role: String(user.role || "student"),
        activityType: String(latest?.type || "user_registered"),
        activityAt: String(latest?.createdAt || user.createdAt || ""),
        createdAt: String(user.createdAt || ""),
      };
    }),
  );

  return { users: rows, total, page, pages, pageSize: options.pageSize };
}
