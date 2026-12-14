import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getUserDb } from "@/lib/user-server/get-user-db";
import {
  ensureStudentNotifications,
  notificationsCollection,
} from "@/lib/user-server/portal";
import { requireSessionActor } from "@/lib/user-server/session-auth";
import { ensureSurveyReminders } from "@/lib/user-server/survey-reminders";
import { CASE_INSENSITIVE } from "@/lib/db/indexes";

function isReminder(doc: { type?: string; title?: string }) {
  const type = String(doc.type || "").toLowerCase();
  const title = String(doc.title || "").toLowerCase();
  return type.includes("reminder") || title.includes("reminder");
}

function normalizeText(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .replace(/\bis\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function duplicateKey(doc: { _id?: unknown; eventId?: unknown; title?: unknown; body?: unknown }) {
  const body = normalizeText(doc.body);
  if (!body) return `id:${String(doc._id)}`;
  return `${String(doc.eventId || "")}|${normalizeText(doc.title)}|${body}`;
}

function normalizeEmail(email: string) {
  return String(email || "").trim().toLowerCase();
}

export async function GET(request: Request) {
  const actor = await requireSessionActor(request);
  if ("error" in actor) {
    return NextResponse.json({ error: actor.error }, { status: actor.status });
  }

  try {
    const { searchParams } = new URL(request.url);
    const tab = String(searchParams.get("tab") || "general").toLowerCase();
    const email = actor.email.trim().toLowerCase();
    const db = await getUserDb();

    // Backfill invitation notifications so older invites still show up.
    // Badge polls can skip this with ?light=1 to avoid overlapping heavy work.
    const light = searchParams.get("light") === "1";
    if (!light) {
      await ensureStudentNotifications(email);
    }
    // Survey reminders run on badge polls too (throttled per student) so the
    // bell count picks them up without opening the notifications page.
    await ensureSurveyReminders(email, { throttle: true }).catch((error) => {
      console.error("[notifications] survey reminders failed:", error);
    });

    // Exact match + case-insensitive collation → uses the email index.
    const docs = await notificationsCollection(db)
      .find({ email }, { collation: CASE_INSENSITIVE })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();

    // Several writers (go-live job, organizer action, backfills) can post the same
    // notice; docs are newest-first, so the first copy of each one is kept.
    const seen = new Set<string>();
    const filtered = docs.filter((doc) => {
      const archived = Boolean(doc.archived);
      const reminder = isReminder(doc);
      if (tab === "archived" ? !archived : tab === "reminders" ? !reminder || archived : archived) {
        return false;
      }
      const key = duplicateKey(doc);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return NextResponse.json({
      notifications: filtered.map((doc) => ({
        id: String(doc._id),
        title: String(doc.title || "Notification"),
        body: String(doc.body || ""),
        type: String(doc.type || "update"),
        eventId: String(doc.eventId || ""),
        eventTitle: String(doc.eventTitle || ""),
        read: Boolean(doc.read),
        archived: Boolean(doc.archived),
        isReminder: isReminder(doc),
        createdAt: String(doc.createdAt || ""),
      })),
    });
  } catch (error) {
    const details = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to load notifications.", details },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const actor = await requireSessionActor(request);
  if ("error" in actor) {
    return NextResponse.json({ error: actor.error }, { status: actor.status });
  }

  let body: { id?: string; read?: boolean; archived?: boolean; markAllRead?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const email = actor.email.trim().toLowerCase();
    const db = await getUserDb();
    const col = notificationsCollection(db);
    if (body.markAllRead) {
      await col.updateMany(
        { email, read: { $ne: true } },
        { $set: { read: true } },
        { collation: CASE_INSENSITIVE },
      );
      return NextResponse.json({ ok: true });
    }

    const id = String(body.id || "").trim();
    if (!id || !ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Notification id is required." }, { status: 400 });
    }

    const update: Record<string, boolean> = {};
    if (typeof body.read === "boolean") update.read = body.read;
    if (typeof body.archived === "boolean") update.archived = body.archived;
    if (!Object.keys(update).length) {
      update.read = true;
    }

    const existing = await col.findOne({ _id: new ObjectId(id) });
    if (!existing) {
      return NextResponse.json({ error: "Notification not found." }, { status: 404 });
    }
    if (normalizeEmail(String(existing.email || "")) !== email) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    await col.updateOne({ _id: new ObjectId(id) }, { $set: update });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const details = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to update notification.", details },
      { status: 500 },
    );
  }
}
