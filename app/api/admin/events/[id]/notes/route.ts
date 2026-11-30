import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { requireAdminAuth } from "@/lib/admin-server/require-admin-auth";
import { requireAdminPermission } from "@/lib/admin-server/admin-permissions";
import { findEventById } from "@/lib/events/find-event";
import { activitiesCollection } from "@/lib/user-server/activity";

type RouteContext = { params: Promise<{ id: string }> };

export type AdminEventNote = {
  text: string;
  /** What the admin did with the note: approved, rejected, revision, … */
  action: string;
  by: string;
  at: string;
};

const ACTION_BY_TYPE: Record<string, string> = {
  event_approved: "approved",
  event_rejected: "rejected",
  event_revision_requested: "revision",
  event_postponed: "postponed",
  event_live: "live",
  event_completed: "completed",
};

/**
 * Admin Notes History for one event: every review note admins left
 * (from the activity log), plus the event's latest review note.
 */
export async function GET(request: Request, context: RouteContext) {
  const auth = await requireAdminAuth(request);
  if ("error" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const denied = await requireAdminPermission(auth, "view-events");
  if (denied) return NextResponse.json({ error: denied.error }, { status: denied.status });

  const { id } = await context.params;
  if (!ObjectId.isValid(id)) {
    return NextResponse.json({ error: "Invalid event id." }, { status: 400 });
  }

  try {
    const { event, userDb } = await findEventById(id);
    if (!event) {
      return NextResponse.json({ error: "Event not found." }, { status: 404 });
    }

    const logged = await activitiesCollection(userDb)
      .find(
        { targetId: id, "meta.reviewNote": { $nin: ["", null] } },
        { projection: { type: 1, actorName: 1, actorEmail: 1, createdAt: 1, "meta.reviewNote": 1 } },
      )
      .sort({ createdAt: 1 })
      .limit(100)
      .toArray();

    const notes: AdminEventNote[] = logged.map((row) => ({
      text: String(row.meta?.reviewNote || "").trim(),
      action: ACTION_BY_TYPE[row.type] || "note",
      by: String(row.actorName || row.actorEmail || ""),
      at: String(row.createdAt || ""),
    }));

    // Notes saved before every review was logged (e.g. a cancellation note).
    const latest = String(event.reviewNote || "").trim();
    if (latest && !notes.some((note) => note.text === latest)) {
      notes.push({
        text: latest,
        action: String(event.status || "note"),
        by: String(event.reviewedByEmail || ""),
        at: String(event.updatedAt || ""),
      });
    }

    return NextResponse.json({ notes: notes.filter((note) => note.text) });
  } catch (error) {
    const details = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: "Failed to load notes.", details }, { status: 500 });
  }
}
