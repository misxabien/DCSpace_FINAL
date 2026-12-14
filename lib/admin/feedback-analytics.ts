import type { Db } from "mongodb";
import { eventsCollection } from "@/lib/events/types";
import { feedbackCollection } from "@/lib/user-server/activity";
import { getUserDb } from "@/lib/user-server/get-user-db";
import { registrationsCollection } from "@/lib/user-server/portal";
import {
  filterRange,
  inRange,
  matchesCourse,
  matchesOrganization,
} from "@/lib/admin/filter-match";

export type FeedbackCategoryRating = {
  label: string;
  subtitle: string;
  avgRating: number;
  count: number;
};

export type FeedbackEventStatus = {
  eventId: string;
  title: string;
  status: string;
  responses: number;
  target: number;
  avgRating: number;
  progress: number;
  collectionStatus: "collecting" | "analysis_done" | "pending";
};

export type FeedbackAnalytics = {
  totalResponses: number;
  avgRating: number;
  responseRate: number;
  categories: FeedbackCategoryRating[];
  events: FeedbackEventStatus[];
  recent: Array<{
    id: string;
    type: string;
    eventId: string;
    eventName: string;
    submittedBy: string;
    dateLabel: string;
    rating: number;
    comment: string;
    phase: string;
    category: string;
    status: string;
  }>;
  systemFeedback: Array<{
    id: string;
    title: string;
    submittedBy: string;
    dateLabel: string;
    rating: number;
    comment: string;
    status: string;
  }>;
};

type FeedbackDoc = {
  _id?: unknown;
  type?: unknown;
  rating?: unknown;
  comment?: unknown;
  eventId?: unknown;
  eventTitle?: unknown;
  eventName?: unknown;
  email?: unknown;
  userName?: unknown;
  createdAt?: unknown;
};

function formatDateLabel(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || "—";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function averageRating(rows: Array<{ rating?: unknown }>) {
  const ratings = rows
    .map((row) => Number(row.rating || 0))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!ratings.length) return 0;
  return Number((ratings.reduce((sum, value) => sum + value, 0) / ratings.length).toFixed(1));
}

function collectionStatusForEvent(status: string, progress: number): FeedbackEventStatus["collectionStatus"] {
  const normalized = String(status || "").toLowerCase();
  // Nothing to analyse until at least one response is in.
  if (normalized === "completed") return progress > 0 ? "analysis_done" : "collecting";
  if (normalized === "live" || normalized === "approved") {
    return progress >= 100 ? "analysis_done" : "collecting";
  }
  return "pending";
}

export type FeedbackAnalyticsFilters = {
  period?: "today" | "week" | "month" | "year" | "all";
  date?: string;
  organization?: string;
  course?: string;
  eventId?: string;
};


/** Aggregate real user feedback from MongoDB for admin analysis panels. */
export async function loadFeedbackAnalytics(
  filters: FeedbackAnalyticsFilters = {},
  db?: Db,
): Promise<FeedbackAnalytics> {
  const database = db || (await getUserDb());
  const [feedbackDocsRaw, registrationDocsRaw, eventDocs, users] = await Promise.all([
    // Only the fields used below: uploaded photos, registration files and event
    // attachments (posters, templates) can be megabytes each.
    feedbackCollection(database)
      .find({}, { projection: { media: 0 } })
      .sort({ createdAt: -1 })
      .limit(1000)
      .toArray() as Promise<FeedbackDoc[]>,
    registrationsCollection(database)
      .find({ status: { $in: ["joined", "approved"] } }, { projection: { eventId: 1, email: 1 } })
      .limit(5000)
      .toArray(),
    eventsCollection(database)
      .find({ status: { $in: ["approved", "live", "completed"] } }, { projection: { title: 1, status: 1 } })
      .sort({ updatedAt: -1 })
      .limit(200)
      .toArray(),
    database
      .collection("users")
      .find({ role: { $nin: ["admin", "super-admin"] } })
      .project({ email: 1, course: 1, organizationPart: 1 })
      .toArray(),
  ]);

  const userByEmail = new Map(
    users.map((user) => [
      String(user.email || "").trim().toLowerCase(),
      {
        course: String(user.course || "").trim(),
        organization: String(user.organizationPart || "").trim(),
      },
    ]),
  );

  // Today / This Week / This Month / This Year or a picked day, on campus time.
  const range = filterRange(filters);
  let feedbackDocs = feedbackDocsRaw.filter((row) => inRange(row.createdAt, range));

  if (filters.organization) {
    feedbackDocs = feedbackDocs.filter((row) => {
      const profile = userByEmail.get(String(row.email || "").trim().toLowerCase());
      return matchesOrganization(profile?.organization, filters.organization);
    });
  }

  if (filters.course) {
    feedbackDocs = feedbackDocs.filter((row) => {
      const profile = userByEmail.get(String(row.email || "").trim().toLowerCase());
      return matchesCourse(profile?.course, filters.course);
    });
  }

  if (filters.eventId) {
    feedbackDocs = feedbackDocs.filter(
      (row) => String(row.eventId || "").trim() === filters.eventId,
    );
  }

  const registrationDocs = filters.eventId
    ? registrationDocsRaw.filter((row) => String(row.eventId || "").trim() === filters.eventId)
    : registrationDocsRaw;

  const totalResponses = feedbackDocs.length;
  const avgRating = averageRating(feedbackDocs);

  const feedbackByEvent = new Map<string, typeof feedbackDocs>();
  for (const row of feedbackDocs) {
    const eventId = String(row.eventId || "").trim();
    if (!eventId) continue;
    const bucket = feedbackByEvent.get(eventId) || [];
    bucket.push(row);
    feedbackByEvent.set(eventId, bucket);
  }

  const registrationsByEvent = new Map<string, typeof registrationDocs>();
  for (const row of registrationDocs) {
    const eventId = String(row.eventId || "").trim();
    if (!eventId) continue;
    const bucket = registrationsByEvent.get(eventId) || [];
    bucket.push(row);
    registrationsByEvent.set(eventId, bucket);
  }

  const feedbackEmails = new Set(
    feedbackDocs.map((row) => String(row.email || "").trim().toLowerCase()).filter(Boolean),
  );
  const registeredEmails = new Set(
    registrationDocs.map((row) => String(row.email || "").trim().toLowerCase()).filter(Boolean),
  );
  const responseRate =
    registeredEmails.size > 0
      ? Math.min(100, Math.round((feedbackEmails.size / registeredEmails.size) * 100))
      : totalResponses > 0
        ? 100
        : 0;

  const byType = new Map<string, typeof feedbackDocs>();
  for (const row of feedbackDocs) {
    const type = String(row.type || "General Feedback").trim() || "General Feedback";
    const bucket = byType.get(type) || [];
    bucket.push(row);
    byType.set(type, bucket);
  }

  const categories: FeedbackCategoryRating[] = [...byType.entries()]
    .map(([type, rows]) => ({
      label: type.toUpperCase(),
      subtitle: `${rows.length} response${rows.length === 1 ? "" : "s"}`,
      avgRating: averageRating(rows),
      count: rows.length,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const eventTitleById = new Map(
    eventDocs.map((event) => [String(event._id), String(event.title || "Event")]),
  );
  const eventStatusById = new Map(
    eventDocs.map((event) => [String(event._id), String(event.status || "")]),
  );

  const eventIds = new Set<string>([
    ...feedbackByEvent.keys(),
    ...(filters.eventId ? [filters.eventId] : eventDocs.map((event) => String(event._id))),
  ]);

  const events: FeedbackEventStatus[] = [...eventIds]
    .map((eventId) => {
      const rows = feedbackByEvent.get(eventId) || [];
      const registrations = registrationsByEvent.get(eventId) || [];
      const target = Math.max(registrations.length, rows.length, 1);
      const responses = rows.length;
      const progress = Math.min(100, Math.round((responses / target) * 100));
      const status = eventStatusById.get(eventId) || (responses > 0 ? "completed" : "approved");
      return {
        eventId,
        title:
          eventTitleById.get(eventId) ||
          String(rows[0]?.eventTitle || rows[0]?.eventName || "Event"),
        status,
        responses,
        target: registrations.length || target,
        avgRating: averageRating(rows),
        progress,
        collectionStatus: collectionStatusForEvent(status, progress),
      };
    })
    .filter((event) => event.responses > 0 || ["live", "approved", "completed"].includes(event.status))
    .sort((a, b) => {
      if (b.responses !== a.responses) return b.responses - a.responses;
      return b.progress - a.progress;
    })
    .slice(0, 12);

  return {
    totalResponses,
    avgRating,
    responseRate,
    categories,
    events,
    recent: feedbackDocs.slice(0, 20).map((row) => ({
      id: String(row._id || ""),
      type: String(row.type || "General Feedback"),
      eventId: String(row.eventId || ""),
      eventName: String(row.eventTitle || row.eventName || "—"),
      submittedBy: String(row.userName || row.email || "User"),
      dateLabel: formatDateLabel(String(row.createdAt || "")),
      rating: Number(row.rating || 0),
      comment: String(row.comment || ""),
      phase: String((row as Record<string, unknown>).phase || ""),
      category: String((row as Record<string, unknown>).category || ""),
      status: String((row as Record<string, unknown>).status || ""),
    })),
    /** Every system-related report (Super Admin review list), newest first. */
    systemFeedback: feedbackDocs
      .filter((row) => {
        const r = row as Record<string, unknown>;
        return r.category === "system" || String(r.type || "").toLowerCase().startsWith("system");
      })
      .map((row) => {
        const r = row as Record<string, unknown>;
        return {
          id: String(r._id || ""),
          title: String(r.title || "Feedback"),
          submittedBy: String(r.userName || r.email || "User"),
          dateLabel: formatDateLabel(String(r.createdAt || "")),
          rating: Number(r.rating || 0),
          comment: String(r.comment || ""),
          status: String(r.status || "new"),
        };
      }),
  };
}
