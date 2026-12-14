"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  applyAvatarToDom,
  applyBannerToDom,
  compressDataUrl,
  getProfileInfoStorageKey,
  safeSetLocalStorage,
} from "@/lib/profile-images";
import { readAuthSession, saveAuthSession, syncProfileToLegacyStorage, type UserProfile } from "@/lib/user-api";
import { startSmartPoll } from "@/lib/client/smart-poll";
import {
  courseCode,
  courseLabel,
  organizationRoleCode,
  organizationRoleParts,
  schoolCode,
  schoolLabel,
} from "@/lib/labels/academic";

type AttendanceRow = {
  eventId?: string;
  eventTitle?: string;
  /** Server-computed: tapped out and met the event's minimum time. */
  attendanceComplete?: boolean;
  qualifiedForCertificate?: boolean;
  action?: string;
  createdAt?: string;
};

type CertificateRow = {
  eventName?: string;
  createdAt?: string;
  dateIssued?: string;
};

type FeedbackRow = {
  title?: string;
  eventName?: string;
  createdAt?: string;
};

let editTracking = false;

/** Remember which profile fields the student has typed in (cleared after Save). */
function trackEditedFields() {
  if (editTracking) return;
  editTracking = true;
  document.addEventListener(
    "input",
    (event) => {
      if (event.target instanceof HTMLInputElement) event.target.dataset.dcEdited = "1";
    },
    true,
  );
}

function setInputValue(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (!input) return;
  trackEditedFields();
  // This page re-reads the profile every 30 seconds: leave a field alone while
  // the student is typing in it or has changed it, or the edit is wiped.
  if (input.dataset.dcEdited === "1" || document.activeElement === input) return;
  input.value = value;
  input.setAttribute("value", value);
}

function setText(selector: string, value: string) {
  document.querySelectorAll<HTMLElement>(selector).forEach((el) => {
    el.textContent = value;
  });
}

function setStatValue(label: string, value: number) {
  document.querySelectorAll<HTMLLIElement>(".stat-list li").forEach((item) => {
    const labelEl = item.querySelector("span");
    const valueEl = item.querySelector(".stat-list__value");
    if (!labelEl || !valueEl) return;
    if ((labelEl.textContent || "").trim().toLowerCase() !== label.toLowerCase()) return;
    valueEl.textContent = String(value);
  });
}

function setRecentActivity(items: string[]) {
  const list = document.querySelector(".activity-list");
  if (!list) return;
  list.innerHTML = "";
  const values = items.length ? items : ["No recent activity yet."];
  values.slice(0, 4).forEach((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    list.appendChild(li);
  });
}

function activityLabel(type: string, targetTitle: string) {
  const title = targetTitle || "an event";
  switch (type) {
    case "user_login":
      return "Signed in to DC Space";
    case "event_submitted":
      return `Registered for ${title}`;
    case "attendance_recorded":
      return `Recorded attendance for ${title}`;
    case "feedback_submitted":
      return `Submitted feedback for ${title}`;
    case "certificate_generated":
      return `Received certificate for ${title}`;
    default:
      return targetTitle ? `Activity: ${title}` : "Account activity";
  }
}

function buildActivityFeed(input: {
  attendance: AttendanceRow[];
  certificates: CertificateRow[];
  feedback: FeedbackRow[];
  activities?: Array<{ type?: string; targetTitle?: string; createdAt?: string }>;
}) {
  const feed = [
    ...(input.activities || []).map((row) => ({
      at: row.createdAt || "",
      text: activityLabel(String(row.type || ""), String(row.targetTitle || "")),
    })),
    ...input.attendance.map((row) => ({
      at: row.createdAt || "",
      text: `${row.action === "out" ? "Tapped out from" : "Tapped into"} ${
        row.eventTitle || "an event"
      }`,
    })),
    ...input.certificates.map((row) => ({
      at: row.createdAt || row.dateIssued || "",
      text: `Received certificate for ${row.eventName || "an event"}`,
    })),
    ...input.feedback.map((row) => ({
      at: row.createdAt || "",
      text: `Submitted feedback for ${row.eventName || row.title || "an event"}`,
    })),
  ];

  const seen = new Set<string>();
  return feed
    .filter((item) => item.at || item.text)
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
    .filter((item) => {
      if (seen.has(item.text)) return false;
      seen.add(item.text);
      return true;
    })
    .map((item) => {
      const at = new Date(item.at);
      if (Number.isNaN(at.getTime())) return item.text;
      const day = at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      return `${item.text} · ${day}`;
    });
}

/** Last profile shown, so the form can be refilled if the page recreates it. */
let lastAppliedProfile: UserProfile | null = null;

function applyProfile(profile: UserProfile) {
  lastAppliedProfile = profile;
  const displayName = profile.fullName || `${profile.firstName} ${profile.lastName}`.trim();
  setText(".main__user-name", displayName || profile.email);
  setInputValue("#profile-name", displayName);
  setInputValue("#profile-email", profile.email || "");
  setInputValue("#profile-student-number", profile.studentNumber || "");
  // Display names, not the stored codes ("bs-information-technology", "scmcs", "officer").
  const org = organizationRoleParts(profile.organizationRole);
  setInputValue("#profile-course", courseLabel(profile.course));
  setInputValue("#profile-department", schoolLabel(profile.school));
  setInputValue("#profile-organization", profile.organizationPart || "None");
  setInputValue("#profile-org-role", org.role || "None");
  // Organization position — never the account role.
  setInputValue("#profile-org-position", org.position);
  // RFID card: number, "Registered"/"Not Registered", and hide the "link your
  // card" prompts when one is linked (the page otherwise kept its default).
  const rfid = String(profile.rfidNumber || "").trim();
  setInputValue("#profile-rfid", rfid);
  setInputValue("#profile-rfid-status", rfid ? "Registered" : "Not Registered");
  const banner = document.getElementById("rfid-verify-banner");
  if (banner) banner.hidden = Boolean(rfid);
  const panel = document.getElementById("rfid-verify-panel");
  if (panel && rfid) panel.hidden = true;
  if (rfid) setInputValue("#profile-rfid-verify", rfid);
  setText(
    "#profile-about-title",
    `About ${profile.firstName?.trim() || displayName.split(/\s+/)[0] || "Student"}`,
  );
  applyAvatarToDom(profile.photoUrl || "");
  applyBannerToDom(profile.bannerUrl || "");

  const info = {
    name: displayName,
    email: profile.email || "",
    studentNumber: profile.studentNumber || "",
    course: courseLabel(profile.course),
    department: schoolLabel(profile.school),
    organization: profile.organizationPart || "None",
    orgRole: organizationRoleParts(profile.organizationRole).role || "None",
    orgPosition: organizationRoleParts(profile.organizationRole).position,
  };
  safeSetLocalStorage(getProfileInfoStorageKey(profile.id || profile.email), JSON.stringify(info));
  syncProfileToLegacyStorage(profile);
}

export function ProfileDataBridge() {
  const { user } = useAuth();
  // Depend on primitives: AuthProvider hands out a new user object on every
  // "dcspace-profile-updated" event, which used to restart this effect in a loop.
  const userName = user?.name || "";
  const userRole = user?.role || "";

  // Opening/refreshing /profile directly, the page inserts its form again after
  // its own scripts load, which wiped the values we filled (it then showed blanks
  // or the design's sample profile). Refill whenever a fresh, empty form appears —
  // never while the person is editing.
  useEffect(() => {
    let frame = 0;
    const refill = () => {
      frame = 0;
      const profile = lastAppliedProfile;
      const nameInput = document.getElementById("profile-name") as HTMLInputElement | null;
      if (!profile || !nameInput || nameInput.value.trim()) return;
      const editing = document.getElementById("save-profile-btn")?.classList.contains("is-editing");
      if (editing) return;
      applyProfile(profile);
    };
    const observer = new MutationObserver(() => {
      if (!frame) frame = window.requestAnimationFrame(refill);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    // applyProfile() itself fires "dcspace-profile-updated"; ignore events while a
    // load is in progress so the page does not refetch itself forever.
    let inFlight = false;

    const run = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        // None of these depend on the profile response, so they load in parallel with it.
        const listsPromise = Promise.all([
          fetch("/api/user/attendance", { cache: "no-store" }),
          fetch("/api/user/certificates", { cache: "no-store" }),
          fetch("/api/user/feedback?mine=1", { cache: "no-store" }),
          fetch("/api/user/activity?limit=20", { cache: "no-store" }),
        ]);
        listsPromise.catch(() => {});
        const profileRes = await fetch("/api/user/profile", {
          cache: "no-store",
          headers: (() => {
            const session = readAuthSession();
            return session?.token ? { Authorization: `Bearer ${session.token}` } : undefined;
          })(),
        });
        if (!profileRes.ok || cancelled) return;

        const { profile } = (await profileRes.json()) as { profile: UserProfile };
        if (cancelled) return;
        applyProfile(profile);

        const authSession = readAuthSession();
        if (authSession?.token) {
          saveAuthSession(authSession.token, profile);
        }

        const [attendanceRes, certificatesRes, feedbackRes, activityRes] = await listsPromise;

        if (cancelled) return;

        const attendance = attendanceRes.ok
          ? ((await attendanceRes.json()) as { attendance?: AttendanceRow[] }).attendance || []
          : [];
        const certificates = certificatesRes.ok
          ? ((await certificatesRes.json()) as { certificates?: CertificateRow[] }).certificates || []
          : [];
        const feedback = feedbackRes.ok
          ? ((await feedbackRes.json()) as { feedback?: FeedbackRow[] }).feedback || []
          : [];
        const activities = activityRes.ok
          ? ((await activityRes.json()) as {
              activities?: Array<{ type?: string; targetTitle?: string; createdAt?: string }>;
            }).activities || []
          : [];

        // Same rule as the Completed Attendance list: one per event, completed only.
        setStatValue(
          "Events Attended",
          new Set(
            attendance
              .filter((row) =>
                typeof row.attendanceComplete === "boolean"
                  ? row.attendanceComplete
                  : Boolean(row.qualifiedForCertificate) || row.action === "out",
              )
              .map((row) => String(row.eventId || row.eventTitle || ""))
              .filter(Boolean),
          ).size,
        );
        setStatValue("Certificates Earned", certificates.length);
        setStatValue("Feedback Submitted", feedback.length);
        setRecentActivity(buildActivityFeed({ attendance, certificates, feedback, activities }));

        wireProfileSave();
      } catch {
        const session = readAuthSession();
        if (session?.user) {
          applyProfile(session.user);
          wireProfileSave();
        } else if (userName) {
          setText(".main__user-name", userName);
          setInputValue("#profile-name", userName);
        }
      } finally {
        inFlight = false;
      }
    };

    const authHeaders = () => {
      const session = readAuthSession();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (session?.token) headers.Authorization = `Bearer ${session.token}`;
      return headers;
    };

    const persistProfile = async (extra: Record<string, string> = {}) => {
      const name = (document.getElementById("profile-name") as HTMLInputElement | null)?.value || "";
      const course = (document.getElementById("profile-course") as HTMLInputElement | null)?.value || "";
      const school = (document.getElementById("profile-department") as HTMLInputElement | null)?.value || "";
      const organizationPart =
        (document.getElementById("profile-organization") as HTMLInputElement | null)?.value || "";
      const organizationRole =
        (document.getElementById("profile-org-role") as HTMLInputElement | null)?.value || "";
      const rfidNumber =
        (document.getElementById("profile-rfid") as HTMLInputElement | null)?.value?.trim() || "";
      const res = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({
          fullName: name,
          // The fields show display names; save the stored codes (role key only,
          // same rule as sign-up and the profile hydration save).
          course: courseCode(course),
          school: schoolCode(school),
          organizationPart: organizationPart === "None" ? "" : organizationPart,
          organizationRole: organizationRoleCode(organizationRole),
          rfidNumber,
          ...extra,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to save profile.");
      if (data.profile) {
        applyProfile(data.profile);
        const session = readAuthSession();
        if (session?.token) saveAuthSession(session.token, data.profile);
      }
    };

    const wireProfileSave = () => {
      const saveBtn = document.getElementById("save-profile-btn");
      if (saveBtn && saveBtn.dataset.dcWired !== "1") {
        saveBtn.dataset.dcWired = "1";
        saveBtn.addEventListener("click", () => {
          window.setTimeout(() => {
            if ((saveBtn.textContent || "").trim().toLowerCase() !== "edit") return;
            void persistProfile().catch((error) => {
              window.alert(error instanceof Error ? error.message : "Failed to save profile.");
            });
          }, 0);
        });
      }

      const avatarInput = document.getElementById("avatar-photo-input") as HTMLInputElement | null;
      if (avatarInput && avatarInput.dataset.dcWired !== "1") {
        avatarInput.dataset.dcWired = "1";
        // Fallback only (the profile page's own handler normally takes the
        // upload first): shrink like that handler does and report failures,
        // instead of saving the raw file and hiding the "too large" error.
        avatarInput.addEventListener("change", () => {
          window.setTimeout(() => {
            const photoUrl = document.getElementById("profile-avatar")?.style.backgroundImage || "";
            const match = photoUrl.match(/url\(["']?(.*?)["']?\)/);
            if (match?.[1]) {
              void compressDataUrl(match[1], 512)
                .then((small) => persistProfile({ photoUrl: small }))
                .catch((error) => {
                  window.alert(error instanceof Error ? error.message : "Could not save profile photo.");
                });
            }
          }, 250);
        });
      }

      const bannerInput = document.getElementById("banner-photo-input") as HTMLInputElement | null;
      if (bannerInput && bannerInput.dataset.dcWired !== "1") {
        bannerInput.dataset.dcWired = "1";
        bannerInput.addEventListener("change", () => {
          window.setTimeout(() => {
            const bannerUrl = document.getElementById("profile-banner")?.style.backgroundImage || "";
            const match = bannerUrl.match(/url\(["']?(.*?)["']?\)/);
            if (match?.[1]) {
              void compressDataUrl(match[1], 960)
                .then((small) => persistProfile({ bannerUrl: small }))
                .catch((error) => {
                  window.alert(error instanceof Error ? error.message : "Could not save cover photo.");
                });
            }
          }, 250);
        });
      }
    };

    const t1 = window.setTimeout(run, 120);
    const t2 = window.setTimeout(run, 500);
    // Profile data rarely changes; focus / profile-updated events refresh it sooner.
    const stopPoll = startSmartPoll(run, 30000);
    const onProfileUpdated = () => {
      void run();
    };
    window.addEventListener("dcspace-profile-updated", onProfileUpdated);
    window.addEventListener("focus", onProfileUpdated);

    return () => {
      cancelled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      stopPoll();
      window.removeEventListener("dcspace-profile-updated", onProfileUpdated);
      window.removeEventListener("focus", onProfileUpdated);
    };
  }, [userName, userRole]);

  return null;
}
