import { CASE_INSENSITIVE } from "@/lib/db/indexes";
import { getAdminDb, getUserDb } from "@/lib/db/get-db";

export type UserEventSummary = {
  /** Same lists as the Participant Details sub-pages (Events Registered, …). */
  registered: number;
  attended: number;
  organized: number;
  saved: number;
  certificates: number;
  feedback: number;
  /** Admin accounts: what they did as an admin. */
  approved: number;
  rejected: number;
  certificatesGenerated: number;
  reportsGenerated: number;
};

export type UserRecentActivity = { type: string; title: string; at: string };

/**
 * Event Summary + Recent Account Activity for the admin Participant Details
 * page (those boxes used to show the page design's zeros and sample items).
 */
export async function buildUserEventSummary(emailInput: string): Promise<{
  eventSummary: UserEventSummary;
  recentActivity: UserRecentActivity[];
}> {
  const email = String(emailInput || "").trim();
  const zero: UserEventSummary = {
    registered: 0,
    attended: 0,
    organized: 0,
    saved: 0,
    certificates: 0,
    feedback: 0,
    approved: 0,
    rejected: 0,
    certificatesGenerated: 0,
    reportsGenerated: 0,
  };
  if (!email) return { eventSummary: zero, recentActivity: [] };

  const [userDb, adminDb] = await Promise.all([getUserDb(), getAdminDb()]);
  const ci = { collation: CASE_INSENSITIVE };
  const count = (db: typeof userDb, name: string, filter: Record<string, unknown>) =>
    db.collection(name).countDocuments(filter, ci).catch(() => 0);
  const eventDbs = userDb.databaseName === adminDb.databaseName ? [userDb] : [adminDb, userDb];

  const [
    registered,
    attendedIds,
    organizedIds,
    savedDoc,
    certificates,
    feedback,
    approved,
    rejected,
    certificatesGenerated,
    reportsGenerated,
    activities,
  ] = await Promise.all([
    count(userDb, "event_registrations", { email }),
    // Attended = tapped out (or qualified); a tap-in alone is undertime, not attendance.
    userDb
      .collection("attendance_records")
      .distinct(
        "eventId",
        {
          email,
          $or: [
            { action: "out" },
            { qualifiedForCertificate: true },
            { attendanceMinutes: { $gt: 0 } },
          ],
        },
        ci,
      )
      .catch(() => []),
    Promise.all(
      eventDbs.map((db) =>
        db.collection("events").distinct("_id", { organizerEmail: email }, ci).catch(() => []),
      ),
    ),
    userDb.collection("saved_events").findOne({ email }, { ...ci, projection: { eventIds: 1 } }).catch(() => null),
    count(userDb, "certificates", { email }),
    count(userDb, "feedback_entries", { email }),
    count(userDb, "user_activities", { actorEmail: email, type: "event_approved" }),
    count(userDb, "user_activities", { actorEmail: email, type: "event_rejected" }),
    count(userDb, "certificates", { generatedBy: email }),
    count(userDb, "admin_reports", { generatedByEmail: email }),
    userDb
      .collection("user_activities")
      .find({ actorEmail: email }, { ...ci, projection: { type: 1, targetTitle: 1, createdAt: 1 } })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray()
      .catch(() => []),
  ]);

  // An event can be in both databases: count it once.
  const organized = new Set(organizedIds.flat().map((id) => String(id))).size;
  const saved = Array.isArray(savedDoc?.eventIds) ? new Set(savedDoc.eventIds.map(String)).size : 0;

  return {
    eventSummary: {
      registered,
      attended: attendedIds.filter(Boolean).length,
      organized,
      saved,
      certificates,
      feedback,
      approved,
      rejected,
      certificatesGenerated,
      reportsGenerated,
    },
    recentActivity: activities.map((row) => ({
      type: String(row.type || ""),
      title: String(row.targetTitle || ""),
      at: String(row.createdAt || ""),
    })),
  };
}
