/** Map Mongo event documents into legacy DCEvents card/detail shape. */

export type SanitizedEvent = {
  id: string;
  title: string;
  /** Room reservation (eRoomReserve) fields, as returned by /api/events/[id]. */
  iroomStatus?: string;
  iroomRoomName?: string;
  iroomRejectionReason?: string;
  reservationId?: string;
  reservationStatus?: string;
  reservationRoomName?: string;
  reservationSyncError?: string;
  description?: string;
  category?: string;
  location?: string;
  startsAt?: string;
  endsAt?: string;
  attendanceRequired?: string;
  attendanceRequiredMinutes?: number;
  gracePeriod?: string;
  gracePeriodMinutes?: number;
  venueType?: string;
  announcements?: string;
  allowedCourses?: string[];
  requiredFiles?: string[];
  speakers?: string[];
  collaboratingDepartments?: string[];
  audienceSchools?: string[];
  programActivities?: string[];
  department?: string;
  status?: string;
  organizerName?: string;
  organizerEmail?: string;
  posterImage?: string;
  hasPoster?: boolean;
  reviewNote?: string;
  allowParticipantPhotos?: boolean;
  createdAt?: string;
  updatedAt?: string;
  conceptPaperName?: string;
  certificateTemplateName?: string;
  programFileName?: string;
  programFileVisibility?: "everyone" | "organizers";
  hasConceptPaper?: boolean;
  hasCertificateTemplate?: boolean;
  hasProgramFile?: boolean;
  attachments?: {
    conceptPaper?: string;
    certificateTemplate?: string;
    programFile?: string;
    poster?: string;
  };
};

export type LegacyCardEvent = {
  id: string;
  name: string;
  venue: string;
  time: string;
  date: string;
  category: string;
  status: string;
  venueType: string;
  eventType: string;
  organization: string;
  course: string;
  department: string;
  attendanceRequired: string;
  gracePeriod: string;
  requiresFiles: boolean;
  requiredFiles: string[];
  filesApproved: boolean;
  description: string;
  announcements: string;
  tags?: string[];
  imageUrl?: string;
  speakers: string[];
  programActivities: string[];
  collaboratingDepartments: string[];
  audienceSchools: string[];
  organizerEmail: string;
  reviewNote: string;
  dbStatus: string;
  /** Organizer lets registered participants share event photos. */
  allowParticipantPhotos?: boolean;
  /** Used to surface newly published events quickly in campus grids. */
  updatedAt?: string;
  attachmentFiles: Array<{ label: string; fileName: string; url: string }>;
};

/** Date-only values ("2026-08-17") carry no time of day. */
function parseEventTime(value?: string): Date | null {
  const raw = String(value || "").trim();
  if (!raw || /^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatTimeLabel(date: Date): string {
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function formatEventTimeRange(startsAt?: string, endsAt?: string): string {
  const start = parseEventTime(startsAt);
  const end = parseEventTime(endsAt);
  if (!start) return "TBA";
  const startLabel = formatTimeLabel(start);
  if (!end || end.getTime() <= start.getTime()) return startLabel;
  const sameDay = end.toDateString() === start.toDateString();
  const endLabel = sameDay
    ? formatTimeLabel(end)
    : `${end.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${formatTimeLabel(end)}`;
  return `${startLabel} - ${endLabel}`;
}

export function eventDateFromStartsAt(startsAt?: string): string {
  const start = parseEventStart(startsAt);
  if (start) {
    return `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  }
  return new Date().toISOString().slice(0, 10);
}

/** Parse event start into a local Date (supports ISO and YYYY-MM-DD). */
export function parseEventStart(startsAt?: string): Date | null {
  const raw = String(startsAt || "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const day = new Date(`${raw}T12:00:00`);
    return Number.isNaN(day.getTime()) ? null : day;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Calendar bucket for approved/live/completed events. */
export function eventTimingBucket(
  startsAt?: string,
  status?: string,
): "today" | "upcoming" | "past" {
  if (status === "completed") return "past";
  if (status === "live") {
    const start = parseEventStart(startsAt);
    if (!start) return "today";
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const day = new Date(start);
    day.setHours(0, 0, 0, 0);
    if (day.getTime() < today.getTime()) return "past";
    if (day.getTime() > today.getTime()) return "upcoming";
    return "today";
  }

  const start = parseEventStart(startsAt);
  if (!start) return "upcoming";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(start);
  day.setHours(0, 0, 0, 0);
  if (day.getTime() === today.getTime()) return "today";
  if (day.getTime() > today.getTime()) return "upcoming";
  return "past";
}

export function timingToJoinedCategory(
  timing: "today" | "upcoming" | "past",
): "joined-today" | "joined-upcoming" | "joined-past" {
  if (timing === "today") return "joined-today";
  if (timing === "upcoming") return "joined-upcoming";
  return "joined-past";
}

/** Explore theme category from organizer-chosen type (not date). */
export function thematicCategory(e: SanitizedEvent): string {
  const cat = (e.category || "").toLowerCase();
  if (cat.includes("tech")) return "tech";
  if (
    cat.includes("org") ||
    cat.includes("social") ||
    cat.includes("party") ||
    cat.includes("celebration")
  ) {
    return "organization";
  }
  if (
    cat.includes("acad") ||
    cat.includes("seminar") ||
    cat.includes("oath") ||
    cat.includes("lecture") ||
    cat.includes("workshop")
  ) {
    return "academic";
  }
  return "";
}

function normalizeOrgToken(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Expand course codes into searchable aliases (bma → bmma, etc.). */
export function courseMatchAliases(course?: string | null) {
  const raw = normalizeOrgToken(course || "");
  if (!raw) return [] as string[];
  const aliases = new Set<string>([raw, raw.replace(/\s+/g, "")]);
  if (raw === "bma" || raw === "bmma" || raw.includes("multimedia")) {
    aliases.add("bma");
    aliases.add("bmma");
    aliases.add("multimedia arts");
    aliases.add("media arts");
    aliases.add("red concepts");
  }
  if (raw === "bsit" || raw.includes("information technology")) {
    aliases.add("bsit");
    aliases.add("information technology");
    aliases.add("domini xode");
  }
  if (raw === "bacomm" || raw === "ba comm" || raw.includes("communication")) {
    aliases.add("ba comm");
    aliases.add("bacomm");
    aliases.add("communication");
  }
  return [...aliases].filter(Boolean);
}

function haystackIncludesNeedle(haystack: string, needle: string) {
  if (!haystack || !needle) return false;
  if (haystack.includes(needle)) return true;
  const compactHay = haystack.replace(/\s+/g, "");
  const compactNeedle = needle.replace(/\s+/g, "");
  return Boolean(compactNeedle) && compactHay.includes(compactNeedle);
}

/**
 * True when an event belongs to the signed-in student's organization or course
 * (e.g. Red Concepts / BMMA), so "Your Organization Events" stays personal.
 */
export function eventBelongsToUserOrganization(
  event: Pick<
    SanitizedEvent,
    | "title"
    | "category"
    | "department"
    | "organizerName"
    | "collaboratingDepartments"
    | "audienceSchools"
    | "allowedCourses"
  >,
  organizationPart?: string | null,
  course?: string | null,
) {
  const org = normalizeOrgToken(organizationPart || "");
  const needles = [
    ...(org ? [org] : []),
    ...courseMatchAliases(course),
  ].filter((value, index, list) => list.indexOf(value) === index);

  if (!needles.length) return false;

  const haystack = normalizeOrgToken(
    [
      event.title,
      event.category,
      event.department,
      event.organizerName,
      ...(Array.isArray(event.collaboratingDepartments)
        ? event.collaboratingDepartments
        : []),
      ...(Array.isArray(event.audienceSchools) ? event.audienceSchools : []),
      ...(Array.isArray(event.allowedCourses) ? event.allowedCourses : []),
    ]
      .filter(Boolean)
      .join(" "),
  );

  return needles.some((needle) => haystackIncludesNeedle(haystack, needle));
}

export function bucketCategory(e: SanitizedEvent): string {
  const theme = thematicCategory(e);
  const timing = eventTimingBucket(e.startsAt, e.status);

  if (timing === "today") return theme || "today";
  if (timing === "past") return theme || "past";
  return theme || "upcoming";
}

/** Happening now → upcoming (soonest first) → past (newest first). */
export function compareEventsForDisplay(
  a: { startsAt?: string; status?: string; title?: string; name?: string; date?: string },
  b: { startsAt?: string; status?: string; title?: string; name?: string; date?: string },
) {
  const timingA = eventTimingBucket(a.startsAt || a.date, a.status);
  const timingB = eventTimingBucket(b.startsAt || b.date, b.status);
  const order = { today: 0, upcoming: 1, past: 2 } as const;
  const weight = order[timingA] - order[timingB];
  if (weight !== 0) return weight;

  const startA = parseEventStart(a.startsAt || a.date)?.getTime() ?? 0;
  const startB = parseEventStart(b.startsAt || b.date)?.getTime() ?? 0;
  if (timingA === "past") return startB - startA;
  if (startA !== startB) return startA - startB;

  return String(a.title || a.name || "").localeCompare(String(b.title || b.name || ""));
}

function mapCardStatus(status?: string): string {
  switch (status) {
    case "approved":
    case "live":
      return "open";
    case "completed":
      return "passed";
    case "cancelled":
      return "cancelled";
    case "postponed":
      return "postponed";
    case "rejected":
      return "rejected";
    case "pending":
      return "pending";
    default:
      return "open";
  }
}

export function resolveEventImageUrl(e: SanitizedEvent): string {
  // Prefer the attachments URL so list cards stay light (detail payloads may
  // include multi‑MB data: URLs via posterImage).
  const attachmentPoster = String(e.attachments?.poster || "").trim();
  if (attachmentPoster && !attachmentPoster.startsWith("data:")) {
    return attachmentPoster;
  }
  if (e.hasPoster && e.id) {
    return `/api/events/${encodeURIComponent(e.id)}/attachments/poster`;
  }
  const inline = String(e.posterImage || "").trim();
  if (inline) {
    if (inline.startsWith("data:") && e.id) {
      return `/api/events/${encodeURIComponent(e.id)}/attachments/poster`;
    }
    return inline;
  }
  return "";
}

function buildAttachmentFiles(
  e: SanitizedEvent,
  options?: { includeOrganizerOnly?: boolean },
) {
  const files: LegacyCardEvent["attachmentFiles"] = [];
  if (e.hasConceptPaper && e.attachments?.conceptPaper) {
    files.push({
      label: "Concept Paper",
      fileName: e.conceptPaperName || "concept-paper.pdf",
      url: e.attachments.conceptPaper,
    });
  }
  if (e.hasCertificateTemplate && e.attachments?.certificateTemplate) {
    files.push({
      label: "Certificate Template",
      fileName: e.certificateTemplateName || "certificate-template.pdf",
      url: e.attachments.certificateTemplate,
    });
  }
  const programOrganizerOnly = e.programFileVisibility === "organizers";
  if (
    e.hasProgramFile &&
    e.attachments?.programFile &&
    (options?.includeOrganizerOnly || !programOrganizerOnly)
  ) {
    files.push({
      label: "Program Flow",
      fileName: e.programFileName || "program-flow.pdf",
      url: e.attachments.programFile,
    });
  }
  return files;
}

/**
 * What the event actually requires. Certificates are only issued when the
 * organizer set a minimum (see getCertificateEligibility), so an unset minimum
 * reads "Not set" — never a made-up "30 minutes".
 */
export function attendanceRequirementLabel(
  e: Pick<SanitizedEvent, "attendanceRequired" | "attendanceRequiredMinutes">,
) {
  const text = String(e.attendanceRequired || "").trim();
  if (text) return text;
  const minutes = Number(e.attendanceRequiredMinutes || 0);
  return minutes > 0 ? `${minutes} minutes` : "Not set";
}

/** Grace period as set; 15 minutes is the system default used for on-time checks. */
export function gracePeriodLabel(e: Pick<SanitizedEvent, "gracePeriod" | "gracePeriodMinutes">) {
  const text = String(e.gracePeriod || "").trim();
  if (text) return text;
  const minutes = Number(e.gracePeriodMinutes || 0);
  return `${minutes > 0 ? minutes : 15} minutes`;
}

export function mapDbEventToCard(
  e: SanitizedEvent,
  category = bucketCategory(e),
): LegacyCardEvent {
  const courses = Array.isArray(e.allowedCourses) ? e.allowedCourses : [];
  const requiredFiles = Array.isArray(e.requiredFiles) ? e.requiredFiles : [];

  return {
    id: e.id,
    name: e.title,
    venue: e.location || "Venue TBA",
    time: formatEventTimeRange(e.startsAt, e.endsAt),
    date: eventDateFromStartsAt(e.startsAt),
    category,
    status: mapCardStatus(e.status),
    venueType: e.venueType || "On Campus",
    eventType: e.category || "Event",
    organization: e.organizerName || "—",
    course: courses.length ? courses.join(", ") : "—",
    department: e.department || "—",
    attendanceRequired: attendanceRequirementLabel(e),
    gracePeriod: gracePeriodLabel(e),
    requiresFiles: requiredFiles.length > 0,
    requiredFiles,
    filesApproved: false,
    description: e.description || "",
    announcements: e.announcements || "",
    imageUrl: resolveEventImageUrl(e),
    speakers: Array.isArray(e.speakers) ? e.speakers : [],
    programActivities: Array.isArray(e.programActivities) ? e.programActivities : [],
    collaboratingDepartments: Array.isArray(e.collaboratingDepartments)
      ? e.collaboratingDepartments
      : [],
    audienceSchools: Array.isArray(e.audienceSchools) ? e.audienceSchools : [],
    organizerEmail: String(e.organizerEmail || ""),
    reviewNote: e.reviewNote || "",
    dbStatus: e.status || "",
    allowParticipantPhotos: e.allowParticipantPhotos === true,
    attachmentFiles: buildAttachmentFiles(e),
  };
}
