import type { Db } from "mongodb";
import { canonicalCourse, matchesAnyCourse } from "@/lib/admin/filter-match";

export type CourseEligibility =
  | { ok: true }
  | { ok: false; openTo: string; courseLabel: string };

/**
 * "Who can attend this Event": may an account with this course join?
 *
 * Open when the event lists no courses, lists "ALL PROGRAM", or lists nothing
 * we recognise. Accounts with no course (or one we can't recognise) are let
 * through too — we can't tell their program, and blocking them would lock out
 * every student who never filled in a course. A degree and its majors match
 * each other (a BSBA event is open to BSBA-FM students and vice versa).
 */
export function courseEligibility(allowedCourses: unknown, userCourse: unknown): CourseEligibility {
  const tags = (Array.isArray(allowedCourses) ? allowedCourses : [])
    .map((tag) => String(tag || "").trim())
    .filter(Boolean);
  const recognised = tags.filter((tag) => canonicalCourse(tag));
  if (recognised.length < tags.length && tags.some((tag) => /^all\b/i.test(tag))) return { ok: true };
  if (!recognised.length) return { ok: true };

  const course = canonicalCourse(userCourse);
  if (!course) return { ok: true };
  if (matchesAnyCourse(recognised, course)) return { ok: true };
  return { ok: false, openTo: recognised.join(", "), courseLabel: course };
}

/** An organizer's invitation lets a student in even when their course isn't listed. */
export async function hasEventInvitation(userDb: Db, eventId: string, email: string) {
  const invitation = await userDb.collection("event_invitations").findOne(
    { eventId, email: String(email || "").trim().toLowerCase() },
    { projection: { status: 1 } },
  );
  return Boolean(invitation) && !/declin|revok|cancel/i.test(String(invitation?.status || ""));
}
