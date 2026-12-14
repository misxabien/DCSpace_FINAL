"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { resolveAdminEventId } from "@/lib/events/resolve-admin-event-id";
import { startSmartPoll } from "@/lib/client/smart-poll";
import { courseLabel, organizationRoleParts, schoolLabel } from "@/lib/labels/academic";

type LiveEvent = {
  id: string;
  title: string;
  description: string;
  status: string;
  location: string;
  startsAt: string;
  endsAt: string;
  organizerName: string;
  organizerEmail: string;
  reviewNote: string;
  reviewedByEmail?: string;
  createdAt: string;
  updatedAt?: string;
  requiredFiles?: string[];
  speakers?: string[];
  allowedCourses?: string[];
  collaboratingDepartments?: string[];
  audienceSchools?: string[];
  programActivities?: string[];
  announcements?: string;
  department?: string;
  venueType?: string;
  category?: string;
  attendanceRequired?: string;
  gracePeriod?: string;
  conceptPaperName?: string;
  certificateTemplateName?: string;
  programFileName?: string;
  hasConceptPaper?: boolean;
  hasCertificateTemplate?: boolean;
  hasProgramFile?: boolean;
  hasPoster?: boolean;
  posterImage?: string;
  reservationId?: string;
  reservationStatus?: string;
  reservationRoomId?: string;
  reservationRoomName?: string;
  reservationCapacity?: number | null;
  /** Last failed DC Space → eRoomReserve push (empty when it went through). */
  reservationSyncError?: string;
  attachments?: {
    conceptPaper?: string;
    certificateTemplate?: string;
    programFile?: string;
    poster?: string;
  };
};

const DETAIL_PAGES = new Set([
  "/admin/edetails14",
  "/admin/aed15",
  "/admin/live16",
  "/admin/cc19",
  "/admin/pop26",
  "/admin/postponed22",
  "/admin/rejected21",
  "/admin/c23",
  "/admin/deets43",
  "/admin/rr24",
  "/admin/reject25",
]);

/**
 * A detail page opened without ?id= goes back to its list instead of showing a
 * guessed event (it used to pick the newest event with that status, so the same
 * event kept appearing). Ongoing is the exception: "Happening now" shows the live event.
 */
const LIST_FOR_DETAIL_PAGE: Record<string, string> = {
  "/admin/edetails14": "/admin/event13",
  "/admin/aed15": "/admin/event13?tab=approved",
  "/admin/cc19": "/admin/complete18",
  "/admin/postponed22": "/admin/inactive20",
  "/admin/rejected21": "/admin/inactive20",
  "/admin/c23": "/admin/inactive20",
};

/** Event detail pages with the admin "Delete Event" button (not the attendance view). */
const DELETE_PAGES = new Set([...DETAIL_PAGES].filter((page) => page !== "/admin/deets43"));

/** Where to land after deleting: the list the event was shown in. */
function listPageForStatus(status: string) {
  if (status === "approved") return "/admin/event13?tab=approved";
  if (status === "live") return "/admin/ongoing16";
  if (status === "completed") return "/admin/complete18";
  if (status === "rejected" || status === "postponed" || status === "cancelled") {
    return "/admin/inactive20";
  }
  return "/admin/event13";
}

const EVENT_DETAIL_CACHE_MS = 30_000;
const eventDetailCache = new Map<string, { event: LiveEvent; fetchedAt: number }>();
const eventDetailInflight = new Map<string, Promise<LiveEvent | null>>();

async function fetchEventDetails(eventId: string) {
  const id = eventId.trim();
  if (!id) return null;

  const cached = eventDetailCache.get(id);
  if (cached && Date.now() - cached.fetchedAt < EVENT_DETAIL_CACHE_MS) {
    return cached.event;
  }

  const inflight = eventDetailInflight.get(id);
  if (inflight) return inflight;

  const promise = (async () => {
    const res = await fetch(`/api/events/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) return cached?.event || null;
    const data = (await res.json()) as { event?: LiveEvent };
    if (!data.event) return cached?.event || null;
    eventDetailCache.set(id, { event: data.event, fetchedAt: Date.now() });
    return data.event;
  })();

  eventDetailInflight.set(id, promise);
  try {
    return await promise;
  } finally {
    eventDetailInflight.delete(id);
  }
}

function formatDate(value?: string) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatTime(value?: string) {
  // Date-only values have no time of day (new Date() would show "8:00 AM").
  if (!value || /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

type SubmitterProfile = {
  course?: string;
  school?: string;
  organizationPart?: string;
  organizationRole?: string;
};

/** Organizer accounts by email; the detail page refreshes often, so fetch once. */
const submitterProfiles = new Map<string, Promise<SubmitterProfile | null>>();

function loadSubmitterProfile(email?: string) {
  const key = String(email || "").trim().toLowerCase();
  if (!key) return Promise.resolve(null);
  let pending = submitterProfiles.get(key);
  if (!pending) {
    pending = fetch(`/api/admin/users?emails=${encodeURIComponent(key)}&limit=1`, {
      cache: "no-store",
      credentials: "include",
    })
      .then(async (res) =>
        res.ok ? ((await res.json()) as { users?: SubmitterProfile[] }).users?.[0] ?? null : null,
      )
      .catch(() => null);
    submitterProfiles.set(key, pending);
  }
  return pending;
}

/** Scheduled length of the event, start to end ("1 hour 30 minutes"). */
function eventDurationLabel(startsAt?: string, endsAt?: string) {
  const timed = (value?: string) =>
    value && !/^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? new Date(value).getTime() : NaN;
  const start = timed(startsAt);
  const end = timed(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return "—";
  const total = Math.round((end - start) / 60000);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (minutes) parts.push(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
  return parts.join(" ");
}

async function patchEvent(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/events/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Failed to update event.");
  }
  return data.event as LiveEvent;
}

function redirectForStatus(id: string, status: string) {
  const qs = `?id=${encodeURIComponent(id)}&status=${encodeURIComponent(status)}`;
  if (status === "approved") return `/admin/aed15${qs}`;
  if (status === "live") return `/admin/live16${qs}`;
  if (status === "completed") return `/admin/cc19${qs}`;
  if (status === "postponed") return `/admin/postponed22${qs}`;
  if (status === "rejected") return `/admin/rejected21${qs}`;
  if (status === "cancelled") return `/admin/c23${qs}`;
  // Pending review uses validated view so Approve/Reject/Revisions buttons are visible.
  return `/admin/edetails14?id=${encodeURIComponent(id)}&status=validated`;
}

/** After Approve / Reject / Request Revisions, land on the matching admin page. */
function redirectForReviewAction(
  id: string,
  action: "approve" | "reject" | "revisions",
  status: string,
) {
  const qs = `?id=${encodeURIComponent(id)}&status=${encodeURIComponent(status)}`;
  if (action === "approve") {
    // Approved Events detail
    return `/admin/aed15${qs}`;
  }
  if (action === "revisions") {
    // Request Revision page (event stays pending)
    return `/admin/rr24${qs}`;
  }
  if (action === "reject") {
    // Inactive / rejected event detail
    return `/admin/rejected21${qs}`;
  }
  return redirectForStatus(id, status);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const FILE_CARD_ICON =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6zm0 2.5L17.5 8H14V4.5zM8 12h8v1.5H8V12zm0 3.5h8V17H8v-1.5zM8 8.5h4V10H8V8.5z"/></svg>';

function filesRowAfterTitle(root: ParentNode, title: string) {
  const headings = Array.from(root.querySelectorAll("p.block-title"));
  const heading = headings.find(
    (el) => (el.textContent || "").trim().toLowerCase() === title.toLowerCase(),
  );
  const row = heading?.nextElementSibling;
  if (row && row.classList.contains("files-row")) return row;
  return null;
}

function wireFileLink(link: HTMLAnchorElement | null, fileName: string, url: string) {
  if (!link) return;
  if (url) {
    link.href = url;
    link.textContent = fileName || "Download";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.removeAttribute("onclick");
    return;
  }
  link.href = "#";
  link.textContent = "No file uploaded";
  link.removeAttribute("target");
  link.onclick = (event) => event.preventDefault();
}

function fillEventFiles(root: ParentNode, event: LiveEvent) {
  const requiredRow = filesRowAfterTitle(root, "Files Required");
  if (requiredRow) {
    const names = Array.isArray(event.requiredFiles) ? event.requiredFiles.filter(Boolean) : [];
    const icon = requiredRow.querySelector(".file-card svg")?.outerHTML || FILE_CARD_ICON;
    requiredRow.innerHTML = (names.length ? names : ["None"]).map(
      (name) =>
        `<div class="file-card">${icon}<strong>${escapeHtml(name)}</strong></div>`,
    ).join("");
  }

  const attachmentsRow = filesRowAfterTitle(root, "Attachments");
  if (!attachmentsRow) return;

  const cards = Array.from(attachmentsRow.querySelectorAll(".file-card"));
  cards.forEach((card) => {
    const label = (card.querySelector("strong")?.textContent || "").trim().toLowerCase();
    const link = card.querySelector<HTMLAnchorElement>("a.file-link");
    if (label.includes("concept")) {
      wireFileLink(
        link,
        event.conceptPaperName || "concept-paper.pdf",
        event.hasConceptPaper ? event.attachments?.conceptPaper || "" : "",
      );
    } else if (label.includes("certificate") || label.includes("e-cert")) {
      wireFileLink(
        link,
        event.certificateTemplateName || "e-certificate.pdf",
        event.hasCertificateTemplate ? event.attachments?.certificateTemplate || "" : "",
      );
    }
  });

  if (event.hasProgramFile && event.attachments?.programFile) {
    const already = Array.from(attachmentsRow.querySelectorAll(".file-card strong")).some(
      (el) => (el.textContent || "").toLowerCase().includes("program"),
    );
    if (!already) {
      const card = document.createElement("div");
      card.className = "file-card";
      card.innerHTML = `${FILE_CARD_ICON}<strong>Program Flow</strong><a class="file-link" href="#"></a>`;
      wireFileLink(
        card.querySelector("a.file-link"),
        event.programFileName || "program-flow.pdf",
        event.attachments.programFile,
      );
      attachmentsRow.appendChild(card);
    }
  }
}

function joinList(values?: string[]) {
  return Array.isArray(values) && values.length ? values.join(", ") : "—";
}

function fillProgramFlow(root: ParentNode, event: LiveEvent) {
  const fileCard = root.querySelector(".program-file-card");
  if (fileCard) {
    const link = fileCard.querySelector<HTMLAnchorElement>("a.file-link");
    wireFileLink(
      link,
      event.programFileName || "program-flow.pdf",
      event.hasProgramFile ? event.attachments?.programFile || "" : "",
    );
  }

  const announce = root.querySelector(".announce-card .meta-value");
  if (announce) {
    announce.textContent = String(event.announcements || "").trim() || "No announcements.";
  }

  const host = root.querySelector(".program-cards");
  if (!host) return;

  let list = host.querySelector<HTMLElement>(".program-activities");
  if (!list) {
    list = document.createElement("article");
    list.className = "event-card program-flow-wide program-activities";
    host.appendChild(list);
  }

  const items = Array.isArray(event.programActivities)
    ? event.programActivities.map((item) => String(item).trim()).filter(Boolean)
    : [];
  list.innerHTML = items.length
    ? `<p class="meta-label">PROGRAM FLOW</p><ol class="program-activity-list">${items
        .map((item) => `<li>${escapeHtml(item)}</li>`)
        .join("")}</ol>`
    : `<p class="meta-label">PROGRAM FLOW</p><p class="meta-value">No activities saved yet. Organizers can generate a list with Gemini on Create Event.</p>`;
}

function fillEventPoster(root: ParentNode, event: LiveEvent) {
  const posters = root.querySelectorAll<HTMLElement>(
    ".poster, .detail-top-meta .poster, .submit-meta .poster, .detail-top-aside .poster",
  );
  if (!posters.length) return;

  let posterUrl = (event.attachments?.poster || "").trim();
  if (!posterUrl && event.posterImage) {
    posterUrl = event.posterImage.startsWith("data:")
      ? event.posterImage
      : `data:image/jpeg;base64,${event.posterImage}`;
  }
  if (!posterUrl && event.hasPoster && event.id) {
    posterUrl = `/api/events/${encodeURIComponent(event.id)}/attachments/poster`;
  }

  posters.forEach((el) => {
    if (!posterUrl) {
      el.hidden = true;
      el.style.display = "none";
      el.classList.remove("has-image");
      el.style.removeProperty("background");
      el.style.removeProperty("background-image");
      el.style.removeProperty("background-size");
      el.style.removeProperty("background-position");
      el.style.removeProperty("background-repeat");
      return;
    }

    el.hidden = false;
    el.style.display = "";
    el.classList.add("has-image");
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", `${event.title || "Event"} poster`);
    el.style.setProperty(
      "background",
      `center / cover no-repeat url("${posterUrl}")`,
      "important",
    );
  });
}

function fillEventDetails(root: ParentNode, event: LiveEvent) {
  const host =
    root instanceof HTMLElement ? root : (root.querySelector(".admin-legacy-root") as HTMLElement | null);
  const previousId = host?.dataset.dcEventId || "";
  const isSameEvent = previousId === event.id;

  // Only wipe placeholders on first load or when switching events.
  if (!isSameEvent) {
    root.querySelectorAll(".field-box .value").forEach((el) => {
      el.textContent = "—";
    });
    root.querySelectorAll(".announce-card .meta-value, .program-cards .meta-value").forEach((el) => {
      if (!(el.textContent || "").includes("No activities")) {
        el.textContent = "—";
      }
    });
  }

  if (host) {
    host.dataset.dcEventId = event.id;
    host.classList.add("dc-details-loaded");
    host.classList.remove("is-loading-details");
  }

  const title = root.querySelector(
    "#event-info-card h3, .figma-detail-top h3, .detail-top-main h3, .detail-card h3, h3.detail-title",
  );
  if (title) title.textContent = event.title || "Event";

  const desc = root.querySelector("#event-info-card .desc, .detail-top-main .desc, .detail-card .desc");
  if (desc) desc.textContent = event.description || "No description provided.";

  const submissionLabel = root.querySelector(".submission-date-label");
  if (submissionLabel) {
    submissionLabel.textContent = event.createdAt
      ? `Submitted ${formatDate(event.createdAt)}`
      : "EVENT SUBMISSION DATE";
  }
  const approvedLabel = root.querySelector(".approved-date-label");
  if (approvedLabel) {
    approvedLabel.textContent = event.reviewedByEmail
      ? `Approved ${formatDate(event.updatedAt || event.createdAt)}`
      : "APPROVED EVENT DATE";
  }

  fillEventPoster(root, event);

  const setField = (label: string, value: string, scope?: ParentNode) => {
    const searchRoot = scope || root;
    // .soft-box holds the long fields (Announcements) with the same label/value markup.
    searchRoot.querySelectorAll(".field-box, .soft-box").forEach((box) => {
      const lab = box.querySelector(".label");
      if (!lab) return;
      if ((lab.textContent || "").trim().toLowerCase() !== label.toLowerCase()) return;
      const val = box.querySelector(".value");
      if (val) val.textContent = value;
    });
  };

  setField("DATE", formatDate(event.startsAt));
  setField("START DATE", formatDate(event.startsAt));
  setField("END DATE", formatDate(event.endsAt));
  setField("START TIME", formatTime(event.startsAt));
  setField("END TIME", formatTime(event.endsAt));
  setField("VENUE", event.reservationRoomName || event.location || "—");
  setField("ORGANIZER", event.organizerName || event.organizerEmail || "—");
  setField("STATUS", (event.status || "—").toUpperCase());
  setField("EVENT STATUS", (event.status || "—").toUpperCase());
  setField("EVENT SPEAKERS", joinList(event.speakers));
  setField("EVENT AUDIENCE", joinList(event.audienceSchools?.length ? event.audienceSchools : event.allowedCourses));
  setField("COURSES INVITED", joinList(event.allowedCourses));
  setField("COLLABORATING DEPARTMENT", joinList(event.collaboratingDepartments));
  setField("VENUE TYPE", event.venueType || "—");
  setField("EVENT TYPE", event.category || "—");
  setField("ORGANIZATION", event.department || event.organizerName || "—");
  setField("DURATION", eventDurationLabel(event.startsAt, event.endsAt));
  setField("MINIMUM ATTENDANCE", event.attendanceRequired || "—");
  setField("GRACE PERIOD", event.gracePeriod || "—");
  setField("ANNOUNCEMENTS", event.announcements || "—");

  const submittedBy =
    root.querySelector(".submitted-by-card, [aria-label='Submitted by']")?.closest("section") ||
    root.querySelector(".detail-card.submitted-by-card") ||
    null;
  if (submittedBy) {
    setField("Name", event.organizerName || "—", submittedBy);
    setField("Email", event.organizerEmail || "—", submittedBy);
    setField("Course", "—", submittedBy);
    setField("School", "—", submittedBy);
    setField("Organization", event.department || "—", submittedBy);
    setField("Organization Role", "—", submittedBy);
    setField("Organization Position", "—", submittedBy);
  } else {
    setField("Name", event.organizerName || "—");
    setField("Email", event.organizerEmail || "—");
  }

  void loadSubmitterProfile(event.organizerEmail).then((profile) => {
    if (!profile) return;
    const org = organizationRoleParts(profile.organizationRole);
    setField("ORGANIZATION", event.department || profile.organizationPart || event.organizerName || "—");
    if (!submittedBy) return;
    setField("Course", courseLabel(profile.course) || "—", submittedBy);
    setField("School", schoolLabel(profile.school) || "—", submittedBy);
    setField("Organization", profile.organizationPart || "—", submittedBy);
    setField("Organization Role", org.role || "—", submittedBy);
    setField("Organization Position", org.position || "—", submittedBy);
  });

  const approvedByLink = root.querySelector<HTMLElement>(".approved-by-link, .approved-by");
  if (approvedByLink) {
    approvedByLink.textContent = event.reviewedByEmail
      ? `Approved by: ${event.reviewedByEmail}`
      : "Approved by: —";
  }

  const adminNote = root.querySelector(".admin-note, [data-admin-note]");
  if (adminNote && event.reviewNote) {
    adminNote.textContent = event.reviewNote;
  }
  renderNotesHistory(root, event.id);

  // Clear static Interest Metrics / demo copy that isn't live-hydrated here.
  root.querySelectorAll(".interest-metrics .metric-value, .approved-extras .metric-value").forEach((el) => {
    el.textContent = "—";
  });

  // Validation card: live eRoomReserve reservation sync for pending approval.
  const reservationStatus = (event.reservationStatus || "").toLowerCase();
  const roomValidated =
    reservationStatus === "approved" || reservationStatus === "completed";
  // eRoomReserve never received the request — don't show it as "pending".
  const syncError =
    !roomValidated && reservationStatus !== "rejected" && reservationStatus !== "cancelled"
      ? String(event.reservationSyncError || "").trim()
      : "";
  const valStatus = document.getElementById("val-status");
  const valVenue = document.getElementById("val-venue");
  const valCapacity = document.getElementById("val-capacity");
  const valConflicts = document.getElementById("val-conflicts");
  if (valStatus) {
    if (reservationStatus === "approved" || reservationStatus === "completed") {
      valStatus.textContent = "Validated";
    } else if (syncError) {
      valStatus.textContent = "Not sent to eRoomReserve";
    } else if (reservationStatus === "rejected") {
      valStatus.textContent = "Rejected";
    } else if (reservationStatus === "cancelled") {
      valStatus.textContent = "Cancelled";
    } else if (reservationStatus) {
      valStatus.textContent = reservationStatus.replace(/^\w/, (c) => c.toUpperCase());
    } else {
      valStatus.textContent = "Pending eRoomReserve";
    }
  }
  if (valVenue) {
    valVenue.textContent =
      event.reservationRoomName || event.location || "—";
  }
  if (valCapacity) {
    valCapacity.textContent =
      event.reservationCapacity != null ? String(event.reservationCapacity) : "—";
  }
  if (valConflicts) {
    valConflicts.textContent = roomValidated
      ? "None"
      : reservationStatus === "rejected" || reservationStatus === "cancelled"
        ? "Room not available"
        : syncError
          ? syncError
          : "Awaiting eRoomReserve";
  }

  fillEventFiles(root, event);
  fillProgramFlow(root, event);

  const rfidLink = root.querySelector<HTMLAnchorElement>("#live-attendance-link, a[href='/admin/rfid17']");
  if (rfidLink) {
    rfidLink.href = `/admin/rfid17?id=${encodeURIComponent(event.id)}`;
  }
  try {
    if (event.id) sessionStorage.setItem("dc-rfid-event-id", event.id);
  } catch {
    /* ignore */
  }

  const actions = root.querySelector("#detail-actions");
  if (actions) {
    actions.setAttribute(
      "data-reservation-status",
      roomValidated ? "Validated" : reservationStatus ? reservationStatus : "Pending",
    );
    actions.setAttribute("data-event-id", event.id);
    if (event.reservationId) {
      actions.setAttribute("data-reservation-id", event.reservationId);
    }
    ensureStatusButtons(actions, event.status);
    showPendingReviewActions(event.status, roomValidated, reservationStatus, syncError);
    showApprovedActionGroup(event.status);
    ensureDeleteButton(actions);
  }
}

type AdminNote = { text: string; action: string; by: string; at: string };

const NOTES_CACHE_MS = 30_000;
const notesCache = new Map<string, { notes: AdminNote[]; fetchedAt: number }>();

const NOTE_ACTION: Record<string, { label: string; bg: string; fg: string }> = {
  approved: { label: "Approved", bg: "#c8f5cb", fg: "#0f7a14" },
  live: { label: "Live", bg: "#c8f5cb", fg: "#0f7a14" },
  completed: { label: "Completed", bg: "#c8f5cb", fg: "#0f7a14" },
  rejected: { label: "Rejected", bg: "#f8d0d0", fg: "#a52a2a" },
  cancelled: { label: "Cancelled", bg: "#f8d0d0", fg: "#a52a2a" },
  revision: { label: "Revision requested", bg: "#fdecc8", fg: "#8a5a00" },
  postponed: { label: "Postponed", bg: "#fdecc8", fg: "#8a5a00" },
  pending: { label: "Pending", bg: "#fdecc8", fg: "#8a5a00" },
};

async function loadEventNotes(eventId: string): Promise<AdminNote[] | null> {
  const cached = notesCache.get(eventId);
  if (cached && Date.now() - cached.fetchedAt < NOTES_CACHE_MS) return cached.notes;
  try {
    const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}/notes`, { cache: "no-store" });
    if (!res.ok) return cached?.notes || null;
    const data = (await res.json()) as { notes?: AdminNote[] };
    const notes = Array.isArray(data.notes) ? data.notes : [];
    notesCache.set(eventId, { notes, fetchedAt: Date.now() });
    return notes;
  } catch {
    return cached?.notes || null;
  }
}

function formatNoteDate(value: string) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function paintNotes(panel: HTMLElement, notes: AdminNote[]) {
  const dir = panel.dataset.dcNotesSort === "desc" ? "desc" : "asc";
  const key = `${dir}|${JSON.stringify(notes)}`;
  if (panel.dataset.dcNotesKey === key) return; // unchanged since the last refresh
  panel.dataset.dcNotesKey = key;

  panel.querySelectorAll("[data-dc-note]").forEach((el) => el.remove());
  const sortBar = panel.querySelector<HTMLElement>(".notes-sort");
  const time = (note: AdminNote) => new Date(note.at).getTime() || 0;
  const ordered = [...notes].sort((a, b) => (time(a) - time(b)) * (dir === "desc" ? -1 : 1));

  if (!ordered.length) {
    const empty = document.createElement("p");
    empty.dataset.dcNote = "1";
    empty.style.cssText = "margin:4px 0 8px;color:#64748b;font-size:14px;";
    empty.textContent = "No admin notes for this event yet.";
    panel.insertBefore(empty, sortBar);
  }
  for (const note of ordered) {
    const action = NOTE_ACTION[note.action];
    const card = document.createElement("article");
    card.className = "note-card";
    card.dataset.dcNote = "1";
    const top = document.createElement("div");
    top.className = "note-card-top";
    top.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;";
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = "Admin Note:";
    top.appendChild(label);
    if (action) {
      // Not "status-pill": the page turns those into a Resolve toggle.
      const pill = document.createElement("span");
      pill.style.cssText = `display:inline-flex;align-items:center;height:26px;padding:0 14px;border-radius:999px;font-size:12px;font-weight:700;background:${action.bg};color:${action.fg};`;
      pill.textContent = action.label;
      top.appendChild(pill);
    }
    const body = document.createElement("div");
    body.className = "note-body";
    body.textContent = note.text;
    card.append(top, body);
    const meta = [note.by, formatNoteDate(note.at)].filter(Boolean).join(" · ");
    if (meta) {
      const small = document.createElement("div");
      small.style.cssText = "margin-top:8px;color:#64748b;font-size:12px;";
      small.textContent = meta;
      card.appendChild(small);
    }
    panel.insertBefore(card, sortBar);
  }
  // Sorting only means something with two or more notes.
  if (sortBar) sortBar.style.display = ordered.length > 1 ? "" : "none";
}

/** Admin Notes History from real review notes (the page design shipped sample notes). */
function renderNotesHistory(root: ParentNode, eventId: string) {
  const panel = root.querySelector<HTMLElement>(".notes-panel");
  if (!panel || !eventId) return;
  // Never show the design's sample notes as if they were real.
  panel.querySelectorAll(".note-card:not([data-dc-note])").forEach((el) => el.remove());

  const sortBar = panel.querySelector<HTMLElement>(".notes-sort");
  if (sortBar && sortBar.dataset.dcWired !== "1") {
    sortBar.dataset.dcWired = "1";
    const buttons = Array.from(sortBar.querySelectorAll<HTMLButtonElement>("button"));
    buttons.forEach((button) => {
      const dir = /descending/i.test(button.textContent || "") ? "desc" : "asc";
      button.addEventListener("click", (event) => {
        event.preventDefault();
        panel.dataset.dcNotesSort = dir;
        buttons.forEach((other) => other.classList.toggle("active", other === button));
        const cached = notesCache.get(panel.dataset.dcNotesEvent || "");
        if (cached) paintNotes(panel, cached.notes);
      });
    });
  }

  panel.dataset.dcNotesEvent = eventId;
  void loadEventNotes(eventId).then((notes) => {
    if (notes && panel.dataset.dcNotesEvent === eventId) paintNotes(panel, notes);
  });
}

/** Red "Delete Event" button, always last in the action row. */
function ensureDeleteButton(actions: Element) {
  if (!DELETE_PAGES.has(window.location.pathname)) return;
  const group = actions.querySelector<HTMLElement>(".action-group");
  if (!group) return;
  let btn = group.querySelector<HTMLButtonElement>(".dc-delete-event");
  if (!btn) {
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "action-btn dc-delete-event";
    btn.textContent = "Delete Event";
    btn.title = "Permanently delete this event";
    btn.style.cssText = "background:#ef4444;color:#fff;border:none;cursor:pointer;";
  }
  // Status buttons can be added later on; keep Delete after them.
  if (group.lastElementChild !== btn) group.appendChild(btn);
  // Completed / rejected / cancelled events have no other actions, so their
  // row is hidden by default: show it for the Delete button alone.
  if (!group.querySelector(".action-btn:not(.dc-delete-event)")) group.style.display = "flex";
}

type LinkedCounts = Partial<
  Record<"registrations" | "invitations" | "attendance" | "feedback" | "certificates" | "photos", number>
>;

function describeLinkedRecords(counts: LinkedCounts) {
  const parts: string[] = [];
  const add = (count: number | undefined, one: string, many: string) => {
    if (count && count > 0) parts.push(`${count} ${count === 1 ? one : many}`);
  };
  add(counts.registrations, "registration", "registrations");
  add(counts.invitations, "invitation", "invitations");
  add(counts.attendance, "attendance record", "attendance records");
  add(counts.feedback, "feedback response", "feedback responses");
  add(counts.certificates, "certificate", "certificates");
  add(counts.photos, "gallery photo", "gallery photos");
  return parts;
}

/**
 * Confirmation before deleting an event, styled like the other admin confirm
 * boxes. Shows what else will be removed; when the event has attendance or
 * certificates (or the check fails) the admin must also type DELETE.
 * Resolves true only when the admin confirms.
 */
function openDeleteEventModal(eventId: string, title: string): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(40,48,70,0.45);";
    overlay.innerHTML = `
      <div style="width:min(480px,100%);background:#fff;border-radius:10px;padding:32px 28px 26px;box-shadow:0 12px 40px rgba(28,49,82,0.18);font-family:var(--font, Montserrat, sans-serif);text-align:center;">
        <h2 style="margin:0 0 10px;font-size:20px;font-weight:700;color:#1f2937;">Delete Event?</h2>
        <p data-del-message style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#6b7280;"></p>
        <p data-del-linked style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#b12b2b;font-weight:600;">Checking what else will be removed…</p>
        <div data-del-type hidden style="margin:0 0 6px;">
          <label style="display:block;font-size:13px;color:#6b7280;margin-bottom:6px;">Type <strong style="color:#1f2937;">DELETE</strong> to confirm</label>
          <input data-del-input type="text" autocomplete="off" spellcheck="false" style="width:100%;box-sizing:border-box;border:1px solid rgba(239,68,68,0.45);border-radius:10px;padding:10px 12px;font:inherit;font-size:14px;outline:none;text-align:center;" />
        </div>
        <div style="display:flex;gap:12px;justify-content:center;margin-top:18px;flex-wrap:wrap;">
          <button type="button" data-del-back style="min-width:120px;padding:11px 20px;border-radius:8px;border:1px solid #448aff;background:#fff;color:#448aff;font:inherit;font-weight:600;cursor:pointer;">Go back</button>
          <button type="button" data-del-confirm disabled style="min-width:160px;padding:11px 20px;border-radius:8px;border:none;background:#ef4444;color:#fff;font:inherit;font-weight:700;cursor:pointer;">Yes, delete event</button>
        </div>
      </div>`;
    overlay.querySelector("[data-del-message]")!.textContent =
      `"${title}" will be permanently deleted. This cannot be undone.`;
    const linked = overlay.querySelector<HTMLElement>("[data-del-linked]")!;
    const typeBox = overlay.querySelector<HTMLElement>("[data-del-type]")!;
    const input = overlay.querySelector<HTMLInputElement>("[data-del-input]")!;
    const confirmBtn = overlay.querySelector<HTMLButtonElement>("[data-del-confirm]")!;

    let ready = false;
    let needsTyping = false;
    const refresh = () => {
      const typedOk = !needsTyping || input.value.trim().toUpperCase() === "DELETE";
      confirmBtn.disabled = !ready || !typedOk;
      confirmBtn.style.opacity = confirmBtn.disabled ? "0.5" : "";
      confirmBtn.style.cursor = confirmBtn.disabled ? "not-allowed" : "pointer";
    };
    refresh();

    let open = true;
    const close = (value: boolean) => {
      if (!open) return;
      open = false;
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(value);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(false);
    };
    overlay.querySelector("[data-del-back]")!.addEventListener("click", () => close(false));
    confirmBtn.addEventListener("click", () => {
      if (!confirmBtn.disabled) close(true);
    });
    input.addEventListener("input", refresh);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !confirmBtn.disabled) close(true);
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) close(false);
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);

    void (async () => {
      try {
        const res = await fetch(`/api/admin/events/${encodeURIComponent(eventId)}`, { cache: "no-store" });
        const data = (await res.json().catch(() => ({}))) as { counts?: LinkedCounts; error?: string };
        if (!res.ok || !data.counts) throw new Error(data.error || "check failed");
        const parts = describeLinkedRecords(data.counts);
        linked.textContent = parts.length
          ? `This also deletes ${parts.join(", ")}.`
          : "Nothing else is linked to this event (no registrations, attendance or certificates).";
        if (!parts.length) linked.style.color = "#6b7280";
        needsTyping = Boolean(data.counts.attendance || data.counts.certificates);
      } catch {
        linked.textContent =
          "Its registrations, attendance, certificates and feedback will also be deleted.";
        needsTyping = true;
      }
      if (!open) return;
      typeBox.hidden = !needsTyping;
      ready = true;
      refresh();
      if (needsTyping) input.focus();
      else confirmBtn.focus();
    })();
  });
}

/** Make Approve/Reject/Revisions visible once eRoomReserve has validated the room. */
function showPendingReviewActions(
  status: string,
  roomValidated = false,
  reservationStatus = "",
  syncError = "",
) {
  if (status !== "pending") return;

  document.body.classList.remove("is-pending-view", "is-approved-view", "is-validated-view");
  document.body.classList.add(roomValidated ? "is-validated-view" : "is-pending-view");

  const group = document.querySelector(
    "#detail-actions .action-group",
  ) as HTMLElement | null;
  if (group) {
    group.style.display = "flex";
    // Events can be approved before eRoomReserve confirms the room; the venue
    // then shows "TBA" until the room is approved.
    group.querySelectorAll<HTMLButtonElement>(".action-btn.approve").forEach((btn) => {
      btn.disabled = false;
      btn.title = roomValidated
        ? "Approve event"
        : "Approve now — the venue shows TBA until eRoomReserve approves the room";
      btn.style.opacity = "";
      btn.style.pointerEvents = "";
    });
  }

  const subtitle = document.getElementById("page-subtitle");
  if (subtitle) {
    subtitle.hidden = false;
    subtitle.textContent = roomValidated
      ? "eRoomReserve Validated — Ready for DC Space approval"
      : reservationStatus === "rejected"
        ? "eRoomReserve rejected this room — you can still approve; the venue will show TBA"
        : syncError
          ? "Not sent to eRoomReserve — you can still approve; the venue will show TBA"
          : "Room not confirmed yet — you can approve now; the venue shows TBA until eRoomReserve approves";
  }

  // Keep URL in sync with the view mode that matches reservation state.
  try {
    const url = new URL(window.location.href);
    if (url.pathname.includes("/admin/edetails14")) {
      const nextStatus = roomValidated ? "validated" : "pending";
      if (url.searchParams.get("status") !== nextStatus) {
        url.searchParams.set("status", nextStatus);
        window.history.replaceState({}, "", url.toString());
      }
    }
  } catch {
    /* ignore */
  }
}

/** Show Set Live / Postpone / Cancel on approved (and similar) detail pages. */
function showApprovedActionGroup(status: string) {
  if (!["approved", "live", "postponed"].includes(status)) return;
  const group = document.querySelector(
    "#detail-actions .action-group",
  ) as HTMLElement | null;
  if (group) {
    group.style.display = "flex";
  }
}

function ensureStatusButtons(actions: Element, status: string) {
  let group = actions.querySelector(".action-group");
  if (!group) {
    group = document.createElement("div");
    group.className = "action-group dc-status-actions";
    actions.appendChild(group);
  }

  const wanted: Array<{ cls: string; label: string; status: string }> = [];
  if (status === "approved") {
    wanted.push(
      { cls: "live", label: "Set Live", status: "live" },
      { cls: "postpone", label: "Postpone", status: "postponed" },
      { cls: "cancel", label: "Cancel", status: "cancelled" },
    );
  } else if (status === "live") {
    wanted.push(
      { cls: "complete", label: "Mark Complete", status: "completed" },
      { cls: "postpone", label: "Postpone", status: "postponed" },
      { cls: "cancel", label: "Cancel", status: "cancelled" },
    );
  } else if (status === "postponed") {
    wanted.push(
      { cls: "approve", label: "Resume / Approve", status: "approved" },
      { cls: "cancel", label: "Cancel", status: "cancelled" },
    );
  }

  wanted.forEach((item) => {
    if (group!.querySelector(`[data-next-status="${item.status}"]`)) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `action-btn ${item.cls}`;
    btn.textContent = item.label;
    btn.dataset.nextStatus = item.status;
    group!.appendChild(btn);
  });
}

/**
 * Wires admin event detail Approve/Reject/Live/Postpone/Complete to Mongo.
 * Also fills detail fields when ?id= is present.
 */
/**
 * Review-note dialog (replaces window.prompt) styled like the Make Admin /
 * Delete Account confirm boxes. Resolves the note text, or null on "Go back".
 */
function openReviewNoteModal(options: {
  title: string;
  message: string;
  placeholder: string;
  confirmLabel: string;
  danger: boolean;
}): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(40,48,70,0.45);";
    const confirmBg = options.danger ? "#ef4444" : "#448aff";
    overlay.innerHTML = `
      <div style="width:min(460px,100%);background:#fff;border-radius:10px;padding:32px 28px 26px;box-shadow:0 12px 40px rgba(28,49,82,0.18);font-family:var(--font, Montserrat, sans-serif);text-align:center;">
        <h2 data-note-title style="margin:0 0 10px;font-size:20px;font-weight:700;color:#1f2937;"></h2>
        <p data-note-message style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#6b7280;"></p>
        <textarea data-note-input rows="4" style="width:100%;box-sizing:border-box;resize:vertical;border:1px solid rgba(68,138,255,0.35);border-radius:10px;padding:10px 12px;font:inherit;font-size:14px;outline:none;"></textarea>
        <div style="display:flex;gap:12px;justify-content:center;margin-top:18px;flex-wrap:wrap;">
          <button type="button" data-note-back style="min-width:120px;padding:11px 20px;border-radius:8px;border:1px solid #448aff;background:#fff;color:#448aff;font:inherit;font-weight:600;cursor:pointer;">Go back</button>
          <button type="button" data-note-confirm style="min-width:140px;padding:11px 20px;border-radius:8px;border:none;background:${confirmBg};color:#fff;font:inherit;font-weight:700;cursor:pointer;"></button>
        </div>
      </div>`;
    overlay.querySelector("[data-note-title]")!.textContent = options.title;
    overlay.querySelector("[data-note-message]")!.textContent = options.message;
    const input = overlay.querySelector<HTMLTextAreaElement>("[data-note-input]")!;
    input.placeholder = options.placeholder;
    const confirmBtn = overlay.querySelector<HTMLButtonElement>("[data-note-confirm]")!;
    confirmBtn.textContent = options.confirmLabel;

    const close = (value: string | null) => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(value);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close(null);
    };
    overlay.querySelector("[data-note-back]")!.addEventListener("click", () => close(null));
    confirmBtn.addEventListener("click", () => close(input.value.trim()));
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) close(null);
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    input.focus();
  });
}

export function AdminEventActionsBridge() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryId = searchParams.get("id") || "";
  const statusParam = searchParams.get("status") || "";

  useEffect(() => {
    if (!DETAIL_PAGES.has(pathname)) return;

    let cancelled = false;
    // Set once the event is deleted, so the background refresh stops refilling the page.
    let removed = false;

    const root = () =>
      document.querySelector(".admin-legacy-root") ||
      document.querySelector("[data-admin-page]") ||
      document.body;

    const load = async () => {
      if (removed) return;
      const rootEl = root();
      if (rootEl instanceof HTMLElement) {
        rootEl.classList.add("is-loading-details");
      }

      const listPage = LIST_FOR_DETAIL_PAGE[pathname];
      if (!queryId && listPage) {
        window.location.replace(listPage);
        return;
      }
      const eventId = queryId || (await resolveAdminEventId(queryId, statusParam || "live"));
      if (!eventId || cancelled) {
        if (rootEl instanceof HTMLElement) {
          rootEl.classList.remove("is-loading-details");
        }
        return;
      }
      if (!queryId) {
        const next = new URL(window.location.href);
        if (next.searchParams.get("id") !== eventId) {
          next.searchParams.set("id", eventId);
          if (statusParam) next.searchParams.set("status", statusParam);
          window.history.replaceState({}, "", next.toString());
        }
      }
      // The review page (Approve / Reject / Request Revisions) is only for pending
      // events; anything else opens on its own detail page.
      const leaveReviewPage = (status?: string) => {
        if (pathname !== "/admin/edetails14" || !status || status === "pending") return false;
        const target = redirectForStatus(eventId, status);
        if (target.startsWith("/admin/edetails14")) return false;
        window.location.replace(target);
        return true;
      };

      try {
        const cached = eventDetailCache.get(eventId);
        if (cached && !cancelled && leaveReviewPage(cached.event.status)) return;
        if (cached && !cancelled) {
          fillEventDetails(rootEl, cached.event);
          showPendingReviewActions(
            cached.event.status,
            cached.event.reservationStatus === "approved" ||
              cached.event.reservationStatus === "completed",
            cached.event.reservationStatus || "",
            cached.event.reservationSyncError || "",
          );
        } else {
          // Replace Figma placeholders immediately so "Event Name" never sticks.
          const title = rootEl.querySelector(
            "#event-info-card h3, .detail-top-main h3, .detail-card h3",
          );
          if (title && /^(event name|loading)/i.test((title.textContent || "").trim())) {
            title.textContent = "Loading event…";
          }
        }

        const event = await fetchEventDetails(eventId);
        if (event && !cancelled && leaveReviewPage(event.status)) return;
        if (event && !cancelled) {
          fillEventDetails(rootEl, event);
          showPendingReviewActions(
            event.status,
            event.reservationStatus === "approved" ||
              event.reservationStatus === "completed",
            event.reservationStatus || "",
          );
        } else if (rootEl instanceof HTMLElement) {
          rootEl.classList.remove("is-loading-details");
        }
      } catch {
        if (rootEl instanceof HTMLElement) {
          rootEl.classList.remove("is-loading-details");
        }
      }
    };

    void load();
    const stopPoll = startSmartPoll(load, 10000);

    const onDelete = async (btn: HTMLButtonElement) => {
      const id =
        queryId ||
        root().querySelector("#detail-actions")?.getAttribute("data-event-id") ||
        "";
      if (!id) {
        window.alert("Open an event from the Events list so it has a database id.");
        return;
      }
      const known = eventDetailCache.get(id)?.event;
      const shownTitle = (
        root().querySelector("#event-info-card h3, .detail-top-main h3, .detail-card h3")?.textContent || ""
      ).trim();
      const title = known?.title || shownTitle || "this event";
      const status = known?.status || statusParam;

      if (!(await openDeleteEventModal(id, title))) return; // admin pressed Go back

      btn.disabled = true;
      btn.textContent = "Deleting…";
      try {
        const res = await fetch(`/api/admin/events/${encodeURIComponent(id)}?confirm=yes`, {
          method: "DELETE",
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok && res.status !== 404) {
          throw new Error(data.error || "Failed to delete event.");
        }
        removed = true;
        eventDetailCache.delete(id);
        window.alert(res.status === 404 ? "This event was already deleted." : `"${title}" was deleted.`);
        window.location.assign(listPageForStatus(status));
      } catch (error) {
        window.alert(error instanceof Error ? error.message : "Failed to delete event.");
        btn.disabled = false;
        btn.textContent = "Delete Event";
      }
    };

    const onClick = async (event: MouseEvent) => {
      const target = event.target as Element | null;
      const deleteBtn = target?.closest<HTMLButtonElement>(".dc-delete-event");
      if (deleteBtn) {
        event.preventDefault();
        event.stopPropagation();
        if (!deleteBtn.disabled) await onDelete(deleteBtn);
        return;
      }
      const btn = target?.closest<HTMLButtonElement>(
        ".action-btn.approve, .action-btn.reject, .action-btn.revisions, .action-btn[data-next-status]",
      );
      if (!btn) return;

      const id =
        queryId ||
        root().querySelector("#detail-actions")?.getAttribute("data-event-id") ||
        "";
      if (!id) {
        window.alert("Open an event from the Events list so it has a database id.");
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const nextFromDataset = btn.dataset.nextStatus || "";
      const isApprove = btn.classList.contains("approve") && !nextFromDataset;
      const isReject = btn.classList.contains("reject");
      const isRevisions = btn.classList.contains("revisions");
      const status =
        nextFromDataset ||
        (isApprove ? "approved" : isReject ? "rejected" : "pending");
      let reviewNote = "";
      if (isReject || isRevisions || status === "cancelled") {
        const note = await openReviewNoteModal(
          isReject
            ? {
                title: "Reject Event?",
                message: "The organizer will be notified. Add a reason so they know what to fix.",
                placeholder: "Rejection reason (optional)",
                confirmLabel: "Yes, reject",
                danger: true,
              }
            : status === "cancelled"
              ? {
                  title: "Cancel Event?",
                  message: "This event will be cancelled and participants will no longer be able to join.",
                  placeholder: "Cancellation note (optional)",
                  confirmLabel: "Yes, cancel event",
                  danger: true,
                }
              : {
                  title: "Request Revisions?",
                  message: "The event stays pending. The organizer will see your notes and can resubmit.",
                  placeholder: "What should the organizer change?",
                  confirmLabel: "Send request",
                  danger: false,
                },
        );
        if (note === null) return; // admin pressed Go back
        reviewNote = note;
      }

      const original = btn.textContent || "";
      btn.disabled = true;
      btn.textContent = "Saving…";
      try {
        const updated = await patchEvent(id, { status, reviewNote });
        eventDetailCache.set(id, { event: updated, fetchedAt: Date.now() });
        fillEventDetails(root(), updated);
        const reviewAction = isApprove
          ? "approve"
          : isReject
            ? "reject"
            : isRevisions
              ? "revisions"
              : null;
        const nextUrl = reviewAction
          ? redirectForReviewAction(id, reviewAction, updated.status)
          : redirectForStatus(id, updated.status);
        window.alert(
          isRevisions
            ? "Revision requested. Event remains pending."
            : `Event is now ${updated.status}.`,
        );
        window.location.assign(nextUrl);
      } catch (error) {
        window.alert(error instanceof Error ? error.message : "Update failed.");
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    };

    document.addEventListener("click", onClick, true);
    const t1 = window.setTimeout(() => void load(), 80);
    const t2 = window.setTimeout(() => void load(), 350);

    return () => {
      cancelled = true;
      document.removeEventListener("click", onClick, true);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      stopPoll();
    };
  }, [pathname, queryId, statusParam]);

  return null;
}
