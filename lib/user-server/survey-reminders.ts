import { ObjectId } from "mongodb";
import { getAdminDb, getUserDb } from "@/lib/db/get-db";
import { campusTime } from "@/lib/admin/filter-match";
import { notificationsCollection, registrationsCollection } from "@/lib/user-server/portal";
import { eventsCollection } from "@/lib/events/types";
import { mergeEventDocs, type EventDoc } from "@/lib/events/find-event";

/**
 * Post-event survey reminders.
 *
 * Students who tapped into an event that is now completed, and who have not
 * answered its post-event survey, get up to two reminders in their
 * notifications: one a day after the survey notice, and a last one two days
 * after that. Reminders stop as soon as they answer, when an admin pauses or
 * closes the event's feedback, or once the event ended more than a week ago.
 *
 * There is no scheduler: this runs when the student's app checks their
 * notifications (the bell polls it), so reminders appear the next time they
 * open DC Space.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_REMINDER_AFTER_MS = DAY_MS;
const LAST_REMINDER_AFTER_MS = 2 * DAY_MS;
const STOP_AFTER_EVENT_END_MS = 7 * DAY_MS;
/** The bell polls every few seconds; look at most once per window per student. */
const POLL_WINDOW_MS = 5 * 60 * 1000;

const SURVEY_NOTICE = "survey-post";
const FIRST_REMINDER = "survey-reminder";
const LAST_REMINDER = "survey-reminder-final";

const lastRun = new Map<string, number>();

type EventRow = {
  _id: ObjectId;
  title?: string;
  status?: string;
  startsAt?: string;
  endsAt?: string;
  date?: string;
  endTime?: string;
  updatedAt?: string;
  feedbackStatus?: string;
};

/** When the event ended: its end time, else its start, else when it was last changed. */
function eventEndedAt(event: EventRow) {
  const day = String(event.date || "").trim();
  const clock = String(event.endTime || "").trim();
  const candidates = [
    event.endsAt,
    /^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d{2}:\d{2}$/.test(clock) ? `${day}T${clock}` : "",
    event.startsAt,
  ];
  for (const value of candidates) {
    const time = campusTime(value);
    if (Number.isFinite(time)) return time;
  }
  return new Date(String(event.updatedAt || "")).getTime();
}

export async function ensureSurveyReminders(
  email: string,
  options: { throttle?: boolean; now?: number } = {},
): Promise<number> {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) return 0;
  const now = options.now ?? Date.now();
  if (options.throttle) {
    if (now - (lastRun.get(normalized) || 0) < POLL_WINDOW_MS) return 0;
    lastRun.set(normalized, now);
  }

  const userDb = await getUserDb();
  // Events this student actually tapped into recently (no-shows are not reminded).
  const since = new Date(now - STOP_AFTER_EVENT_END_MS - 3 * DAY_MS).toISOString();
  const taps = await userDb
    .collection("attendance_records")
    .find({ email: normalized, action: "in", createdAt: { $gte: since } }, { projection: { eventId: 1 } })
    .limit(300)
    .toArray();
  const attendedIds = [...new Set(taps.map((tap) => String(tap.eventId || "")).filter((id) => ObjectId.isValid(id)))];
  if (!attendedIds.length) return 0;

  // Same view of the event the survey form uses: admin copy merged with the student copy.
  const adminDb = await getAdminDb();
  const ids = attendedIds.map((id) => new ObjectId(id));
  const projection = {
    title: 1, status: 1, startsAt: 1, endsAt: 1, date: 1, endTime: 1, updatedAt: 1, feedbackStatus: 1,
  };
  const [fromAdmin, fromUser] = await Promise.all([
    eventsCollection(adminDb).find({ _id: { $in: ids } }, { projection }).toArray(),
    eventsCollection(userDb).find({ _id: { $in: ids } }, { projection }).toArray(),
  ]);
  const userCopies = new Map(fromUser.map((doc) => [String(doc._id), doc as EventDoc]));
  const merged = [
    ...fromAdmin.map((doc) => mergeEventDocs(doc as EventDoc, userCopies.get(String(doc._id)) || null)),
    ...fromUser.filter((doc) => !fromAdmin.some((a) => String(a._id) === String(doc._id))).map((doc) => doc as EventDoc),
  ];
  const events = merged.filter((event) => String(event.status || "").toLowerCase() === "completed") as EventRow[];
  const open = events.filter((event) => {
    const feedback = String(event.feedbackStatus || "open").toLowerCase();
    if (feedback === "paused" || feedback === "closed") return false;
    const anchor = eventEndedAt(event);
    return Number.isFinite(anchor) && now - anchor <= STOP_AFTER_EVENT_END_MS;
  });
  if (!open.length) return 0;
  const openIds = open.map((event) => String(event._id));

  const [registered, answered, notices] = await Promise.all([
    // The survey form only takes registered participants (walk-ins are registered at the door).
    registrationsCollection(userDb)
      .find(
        { email: normalized, eventId: { $in: openIds }, status: { $in: ["joined", "approved"] } },
        { projection: { eventId: 1 } },
      )
      .toArray(),
    userDb
      .collection("feedback_entries")
      .find({ email: normalized, eventId: { $in: openIds }, phase: "post-event" }, { projection: { eventId: 1 } })
      .toArray(),
    notificationsCollection(userDb)
      .find(
        { email: normalized, eventId: { $in: openIds }, type: { $in: [SURVEY_NOTICE, FIRST_REMINDER, LAST_REMINDER] } },
        { projection: { eventId: 1, type: 1, createdAt: 1 } },
      )
      .toArray(),
  ]);
  const canAnswer = new Set(registered.map((row) => String(row.eventId)));
  const done = new Set(answered.map((row) => String(row.eventId)));
  const sentAt = (eventId: string, type: string) => {
    const hit = notices.find((row) => String(row.eventId) === eventId && row.type === type);
    return hit ? new Date(String(hit.createdAt || "")).getTime() || 0 : null;
  };

  let created = 0;
  for (const event of open) {
    const eventId = String(event._id);
    if (!canAnswer.has(eventId) || done.has(eventId)) continue;
    const title = String(event.title || "the event");
    const notice = sentAt(eventId, SURVEY_NOTICE);
    const first = sentAt(eventId, FIRST_REMINDER);
    const last = sentAt(eventId, LAST_REMINDER);

    let next: { type: string; title: string; body: string } | null = null;
    if (notice === null) {
      // Missed the survey notice (e.g. joined at the door after it went out).
      next = {
        type: SURVEY_NOTICE,
        title: "Post-event survey",
        body: `${title} has ended. Tap to rate the event and share your feedback.`,
      };
    } else if (first === null && now - notice >= FIRST_REMINDER_AFTER_MS) {
      next = {
        type: FIRST_REMINDER,
        title: "Survey reminder",
        body: `How was ${title}? You haven't answered the post-event survey yet. It only takes a minute.`,
      };
    } else if (first !== null && last === null && now - first >= LAST_REMINDER_AFTER_MS) {
      next = {
        type: LAST_REMINDER,
        title: "Last survey reminder",
        body: `Last reminder: share your feedback on ${title}. Your answers help organizers plan better events.`,
      };
    }
    if (!next) continue;
    await notificationsCollection(userDb).insertOne({
      email: normalized,
      ...next,
      eventId,
      eventTitle: title,
      read: false,
      createdAt: new Date(now).toISOString(),
    });
    created += 1;
  }
  return created;
}

/** Once a student answers, their survey notices for that event stop showing as unread. */
export async function clearSurveyNotices(email: string, eventId: string) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized || !eventId) return;
  const userDb = await getUserDb();
  await notificationsCollection(userDb).updateMany(
    // Every survey notice for the event (mid-event one included) is done with now.
    { email: normalized, eventId, type: /^survey-/, read: false },
    { $set: { read: true } },
  );
}
