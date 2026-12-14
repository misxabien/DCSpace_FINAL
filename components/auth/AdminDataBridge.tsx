"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { buildEmptyStateMarkup } from "@/lib/ui/empty-state";
import {
  hideLegacyDemoContent,
  patchChildren,
  setCardRowEmptyState,
  setEventsEmptyState,
  ensureEventsFooterAtBottom,
  updateEventsPagers,
  patchTableRows,
  setStatByLabel,
  setStatCardsLoading,
  clearRemainingStatCardLoading,
  clearStatCardLoading,
  setLegacyHidden,
  paintEventThumb,
} from "@/lib/legacy-dom-patch";
import { startSmartPoll } from "@/lib/client/smart-poll";
import { attachSharedPager, attachTablePager } from "@/lib/client/table-pager";
import { isEventLiveNow } from "@/lib/events/live-now";
import { getAdminFilters } from "@/components/legacy/bindAdminFilterDropdowns";
import {
  campusTime,
  filterRange,
  inRange,
  matchesAnyCourse,
  matchesOrganization,
} from "@/lib/admin/filter-match";

const STAT_LOADING_PAGES = new Set([
  "home12",
  "user27",
  "cert45",
  "report51",
  "reportgen53",
]);

type DashboardPayload = {
  stats: {
    totalEvents: number;
    ongoingEvents: number;
    totalUsers: number;
    certificatesGenerated: number;
    attendanceRate: number;
    feedbackReceived: number;
    pendingEvents: number;
    approvedEvents?: number;
    completedEvents?: number;
    facultyUsers: number;
    newUsers: number;
    activeUsers: number;
  };
  attention: Array<{
    title: string;
    reason: string;
    status: string;
    id: string;
    dateLabel?: string;
    location?: string;
    organizerName?: string;
  }>;
  todayEvents?: Array<{
    id: string;
    title: string;
    status: string;
    dateLabel?: string;
    location?: string;
    startsAt?: string;
    endsAt?: string;
    timeRemaining?: string;
  }>;
  charts?: {
    monthly: {
      labels: string[];
      counts: number[];
      peakIndex: number;
      peakLabel: string;
    };
    topAttendance: Array<{
      eventId: string;
      title: string;
      present: number;
      capacity: number | null;
      percent: number;
      detail: string;
    }>;
    eventTypes: Array<{
      key: string;
      label: string;
      color: string;
      count: number;
      percent: number;
    }>;
    range?: string;
  };
  events: {
    pending: Array<{
      id: string;
      title: string;
      organizerName: string;
      organizerEmail: string;
      dateLabel: string;
      status: string;
      location: string;
      startsAt: string;
      reservationStatus?: string;
    }>;
    approved: Array<{
      id: string;
      title: string;
      organizerName: string;
      reviewedByEmail: string;
      dateLabel: string;
      status: string;
      location: string;
      startsAt: string;
      reservationStatus?: string;
    }>;
  };
  users: Array<{
    id: string;
    fullName: string;
    email: string;
    role: string;
    course: string;
    organizationPart: string;
    studentNumber: string;
    createdAt?: string;
  }>;
  activities: Array<{
    type: string;
    actorName: string;
    actorEmail: string;
    actorRole: string;
    targetTitle: string;
    organization: string;
    dateLabel: string;
  }>;
  attendance: Array<{
    participantName: string;
    eventName: string;
    time: string;
    action: string;
    status: string;
  }>;
  feedback: Array<{
    type: string;
    eventName: string;
    submittedBy: string;
    dateLabel: string;
    comment: string;
    rating?: string | number;
  }>;
};

function pageIdFromPath(pathname: string) {
  if (!pathname.startsWith("/admin")) return "";
  if (pathname === "/admin") return "login02";
  const part = pathname.replace(/^\/admin\/?/, "").split("/")[0] || "";
  return part;
}

function activityLabel(type: string) {
  switch (type) {
    case "user_registered":
      return "Registered account";
    case "user_login":
      return "Signed in";
    case "event_submitted":
      return "Submitted event";
    case "event_approved":
      return "Event approved";
    case "event_rejected":
      return "Event rejected";
    case "event_deleted":
      return "Event deleted";
    case "attendance_recorded":
      return "Attendance recorded";
    case "feedback_submitted":
      return "Submitted feedback";
    case "certificate_generated":
      return "Certificate generated";
    default:
      return type.replace(/_/g, " ");
  }
}

function rolePillClass(role: string) {
  const r = role.toLowerCase();
  if (r.includes("super")) return "super-admin";
  if (r.includes("admin")) return "admin";
  if (r.includes("organizer") || r.includes("faculty")) return "organizer";
  return "student";
}

function hydrateHome(root: Element, data: DashboardPayload) {
  setStatByLabel(root, "Total Events", data.stats.totalEvents);
  setStatByLabel(root, "Ongoing Events", data.stats.ongoingEvents);
  setStatByLabel(root, "Total Users", data.stats.totalUsers);
  setStatByLabel(root, "Certificates Generated", data.stats.certificatesGenerated);
  setStatByLabel(root, "Attendance Rate", `${data.stats.attendanceRate}%`);
  setStatByLabel(root, "Feedback Received", data.stats.feedbackReceived);

  const cardRows = Array.from(root.querySelectorAll(".card-row"));
  const attentionRow = cardRows[0] || null;
  const todayRow = cardRows[1] || null;

  const openEvent = (id: string, status: string) => {
    window.location.href = `/admin/edetails14?id=${encodeURIComponent(id)}&status=${encodeURIComponent(
      status === "pending" ? "validated" : status,
    )}`;
  };

  patchChildren(attentionRow, "article.event-card", data.attention.slice(0, 3), (card, item) => {
    const title = card.querySelector("h4");
    const label = card.querySelector(".meta-label");
    const value = card.querySelector(".meta-value");
    if (title) title.textContent = item.title;
    if (label) label.textContent = "Reason";
    if (value) value.textContent = item.reason;
    card.setAttribute("data-event-id", item.id);
    card.style.cursor = "pointer";
    card.onclick = () => openEvent(item.id, item.status);
  });
  setCardRowEmptyState(attentionRow, data.attention.length === 0, {
    title: "No events requiring attention.",
    text: "Pending, postponed, or rejected events will appear here when they need review.",
  });

  const todayEvents = data.todayEvents || [];
  patchChildren(todayRow, "article.event-card", todayEvents.slice(0, 3), (card, item) => {
    const title = card.querySelector("h4");
    const label = card.querySelector(".meta-label");
    const value = card.querySelector(".meta-value");
    if (title) title.textContent = item.title;
    if (label) label.textContent = "Time Remaining";
    if (value) value.textContent = item.timeRemaining || "Schedule TBA";
    card.setAttribute("data-event-id", item.id);
    card.style.cursor = "pointer";
    card.onclick = () => openEvent(item.id, item.status);
  });
  setCardRowEmptyState(todayRow, todayEvents.length === 0, {
    title: "No events scheduled for today.",
    text: "Approved and live events happening today will appear here.",
  });

  hydrateQuickCharts(root, data.charts);

  const patchEventTable = (
    panel: string,
    rows: Array<{
      id: string;
      title: string;
      organizerName: string;
      organizerEmail?: string;
      reviewedByEmail?: string;
      dateLabel: string;
      status: string;
    }>,
    mode: "submitted" | "approved",
  ) => {
    const table = root.querySelector(`[data-panel="${panel}"] table`);
    patchTableRows(table, rows, (tr, row) => {
      const cells = tr.querySelectorAll("td");
      const who =
        mode === "submitted"
          ? row.organizerName || row.organizerEmail || "—"
          : ("reviewedByEmail" in row && row.reviewedByEmail) || "Admin";
      if (cells[1]) cells[1].textContent = row.title;
      if (cells[2]) cells[2].textContent = row.organizerName || "—";
      if (cells[3]) cells[3].textContent = who;
      if (cells[4]) cells[4].textContent = row.dateLabel;
      if (cells[5]) cells[5].textContent = row.status.toUpperCase();
      const link = tr.querySelector<HTMLAnchorElement>("a.view-btn");
      if (link && row.id) {
        link.href = `/admin/edetails14?id=${encodeURIComponent(row.id)}&status=${encodeURIComponent(
          row.status === "pending" ? "validated" : row.status,
        )}`;
      }
    });
  };

  patchEventTable("submitted", data.events.pending, "submitted");
  patchEventTable("approved", data.events.approved, "approved");

  const submittedPanel = root.querySelector('[data-panel="submitted"]');
  const approvedPanel = root.querySelector('[data-panel="approved"]');
  setCardRowEmptyState(
    submittedPanel?.querySelector(".table-wrap") || submittedPanel,
    data.events.pending.length === 0,
    {
      title: "No newly submitted events.",
      text: "Organizer submissions will appear in this table.",
    },
  );
  setCardRowEmptyState(
    approvedPanel?.querySelector(".table-wrap") || approvedPanel,
    data.events.approved.length === 0,
    {
      title: "No newly approved events.",
      text: "Recently approved events will appear in this table.",
    },
  );

  patchTableRows(root.querySelector('[data-panel="attendance"] table'), data.attendance, (tr, row) => {
    const cells = tr.querySelectorAll("td");
    if (cells[1]) cells[1].textContent = row.participantName;
    if (cells[2]) cells[2].textContent = row.eventName;
    if (cells[3]) cells[3].textContent = row.time;
    if (cells[4]) cells[4].textContent = row.action;
    if (cells[5]) cells[5].textContent = row.status;
  });

  patchTableRows(root.querySelector("#feedback-table"), data.feedback, (tr, row) => {
    const cells = tr.querySelectorAll("td");
    if (cells[1]) cells[1].textContent = row.type;
    if (cells[2]) cells[2].textContent = row.eventName;
    if (cells[3]) cells[3].textContent = row.submittedBy;
    if (cells[4]) cells[4].textContent = row.dateLabel;
  });

  const activityBox = submittedPanel?.closest(".panel-box");
  const activityPager = activityBox?.querySelector(".pager");
  if (activityBox && activityPager) {
    const pagerSpans = activityPager.querySelectorAll("span");
    attachSharedPager({
      activeTable: () =>
        Array.from(activityBox.querySelectorAll<HTMLElement>("[data-panel]"))
          .find((panel) => panel.querySelector("table") && getComputedStyle(panel).display !== "none")
          ?.querySelector("table") || null,
      summaryLabel: pagerSpans[0] || null,
      pageLabel: pagerSpans[1] || null,
      prevButton: activityPager.querySelector<HTMLElement>('[aria-label="Previous page"]'),
      nextButton: activityPager.querySelector<HTMLElement>('[aria-label="Next page"]'),
      switchers: activityBox.querySelectorAll<HTMLElement>("button[data-panel]"),
    });
  }
}

function hydrateQuickCharts(
  root: Element,
  charts: DashboardPayload["charts"] | undefined,
) {
  if (!charts) return;

  const monthlyBox = root.querySelector<HTMLElement>('[data-chart="monthly"]');
  if (monthlyBox) {
    const counts = charts.monthly.counts || [];
    const max = Math.max(1, ...counts);
    const bars = monthlyBox.querySelectorAll<HTMLElement>(".bars span");
    bars.forEach((bar, index) => {
      const count = Number(counts[index] || 0);
      const height = Math.max(8, Math.round((count / max) * 100));
      bar.style.height = `${height}%`;
      bar.classList.toggle("active", index === charts.monthly.peakIndex && count > 0);
      bar.title = `${charts.monthly.labels[index] || ""}: ${count} event${count === 1 ? "" : "s"}`;
    });
    const caption = monthlyBox.querySelector(".chart-caption");
    if (caption) {
      const peakCount = counts[charts.monthly.peakIndex] || 0;
      caption.textContent =
        peakCount > 0
          ? `When are events usually the busiest? Peak: ${charts.monthly.peakLabel}`
          : "When are events usually the busiest?";
    }
  }

  const attendanceBox = root.querySelector<HTMLElement>('[data-chart="attendance"]');
  if (attendanceBox) {
    const list =
      attendanceBox.querySelector(".qc-attend-list") ||
      attendanceBox.querySelector(".rank-list");
    if (list) {
      const rows = charts.topAttendance || [];
      list.classList.add("qc-attend-list");
      list.classList.remove("rank-list");
      if (!rows.length) {
        list.innerHTML =
          '<p class="chart-caption" style="margin:8px 0 0;text-align:left;">No attendance records yet.</p>';
      } else {
        list.innerHTML = rows
          .map(
            (row) => `
          <article class="qc-attend-row">
            <h5 class="qc-attend-title">${escapeHtml(row.title)}</h5>
            <p class="qc-attend-meta">${escapeHtml(row.detail)}</p>
            <div class="qc-attend-track" role="presentation">
              <span class="qc-attend-fill" style="width:${Math.max(6, Math.min(100, row.percent))}%"></span>
            </div>
          </article>`,
          )
          .join("");
      }
    }
  }

  const typesBox = root.querySelector<HTMLElement>('[data-chart="event-types"]');
  if (typesBox) {
    const types = charts.eventTypes || [];
    const total = types.reduce((sum, row) => sum + Number(row.count || 0), 0);
    const donutHost = typesBox.querySelector<HTMLElement>("[data-donut-host]");
    const legend = typesBox.querySelector("[data-chart-legend]");

    const highlight =
      total > 0
        ? [...types].sort((a, b) => b.count - a.count || b.percent - a.percent)[0]
        : null;

    if (donutHost) {
      donutHost.innerHTML = buildDonutSvg(types, total, highlight?.percent || 0, highlight?.color);
    }

    if (legend) {
      legend.innerHTML = (types.length ? types : [])
        .map(
          (row) =>
            `<span><i style="background:${escapeHtml(row.color)}"></i> ${escapeHtml(row.label)}${
              total > 0 ? ` (${row.count})` : ""
            }</span>`,
        )
        .join("");
    }
  }
}

function buildDonutSvg(
  types: Array<{ color: string; count: number; percent: number; label: string }>,
  total: number,
  labelPercent: number,
  labelColor?: string,
) {
  const size = 180;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 58;
  const stroke = 26;
  const circumference = 2 * Math.PI * radius;

  if (total <= 0) {
    return `
      <svg class="qc-donut-svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
        <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#e8eef8" stroke-width="${stroke}" />
        <text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" class="qc-donut-text" fill="#94a3b8">0%</text>
      </svg>`;
  }

  let cursor = 0;
  const arcs = types
    .filter((row) => row.count > 0)
    .map((row) => {
      const length = (row.count / total) * circumference;
      // Draw from the top (-90deg); dashoffset walks clockwise.
      const circle = `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${escapeHtml(
        row.color,
      )}" stroke-width="${stroke}" stroke-linecap="butt" stroke-dasharray="${length} ${
        circumference - length
      }" stroke-dashoffset="${circumference - cursor}" transform="rotate(-90 ${cx} ${cy})" />`;
      cursor += length;
      return circle;
    })
    .join("");

  return `
    <svg class="qc-donut-svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
      <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#edf2f7" stroke-width="${stroke}" />
      ${arcs}
      <text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" class="qc-donut-text" fill="${escapeHtml(
        labelColor || "#448aff",
      )}">${labelPercent}%</text>
    </svg>`;
}

function escapeHtml(value: string) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function accountCreatedLabel(createdAt?: string) {
  const date = createdAt ? new Date(createdAt) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function hydrateUsers(root: Element, data: DashboardPayload) {
  setStatByLabel(root, "Total Users", data.stats.totalUsers);
  setStatByLabel(root, "Active Users", data.stats.activeUsers);
  setStatByLabel(root, "New Users", data.stats.newUsers);
  setStatByLabel(root, "Total Faculty Users", data.stats.facultyUsers);
}

type UserDirectoryPayload = {
  users: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    activityType: string;
    activityAt: string;
    createdAt: string;
  }>;
  total: number;
  page: number;
  pages: number;
};

const USERS_PAGE_SIZE = 5;
const usersList = {
  root: null as Element | null,
  page: 1,
  sort: "newest" as "newest" | "name-asc" | "name-desc",
  request: 0,
};

/** ‹ › paging and Ascending / Descending under the Users table (wired once per page visit). */
function wireUsersFooter(root: Element, footer: Element) {
  if (!(footer instanceof HTMLElement) || footer.dataset.dcUsersPager === "1") return;
  footer.dataset.dcUsersPager = "1";
  const reload = () => void loadUsersPage(root);
  const on = (button: Element | null, action: () => void) => {
    button?.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (button.getAttribute("aria-disabled") === "true") return;
        action();
        reload();
      },
      true,
    );
  };
  on(footer.querySelector('[aria-label="Previous page"]'), () => {
    usersList.page = Math.max(1, usersList.page - 1);
  });
  on(footer.querySelector('[aria-label="Next page"]'), () => {
    usersList.page += 1;
  });
  const sortButtons = Array.from(footer.querySelectorAll<HTMLButtonElement>(".sort-group button"));
  sortButtons.forEach((button) => {
    const dir = /descending/i.test(button.textContent || "") ? "desc" : "asc";
    // data-sort: the generic list sorter leaves these to the server-side sort.
    button.dataset.sort = dir;
    on(button, () => {
      usersList.sort = dir === "desc" ? "name-desc" : "name-asc";
      usersList.page = 1;
      sortButtons.forEach((other) => other.classList.toggle("active", other === button));
    });
  });
}

async function loadUsersPage(root: Element) {
  const table = root.querySelector<HTMLTableElement>(".users-table-panel table, .panel-box table");
  if (!table) return;
  if (usersList.root !== root) {
    // New visit to the page: start over.
    usersList.root = root;
    usersList.page = 1;
    usersList.sort = "newest";
  }
  const footer = table.closest(".users-table-panel, .panel-box")?.querySelector(".table-footer") || null;
  if (footer) wireUsersFooter(root, footer);
  onAdminFilterChange("u27", () => {
    usersList.page = 1;
    void loadUsersPage(root);
  });

  const filters = getAdminFilters("u27");
  const query = new URLSearchParams({
    page: String(usersList.page),
    pageSize: String(USERS_PAGE_SIZE),
    sort: usersList.sort,
    period: filters.period,
  });
  if (filters.date) query.set("date", filters.date);
  if (filters.organization) query.set("organization", filters.organization);
  if (filters.course) query.set("course", filters.course);

  const request = ++usersList.request;
  let data: UserDirectoryPayload | null = null;
  try {
    const res = await fetch(`/api/admin/users?${query}`, { cache: "no-store", credentials: "include" });
    if (res.ok) data = (await res.json()) as UserDirectoryPayload;
  } catch {
    /* keep what is shown */
  }
  // A newer request (another click) already replaced this one.
  if (!data || request !== usersList.request) return;
  usersList.page = data.page;

  patchTableRows(table, data.users, (tr, row) => {
    tr.setAttribute("data-user-id", row.id);
    const cells = tr.querySelectorAll("td");
    if (cells[1]) cells[1].textContent = row.name || row.email;
    if (cells[2]) cells[2].textContent = activityLabel(row.activityType);
    const roleCell = cells[3];
    if (roleCell) {
      const pill = roleCell.querySelector(".role-pill");
      const label = (row.role || "student").toUpperCase();
      if (pill) {
        pill.textContent = label;
        pill.className = `role-pill ${rolePillClass(row.role || "student")}`;
      } else {
        roleCell.textContent = label;
      }
    }
    if (cells[4]) cells[4].textContent = accountCreatedLabel(row.activityAt || row.createdAt);
    const view = tr.querySelector<HTMLElement>(".view-btn");
    if (view) {
      view.setAttribute("data-user-id", row.id);
      if (view instanceof HTMLAnchorElement) {
        view.href = `/admin/info30?id=${encodeURIComponent(row.id)}`;
      }
    }
  });

  // "No users match" note when the filters leave nobody. It lives in <tfoot>:
  // patchTableRows reuses every <tbody> row as a data row.
  let empty = table.querySelector<HTMLTableSectionElement>("tfoot[data-dc-users-empty]");
  if (!data.users.length && !empty) {
    empty = document.createElement("tfoot");
    empty.setAttribute("data-dc-users-empty", "");
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = Math.max(1, table.querySelectorAll("thead th").length);
    cell.style.cssText = "padding:22px;text-align:center;color:#64748b;";
    cell.textContent = "No users match these filters.";
    row.appendChild(cell);
    empty.appendChild(row);
    table.appendChild(empty);
  }
  if (empty) empty.hidden = data.users.length > 0;

  if (footer) {
    const spans = footer.querySelectorAll(".pager span");
    if (spans[0]) spans[0].textContent = `Show ${data.users.length} out of ${data.total} entries`;
    if (spans[1]) spans[1].textContent = data.total ? `Page ${data.page} of ${data.pages}` : "Page 0 of 0";
    const setDisabled = (button: Element | null, disabled: boolean) => {
      if (!(button instanceof HTMLElement)) return;
      button.setAttribute("aria-disabled", String(disabled));
      button.style.opacity = disabled ? "0.4" : "";
      button.style.cursor = disabled ? "default" : "";
    };
    setDisabled(footer.querySelector('[aria-label="Previous page"]'), data.page <= 1);
    setDisabled(footer.querySelector('[aria-label="Next page"]'), data.page >= data.pages);
  }
}

function hydrateEvents(
  root: Element,
  data: DashboardPayload,
  pageId: string,
  /** null = /api/events fetch failed; array (incl. empty) = live Mongo list */
  liveEvents: Array<{
    id: string;
    title: string;
    status: string;
    location?: string;
    dateLabel?: string;
    startsAt?: string;
    endsAt?: string;
    reservationStatus?: string;
    hasPoster?: boolean;
    attachments?: { poster?: string };
  }> | null = null,
) {
  type ListEvent = {
    id: string;
    title: string;
    organizerName?: string;
    dateLabel: string;
    status: string;
    location: string;
    startsAt?: string;
    endsAt?: string;
    reservationStatus?: string;
    posterUrl?: string;
  };

  const formatScheduleLabel = (startsAt?: string, fallback?: string) => {
    if (startsAt && /^\d{4}-\d{2}-\d{2}$/.test(startsAt.trim())) {
      // Date-only: new Date() would read it as UTC midnight and show "8:00 AM".
      const day = new Date(`${startsAt.trim()}T12:00:00`);
      if (!Number.isNaN(day.getTime())) {
        return day.toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "numeric" });
      }
    }
    if (startsAt) {
      const date = new Date(startsAt);
      if (!Number.isNaN(date.getTime())) {
        return date.toLocaleString("en-PH", {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        });
      }
    }
    if (fallback && !/^\d{4}-\d{2}-\d{2}T/.test(fallback)) return fallback;
    return fallback || "Date TBA";
  };

  const emptyByTab = {
    pending: {
      title: "No events pending approval.",
      text: "When organizers submit events for review, they will appear here for validation.",
    },
    pendingValidated: {
      title: "No validated reservations yet.",
      text: "Pending events with an approved eRoomReserve reservation will appear here.",
    },
    pendingNewlySubmitted: {
      title: "No newly submitted events.",
      text: "Events submitted by organizers first appear here under Pending Approval.",
    },
    approved: {
      title: "No approved events yet.",
      text: "Events you approve will show up in this list for scheduling and follow-up.",
    },
    approvedByYou: {
      title: "You haven't approved any events yet.",
      text: "Events you personally approve will appear in this section.",
    },
    ongoing: {
      title: "No ongoing events right now.",
      text: "Live events currently in progress will appear here.",
    },
    completed: {
      title: "No completed events yet.",
      text: "Finished events will appear here once they are marked complete.",
    },
    rejected: {
      title: "No rejected events.",
      text: "Events that are rejected during review will appear in this list.",
    },
    postponed: {
      title: "No postponed events.",
      text: "Events that have been postponed will appear in this list.",
    },
    cancelled: {
      title: "No cancelled events.",
      text: "Events that have been cancelled will appear in this list.",
    },
  };

  const fillList = (
    listId: string,
    events: ListEvent[],
    hrefFor: (event: ListEvent) => string,
    copy: { title: string; text: string },
  ) => {
    const list = root.querySelector(`#${listId}`);
    if (!list) return;
    patchChildren(list, "a.event-item", events, (el, event) => {
      const link = el as HTMLAnchorElement;
      link.href = hrefFor(event);
      const title = el.querySelector("h3");
      const paragraphs = el.querySelectorAll("p");
      if (title) title.textContent = event.title;
      if (paragraphs[0]) {
        paragraphs[0].textContent = event.dateLabel || event.startsAt || "Date TBA";
      }
      if (paragraphs[1]) paragraphs[1].textContent = event.location || "Venue TBA";
      paintEventThumb(el, event.posterUrl);
    });
    setEventsEmptyState(list, events.length === 0, copy);
    ensureEventsFooterAtBottom(list);
  };

  const fillPanel = (
    panel: Element | null,
    events: ListEvent[],
    detailPath: string,
    copy: { title: string; text: string },
    statusParam?: string,
  ) => {
    if (!panel) return;
    patchChildren(panel, "a.event-item", events, (el, event) => {
      const link = el as HTMLAnchorElement;
      const status = statusParam || event.status;
      link.href = `${detailPath}?id=${encodeURIComponent(event.id)}&status=${encodeURIComponent(status)}`;
      const title = el.querySelector("h3");
      const paragraphs = el.querySelectorAll("p");
      if (title) title.textContent = event.title;
      if (paragraphs[0]) paragraphs[0].textContent = event.dateLabel || "Date TBA";
      if (paragraphs[1]) paragraphs[1].textContent = event.location || "Venue TBA";
      paintEventThumb(el, event.posterUrl);
    });
    setEventsEmptyState(panel, events.length === 0, copy);
    ensureEventsFooterAtBottom(panel);
  };

  const mapped =
    liveEvents?.map((event) => ({
      id: event.id,
      title: event.title,
      dateLabel: formatScheduleLabel(event.startsAt, event.dateLabel || event.startsAt),
      status: event.status,
      location: event.location || "Venue TBA",
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      reservationStatus: event.reservationStatus || "",
      posterUrl:
        event.attachments?.poster ||
        (event.hasPoster ? `/api/events/${encodeURIComponent(event.id)}/attachments/poster` : ""),
    })) || [];

  // When /api/events succeeded, use that list even if a status bucket is empty
  // (do not fall back to dashboard demo rows). Dashboard only used if fetch failed.
  const pendingEvents =
    liveEvents !== null
      ? mapped.filter((event) => event.status === "pending")
      : data.events.pending.map((event) => ({
          id: event.id,
          title: event.title,
          dateLabel: formatScheduleLabel(event.startsAt, event.dateLabel),
          status: event.status,
          location: event.location || "Venue TBA",
          startsAt: event.startsAt,
          reservationStatus: event.reservationStatus || "",
        }));
  const APPROVED_STATUSES = ["approved", "live", "completed"];
  const approvedEvents =
    liveEvents !== null
      ? mapped.filter((event) => APPROVED_STATUSES.includes(event.status))
      : data.events.approved.filter((event) => APPROVED_STATUSES.includes(event.status));

  const isReservationValidated = (event: ListEvent) => {
    const status = String(event.reservationStatus || "").toLowerCase();
    return status === "approved" || status === "completed";
  };

  // Organizer submissions land in Newly Submitted first. After eRoomReserve
  // validates the room, they move to Validated Reservations — still pending.
  const pendingHost = root.querySelector("#pending-list");
  const pendingPanels = pendingHost
    ? Array.from(pendingHost.querySelectorAll<HTMLElement>(".events-panel"))
    : [];
  if (pendingPanels.length >= 2) {
    const validatedPending = pendingEvents.filter(isReservationValidated);
    const newlySubmitted = pendingEvents.filter((event) => !isReservationValidated(event));
    fillPanel(
      pendingPanels[0],
      validatedPending,
      "/admin/edetails14",
      emptyByTab.pendingValidated,
      "validated",
    );
    fillPanel(
      pendingPanels[1],
      newlySubmitted,
      "/admin/edetails14",
      emptyByTab.pendingNewlySubmitted,
      "pending",
    );
  } else {
    fillList(
      "pending-list",
      pendingEvents,
      (event) =>
        `/admin/edetails14?id=${encodeURIComponent(event.id)}&status=${
          isReservationValidated(event) ? "validated" : "pending"
        }`,
      emptyByTab.pending,
    );
  }
  fillList(
    "approved-list",
    approvedEvents,
    (event) =>
      `/admin/aed15?id=${encodeURIComponent(event.id)}&status=${encodeURIComponent(event.status)}`,
    emptyByTab.approved,
  );

  // Differentiate empty copy under "Approved Events" vs "Approved Events By You".
  const approvedList = root.querySelector("#approved-list");
  if (approvedList) {
    approvedList.querySelectorAll<HTMLElement>(".events-panel").forEach((panel) => {
      const heading =
        panel
          .closest(".events-block")
          ?.previousElementSibling?.querySelector(".heading-text")
          ?.textContent?.trim()
          .toLowerCase() || "";
      const copy = heading.includes("by you") ? emptyByTab.approvedByYou : emptyByTab.approved;
      setEventsEmptyState(panel, approvedEvents.length === 0, copy);
    });
  }

  // Pending / Approved list toggle is only for event13 — never overwrite
  // Ongoing / Completed / Inactive tab selection on other category pages.
  if (pageId === "event13") {
    try {
      const tab = new URLSearchParams(window.location.search).get("tab");
      const approvedHost = root.querySelector<HTMLElement>("#approved-list");
      const pendingHost = root.querySelector<HTMLElement>("#pending-list");
      const showApproved = tab === "approved";
      if (approvedHost) approvedHost.hidden = !showApproved;
      if (pendingHost) pendingHost.hidden = showApproved;

      root
        .querySelectorAll<HTMLElement>(".event-tabs [data-status], [data-events-tab]")
        .forEach((btn) => {
          const key =
            btn.getAttribute("data-status") ||
            btn.getAttribute("data-events-tab") ||
            "";
          const active = showApproved ? key === "approved" : key === "pending";
          btn.classList.toggle("active", active);
          btn.classList.toggle("is-active", active);
          btn.setAttribute("aria-selected", active ? "true" : "false");
        });

      const subtitle = document.getElementById("page-subtitle");
      if (subtitle) {
        subtitle.hidden = false;
        subtitle.textContent = showApproved ? "Approved Events" : "Pending Approval";
      }
    } catch {
      /* ignore */
    }
  }

  const panels = Array.from(root.querySelectorAll(".events-panel"));

  if (pageId === "complete18") {
    const startMs = (event: ListEvent) => Date.parse(String(event.startsAt || "")) || 0;
    fillPanel(
      panels[0] || null,
      mapped
        .filter((event) => event.status === "completed")
        .sort((a, b) => startMs(b) - startMs(a)),
      "/admin/cc19",
      emptyByTab.completed,
    );
  }
  if (pageId === "ongoing16") {
    fillPanel(
      panels[0] || null,
      mapped.filter((event) => isEventLiveNow(event)),
      "/admin/live16",
      emptyByTab.ongoing,
    );
  }
  if (pageId === "inactive20") {
    fillPanel(
      panels[0] || null,
      mapped.filter((event) => event.status === "rejected"),
      "/admin/rejected21",
      emptyByTab.rejected,
    );
    fillPanel(
      panels[1] || null,
      mapped.filter((event) => event.status === "postponed"),
      "/admin/postponed22",
      emptyByTab.postponed,
    );
    fillPanel(
      panels[2] || null,
      mapped.filter((event) => event.status === "cancelled"),
      "/admin/c23",
      emptyByTab.cancelled,
    );
  }

  updateEventsPagers(root);
}

function setFbStat(root: ParentNode, label: string, value: string | number) {
  root.querySelectorAll(".fb-stat").forEach((card) => {
    const head = card.querySelector(".fb-stat-head span, .fb-stat-head");
    if (!head) return;
    if (!(head.textContent || "").toLowerCase().includes(label.toLowerCase())) return;
    const valueEl = card.querySelector(".fb-stat-body .value, .value");
    if (valueEl) valueEl.textContent = String(value);
  });
}

type AttDayEvent = {
  id: string;
  title: string;
  status: string;
  startsAt?: string;
  endsAt?: string;
  location?: string;
  reservationRoomName?: string;
  department?: string;
  organizerName?: string;
  organizerEmail?: string;
  allowedCourses?: string[];
};

const ATT_EVENTS_CACHE_MS = 30_000;
let attEventsCache: { at: number; events: AttDayEvent[] } | null = null;
const attOrgByEmail = new Map<string, string>();
const attTemplates = new WeakMap<Element, { group: HTMLElement; card: HTMLElement }>();
let attRoot: Element | null = null;
let attRequest = 0;
let attListenersAdded = false;

const ATT_STATUS: Record<string, { cls: string; label: string }> = {
  approved: { cls: "upcoming", label: "Upcoming" },
  live: { cls: "ongoing", label: "Ongoing" },
  completed: { cls: "complete", label: "Completed" },
};

const campusClock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });

function campusToday() {
  const t = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

async function loadAttendanceEvents(): Promise<AttDayEvent[]> {
  if (attEventsCache && Date.now() - attEventsCache.at < ATT_EVENTS_CACHE_MS) return attEventsCache.events;
  const res = await fetch("/api/events?limit=500", { cache: "no-store", credentials: "include" });
  if (!res.ok) return attEventsCache?.events || [];
  const events = ((await res.json()) as { events?: AttDayEvent[] }).events || [];
  attEventsCache = { at: Date.now(), events };
  return events;
}

/** Each organizer's organization (events don't store it), fetched once per person. */
async function loadOrganizerOrgs(emails: string[]) {
  const missing = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))].filter(
    (e) => !attOrgByEmail.has(e),
  );
  if (!missing.length) return;
  try {
    const res = await fetch(`/api/admin/users?limit=200&emails=${encodeURIComponent(missing.join(","))}`, {
      cache: "no-store",
      credentials: "include",
    });
    const payload = res.ok
      ? ((await res.json()) as { users?: Array<{ email?: string; organizationPart?: string }> })
      : null;
    for (const email of missing) attOrgByEmail.set(email, "");
    for (const user of payload?.users || []) {
      attOrgByEmail.set(String(user.email || "").toLowerCase(), String(user.organizationPart || ""));
    }
  } catch {
    /* show the department / organizer name instead */
  }
}

/**
 * Attendance main page: "Events on This Day" for the day picked in the strip
 * (and month menu), grouped by start time, filtered by Select Organization /
 * Select Course. It used to show the same fixed list whatever day was picked.
 */
async function renderAttendanceDay(root: Element) {
  attRoot = root;
  const title = root.querySelector(".att-events-title");
  if (!title) return;

  // Keep a pristine copy of the design's time group and card to clone from.
  let templates = attTemplates.get(root);
  if (!templates) {
    const group = root.querySelector<HTMLElement>(".att-time-group");
    const card = group?.querySelector<HTMLElement>("a.att-event-card");
    if (!group || !card) return;
    templates = { group: group.cloneNode(true) as HTMLElement, card: card.cloneNode(true) as HTMLElement };
    // The page hides the design's samples before this runs; the copies must not
    // inherit that (class, hidden attribute and inline display: none).
    setLegacyHidden(templates.group, false);
    setLegacyHidden(templates.card, false);
    templates.group.querySelectorAll<HTMLElement>("[hidden], .dc-legacy-hidden").forEach((el) => setLegacyHidden(el, false));
    attTemplates.set(root, templates);
    // The design's sample groups never show.
    root.querySelectorAll(".att-time-group:not([data-dc-day-group])").forEach((el) => el.remove());
  }

  const w = window as unknown as { __dcAttDate?: string; __dcAttOrg?: string; __dcAttCourse?: string };
  const day = w.__dcAttDate || campusToday();
  const org = w.__dcAttOrg || "";
  const course = w.__dcAttCourse || "";
  const request = ++attRequest;

  const events = await loadAttendanceEvents();
  const range = filterRange({ date: day });
  const onDay = events.filter((event) => {
    if (!ATT_STATUS[event.status] || !range) return false;
    const start = campusTime(event.startsAt);
    if (!Number.isFinite(start)) return false;
    const endRaw = campusTime(event.endsAt);
    const end = Number.isFinite(endRaw) && endRaw >= start ? endRaw : start;
    return start < range.end && end >= range.start;
  });
  await loadOrganizerOrgs(onDay.map((event) => String(event.organizerEmail || "")));
  if (request !== attRequest) return; // a newer pick already took over

  const orgOf = (event: AttDayEvent) =>
    attOrgByEmail.get(String(event.organizerEmail || "").toLowerCase()) || "";
  const shown = onDay
    .filter((event) => matchesOrganization(orgOf(event), org) && matchesAnyCourse(event.allowedCourses, course))
    .sort((a, b) => campusTime(a.startsAt) - campusTime(b.startsAt));

  // Background refreshes with nothing new keep the cards (and collapsed groups) as they are.
  const key = JSON.stringify([
    day,
    org,
    course,
    onDay.length,
    shown.map((e) => [e.id, e.title, e.status, e.startsAt, e.endsAt, e.location, e.reservationRoomName, orgOf(e)]),
  ]);
  if (root instanceof HTMLElement && root.dataset.dcAttKey === key && root.querySelector("[data-dc-day-group], [data-dc-day-empty]")) return;
  if (root instanceof HTMLElement) root.dataset.dcAttKey = key;

  root.querySelectorAll("[data-dc-day-group], [data-dc-day-empty]").forEach((el) => el.remove());
  let anchor: Element = title;
  const place = (el: Element) => {
    anchor.insertAdjacentElement("afterend", el);
    anchor = el;
  };

  if (!shown.length) {
    const empty = document.createElement("p");
    empty.dataset.dcDayEmpty = "1";
    empty.style.cssText = "margin:12px 0 24px;color:#64748b;font-size:14px;";
    empty.textContent =
      onDay.length && (org || course) ? "No events on this day match these filters." : "No events on this day.";
    place(empty);
    return;
  }

  const groups = new Map<string, AttDayEvent[]>();
  for (const event of shown) {
    const label = campusClock(campusTime(event.startsAt));
    groups.set(label, [...(groups.get(label) || []), event]);
  }
  for (const [time, list] of groups) {
    const group = templates.group.cloneNode(true) as HTMLElement;
    group.dataset.dcDayGroup = "1";
    group.dataset.time = time;
    group.classList.remove("is-collapsed");
    const strong = group.querySelector(".att-time-head strong");
    if (strong) strong.textContent = time;
    group.querySelector(".att-collapse")?.setAttribute("aria-label", `Toggle ${time} events`);
    const host = group.querySelector(".att-event-list");
    if (!host) continue;
    host.innerHTML = "";
    list.forEach((event, index) => {
      const card = templates!.card.cloneNode(true) as HTMLAnchorElement;
      card.classList.toggle("alt", index % 2 === 1);
      card.href = `/admin/deets43?id=${encodeURIComponent(event.id)}&status=${encodeURIComponent(event.status)}`;
      const h3 = card.querySelector("h3");
      if (h3) h3.textContent = event.title;
      const pill = card.querySelector(".att-org-pill");
      if (pill) pill.textContent = orgOf(event) || event.department || event.organizerName || "Organization";
      const metas = card.querySelectorAll(".att-event-meta");
      const start = campusTime(event.startsAt);
      const end = campusTime(event.endsAt);
      if (metas[0]) metas[0].textContent = Number.isFinite(end) && end > start ? `${campusClock(start)} – ${campusClock(end)}` : campusClock(start);
      if (metas[1]) metas[1].textContent = event.reservationRoomName || event.location || "Venue TBA";
      const status = card.querySelector(".att-status");
      if (status) {
        const s = ATT_STATUS[event.status];
        status.className = `att-status ${s.cls}`;
        status.innerHTML = '<span class="dot" aria-hidden="true"></span>';
        status.append(s.label);
      }
      host.appendChild(card);
    });
    place(group);
  }
}

function wireAttendanceDay(root: Element) {
  // Collapse arrows on the groups drawn above (the page only wired its samples).
  if (root instanceof HTMLElement && root.dataset.dcAttCollapse !== "1") {
    root.dataset.dcAttCollapse = "1";
    root.addEventListener("click", (event) => {
      const btn = (event.target as Element | null)?.closest(".att-collapse");
      const group = btn?.closest<HTMLElement>(".att-time-group[data-dc-day-group]");
      if (!btn || !group) return;
      const collapsed = group.classList.toggle("is-collapsed");
      btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    });
  }
  if (attListenersAdded) return;
  attListenersAdded = true;
  const rerender = () => {
    if (attRoot?.isConnected) void renderAttendanceDay(attRoot);
  };
  window.addEventListener("dc-att-date-change", rerender);
  window.addEventListener("dc-att-filter-change", rerender);
}

function hydrateAttendance(root: Element, data: DashboardPayload) {
  type AttEvent = {
    id: string;
    title: string;
    status: string;
    dateLabel?: string;
    location?: string;
    organizerName?: string;
  };

  const liveEvents: AttEvent[] = [
    ...data.events.approved.filter((e) => e.status === "live" || e.status === "approved"),
    ...data.attention,
  ];
  const cards: AttEvent[] = liveEvents.length ? liveEvents : data.events.pending;
  root.querySelectorAll(".att-event-list").forEach((list) => {
    patchChildren(list, "a.att-event-card", cards.slice(0, 8), (el, event) => {
      const link = el as HTMLAnchorElement;
      link.href = `/admin/deets43?id=${encodeURIComponent(event.id)}&status=${encodeURIComponent(event.status)}`;
      const title = el.querySelector("h3");
      const pill = el.querySelector(".att-org-pill");
      const metas = el.querySelectorAll(".att-event-meta span");
      const status = el.querySelector(".att-status");
      if (title) title.textContent = event.title;
      if (pill) {
        pill.textContent =
          ("organizerName" in event && event.organizerName) || "Organization";
      }
      if (metas[0]) {
        metas[0].textContent =
          ("dateLabel" in event && event.dateLabel) || "Schedule TBA";
      }
      if (metas[1]) {
        metas[1].textContent =
          ("location" in event && event.location) || "Venue TBA";
      }
      if (status) status.textContent = event.status;
    });
  });
}

function renderStarRating(root: ParentNode, rating: number) {
  const filled = Math.max(0, Math.min(5, Math.round(rating)));
  root.querySelectorAll(".stars svg").forEach((svg, index) => {
    svg.setAttribute("fill", index < filled ? "#FFC107" : "none");
    svg.setAttribute("stroke", index < filled ? "#FFC107" : "currentColor");
  });
  const score = root.querySelector(".score");
  if (score) score.textContent = `${rating > 0 ? rating.toFixed(1) : "0"}/5`;
}

function renderFeedbackProgress(root: ParentNode, progress: number) {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  const pctEl = root.querySelector(".pct");
  if (pctEl) pctEl.textContent = `${pct}%`;
  const bars = root.querySelector(".fb-bars");
  if (!bars) return;
  const filled = Math.max(0, Math.min(10, Math.round((pct / 100) * 10)));
  bars.querySelectorAll("span").forEach((span, index) => {
    span.classList.toggle("dim", index >= filled);
  });
}

function feedbackEventCardHref(
  pageId: string,
  eventId: string,
  templateHref?: string | null,
) {
  const q = eventId ? `?eventId=${encodeURIComponent(eventId)}` : "";
  if (pageId === "fcollection48") return `/admin/feeddeets49${q}`;
  if (pageId === "feedback47") return `/admin/fcollection48${q}`;
  const base =
    templateHref && templateHref.startsWith("/admin/")
      ? templateHref.split("?")[0]
      : "/admin/fcollection48";
  return `${base}${q}`;
}

const FEEDBACK_CARD_NAV_PAGES = new Set(["feedback47", "fcollection48"]);
const feedbackEventsHydrationCache = new Map<string, string>();

function feedbackEventsFingerprint(
  pageId: string,
  events: Array<{ eventId: string; responses: number; progress: number; collectionStatus: string }>,
) {
  return `${pageId}:${events.map((e) => `${e.eventId}|${e.responses}|${e.progress}|${e.collectionStatus}`).join(";")}`;
}

function ensureFeedbackCardTemplate(grid: Element): HTMLAnchorElement | null {
  let template = grid.querySelector<HTMLAnchorElement>("a.fb-card[data-fb-card-template]");
  if (template) {
    // The page CSS sets `display: grid !important` on these cards, which beat the
    // template's plain inline `display: none`, so the sample card stayed visible.
    template.style.setProperty("display", "none", "important");
    return template;
  }

  const seed = grid.querySelector<HTMLAnchorElement>("a.fb-card");
  if (!seed) return null;

  template = seed.cloneNode(true) as HTMLAnchorElement;
  template.setAttribute("data-fb-card-template", "1");
  template.hidden = true;
  template.style.setProperty("display", "none", "important");
  template.setAttribute("aria-hidden", "true");
  template.tabIndex = -1;
  grid.appendChild(template);
  return template;
}

function wireFeedbackEventCardNavigation() {
  const key = "__dcFeedbackCardNav";
  if ((window as unknown as Record<string, boolean>)[key]) return;
  (window as unknown as Record<string, boolean>)[key] = true;

  document.addEventListener(
    "click",
    (event) => {
      const pageId = document
        .querySelector(".admin-legacy-root")
        ?.getAttribute("data-admin-page");
      if (!pageId || !FEEDBACK_CARD_NAV_PAGES.has(pageId)) return;

      const card = (event.target as Element | null)?.closest<HTMLAnchorElement>(
        ".fb-status-grid a.fb-card:not([data-fb-card-template])",
      );
      if (!card || card.hasAttribute("data-no-nav")) return;

      const href = card.getAttribute("href");
      if (!href || href === "#") return;
      if (!(event instanceof MouseEvent)) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (event.button !== 0) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      window.location.assign(href);
    },
    true,
  );
}

function applyFeedbackEventCard(
  card: Element,
  event: {
    eventId: string;
    title: string;
    responses: number;
    target: number;
    avgRating: number;
    progress: number;
    collectionStatus: "collecting" | "analysis_done" | "pending";
  },
  pageId: string,
  templateHref?: string | null,
) {
  const href = feedbackEventCardHref(pageId, event.eventId, templateHref);
  if (card instanceof HTMLAnchorElement) {
    card.setAttribute("href", href);
    if (event.eventId) card.dataset.eventId = event.eventId;
  } else {
    (card as HTMLElement).dataset.eventId = event.eventId;
    (card as HTMLElement).dataset.href = href;
    (card as HTMLElement).style.cursor = "pointer";
  }

  const badge = card.querySelector(".fb-badge");
  if (badge) {
    const isDone = event.collectionStatus === "analysis_done";
    badge.innerHTML = isDone
      ? '<span class="dot done"></span>Analysis Done'
      : event.collectionStatus === "collecting"
        ? '<span class="dot collecting"></span>Collecting Feedback'
        : '<span class="dot collecting"></span>Pending Feedback';
    card.classList.toggle("gold", isDone);
  }

  const title = card.querySelector("h3");
  if (title) title.textContent = event.title;

  const responses = card.querySelector(".v");
  if (responses) {
    responses.textContent =
      event.target > 0 ? `${event.responses}/${event.target}` : String(event.responses);
  }

  const starsWrap = card.querySelector(".fb-stars");
  if (starsWrap) renderStarRating(starsWrap, event.avgRating);
  renderFeedbackProgress(card, event.progress);
}

function hydrateFeedbackCategoryRatings(
  root: Element,
  categories: Array<{ label: string; subtitle: string; avgRating: number }>,
) {
  const rows = Array.from(root.querySelectorAll(".fb-rate-row"));
  rows.forEach((row, index) => {
    const category = categories[index];
    if (!category) {
      (row as HTMLElement).style.display = "none";
      return;
    }
    (row as HTMLElement).style.display = "";
    const label = row.querySelector("h4");
    const subtitle = row.querySelector("p");
    if (label) label.textContent = category.label;
    if (subtitle) subtitle.textContent = category.subtitle;
    const right = row.querySelector(".right");
    if (right) renderStarRating(right, category.avgRating);
  });
}

function hydrateFeedbackEventCards(
  root: Element,
  events: Array<{
    eventId: string;
    title: string;
    responses: number;
    target: number;
    avgRating: number;
    progress: number;
    collectionStatus: "collecting" | "analysis_done" | "pending";
  }>,
  pageId: string,
) {
  const pageKey = `${pageId}:${root.getAttribute("data-admin-page") || "root"}`;
  const fingerprint = feedbackEventsFingerprint(pageId, events);
  if (feedbackEventsHydrationCache.get(pageKey) === fingerprint) return;
  feedbackEventsHydrationCache.set(pageKey, fingerprint);

  root.querySelectorAll(".fb-status-grid").forEach((grid) => {
    const template = ensureFeedbackCardTemplate(grid);
    if (!template) return;

    const templateHref =
      template.getAttribute("href") ||
      (pageId === "fcollection48" ? "/admin/feeddeets49" : "/admin/fcollection48");

    if (!events.length) {
      // Only cards drawn from real events (the design's sample cards also have an href).
      const liveCards = grid.querySelectorAll<HTMLAnchorElement>(
        "a.fb-card[data-event-id]:not([data-fb-card-template])",
      );
      if (liveCards.length > 0) {
        liveCards.forEach((card) => {
          if (pageId === "fcollection48") {
            card.setAttribute("href", "/admin/feeddeets49");
          } else if (pageId === "feedback47") {
            card.setAttribute("href", "/admin/fcollection48");
          }
        });
        return;
      }

      grid
        .querySelectorAll("a.fb-card:not([data-fb-card-template])")
        .forEach((card) => card.remove());

      const empty = template.cloneNode(true) as HTMLElement;
      empty.removeAttribute("data-fb-card-template");
      empty.removeAttribute("hidden");
      empty.removeAttribute("aria-hidden");
      empty.style.display = "";
      empty.removeAttribute("href");
      empty.setAttribute("data-no-nav", "1");
      const title = empty.querySelector("h3");
      if (title) title.textContent = "No feedback collected yet";
      const responses = empty.querySelector(".v");
      if (responses) responses.textContent = "0";
      const badge = empty.querySelector(".fb-badge");
      if (badge) badge.innerHTML = '<span class="dot collecting"></span>Waiting for responses';
      renderStarRating(empty, 0);
      renderFeedbackProgress(empty, 0);
      grid.appendChild(empty);
      return;
    }

    grid
      .querySelectorAll("a.fb-card:not([data-fb-card-template])")
      .forEach((card) => card.remove());

    for (const event of events.slice(0, 6)) {
      const card = template.cloneNode(true) as HTMLElement;
      card.removeAttribute("data-fb-card-template");
      card.removeAttribute("hidden");
      card.removeAttribute("aria-hidden");
      (card as HTMLElement).style.display = "";
      applyFeedbackEventCard(card, event, pageId, templateHref);
      grid.appendChild(card);
    }
  });

  wireFeedbackEventCardNavigation();
}

type FeedbackAnalyticsPayload = {
  totalResponses: number;
  avgRating: number;
  responseRate: number;
  categories: Array<{ label: string; subtitle: string; avgRating: number; count: number }>;
  events: Array<{
    eventId: string;
    title: string;
    status: string;
    responses: number;
    target: number;
    avgRating: number;
    progress: number;
    collectionStatus: "collecting" | "analysis_done" | "pending";
  }>;
  recent: Array<{
    id: string;
    type: string;
    eventId: string;
    eventName: string;
    submittedBy: string;
    dateLabel: string;
    rating: number;
    comment: string;
    phase?: string;
  }>;
  systemFeedback?: Array<{
    id: string;
    title: string;
    submittedBy: string;
    dateLabel: string;
    rating: number;
    comment: string;
    status: string;
  }>;
};

const SYSTEM_FEEDBACK_STATUSES = ["new", "reviewing", "resolved", "archived"] as const;

/**
 * Super Admin "System Feedback": render every system report (not just the
 * 3 placeholder cards) with a status control (Reviewing / Resolved / Archived).
 */
function hydrateSystemFeedback(
  root: Element,
  rows: NonNullable<FeedbackAnalyticsPayload["systemFeedback"]>,
) {
  const grid = root.querySelector<HTMLElement>(".fb-system-grid");
  if (!grid) return;
  if (!rows.length) {
    grid.innerHTML = buildEmptyStateMarkup(
      {
        title: "No system feedback yet",
        description: "Reports users submit about DC Space itself will appear here.",
      },
      { compact: true, extraClass: "dc-empty-state--inline" },
    );
    return;
  }
  const stars = (rating: number) =>
    Array.from({ length: 5 }, (_, i) => (i < Math.round(rating) ? "★" : "☆")).join("");
  grid.innerHTML = rows
    .map(
      (row) => `<article class="fb-sys-card" data-system-feedback-id="${escapeHtml(row.id)}">
  <div class="k">${escapeHtml(row.dateLabel)}</div>
  <h3>${escapeHtml(row.title)}</h3>
  <div class="meta"><span class="k">SUBMITTED BY</span><span class="v">${escapeHtml(row.submittedBy)}</span></div>
  <div class="fb-stars"><span class="stars" aria-label="${row.rating} out of 5">${stars(row.rating)}</span><span class="score">${row.rating}/5</span></div>
  ${row.comment ? `<p class="fb-sys-comment">${escapeHtml(row.comment)}</p>` : ""}
  <label class="fb-sys-status"><span class="k">STATUS</span>
    <select data-system-feedback-status aria-label="Status for ${escapeHtml(row.title)}">
      ${SYSTEM_FEEDBACK_STATUSES.map(
        (status) =>
          `<option value="${status}"${status === row.status ? " selected" : ""}>${status.charAt(0).toUpperCase() + status.slice(1)}</option>`,
      ).join("")}
    </select>
  </label>
</article>`,
    )
    .join("");

  grid.querySelectorAll<HTMLSelectElement>("select[data-system-feedback-status]").forEach((select) => {
    select.dataset.previous = select.value;
  });

  if (grid.dataset.dcStatusWired === "1") return;
  grid.dataset.dcStatusWired = "1";
  grid.addEventListener("change", async (event) => {
    const select = (event.target as Element | null)?.closest<HTMLSelectElement>(
      "select[data-system-feedback-status]",
    );
    const card = select?.closest<HTMLElement>("[data-system-feedback-id]");
    if (!select || !card) return;
    const previous = select.dataset.previous || "";
    select.disabled = true;
    try {
      const res = await fetch(
        `/api/admin/feedback/${encodeURIComponent(card.dataset.systemFeedbackId || "")}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ status: select.value }),
        },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || "Unable to update status.");
      select.dataset.previous = select.value;
    } catch (error) {
      if (previous) select.value = previous;
      window.alert(error instanceof Error ? error.message : "Unable to update status.");
    } finally {
      select.disabled = false;
    }
  });
}

function hydrateFeedbackAdmin(
  root: Element,
  analytics: FeedbackAnalyticsPayload,
  pageId: string,
) {
  setFbStat(root, "Total Feedback", analytics.totalResponses);
  setFbStat(root, "Feedback Responses", analytics.totalResponses);
  setFbStat(
    root,
    "Satisfaction",
    analytics.avgRating > 0 ? `${analytics.avgRating.toFixed(1)}/5` : "—",
  );
  setFbStat(root, "Response Rate", `${analytics.responseRate}%`);

  hydrateFeedbackCategoryRatings(root, analytics.categories);
  hydrateFeedbackEventCards(root, analytics.events, pageId);
  if (analytics.systemFeedback) hydrateSystemFeedback(root, analytics.systemFeedback);

  // Feedback Details has its own participant table (filled per participant by
  // AdminOpsBridge); the generic recent-feedback columns don't match it.
  const table =
    pageId === "feeddeets49" ? null : root.querySelector(".fd-table, .fb-table, #feedback-table");
  patchTableRows(table, analytics.recent, (tr, row) => {
    const cells = tr.querySelectorAll("td");
    if (cells[0]) cells[0].textContent = row.submittedBy;
    if (cells[1]) cells[1].textContent = row.type;
    if (cells[2]) cells[2].textContent = row.dateLabel;
    if (cells[3]) cells[3].textContent = row.eventName || "—";
    if (cells[4]) cells[4].textContent = row.comment || "—";
    tr.setAttribute("data-feedback-id", row.id);
  });
}

async function fetchFeedbackAnalytics(filters?: {
  period?: string;
  date?: string;
  organization?: string;
  course?: string;
}) {
  const params = new URLSearchParams(window.location.search);
  const eventId = params.get("eventId");
  const query = new URLSearchParams();
  if (eventId) query.set("eventId", eventId);
  if (filters?.period) query.set("period", filters.period);
  if (filters?.date) query.set("date", filters.date);
  if (filters?.organization) query.set("organization", filters.organization);
  if (filters?.course) query.set("course", filters.course);
  const qs = query.toString();
  const url = qs ? `/api/admin/feedback?${qs}` : "/api/admin/feedback";
  const res = await fetch(url, {
    cache: "no-store",
    credentials: "include",
  });
  if (!res.ok) return null;
  return (await res.json()) as FeedbackAnalyticsPayload;
}

/**
 * Filter bars (Users "u27", Certificates "cert", Feedback "fb47"): one window
 * listener for the whole session, calling the latest reload for that page so
 * revisiting a page never stacks listeners on old, detached page copies.
 */
const filterReloads: Record<string, () => void> = {};
let filterListenerAdded = false;

function onAdminFilterChange(prefix: string, reload: () => void) {
  filterReloads[prefix] = reload;
  if (filterListenerAdded) return;
  filterListenerAdded = true;
  window.addEventListener("dc-admin-filter-change", (event) => {
    const prefix = (event as CustomEvent<{ prefix?: string }>).detail?.prefix || "";
    filterReloads[prefix]?.();
  });
}

type CertBoardEvent = {
  id: string;
  title: string;
  status: string;
  tapIn: number;
  tapOut: number;
  uniqueIn: number;
  qualified: number;
  registrations: number;
  certCount: number;
};

function certWorkflow(event: CertBoardEvent) {
  const target = Math.max(event.qualified, event.uniqueIn, event.registrations, 1);
  const completion = Math.min(100, Math.round((event.certCount / target) * 100));
  const remaining = Math.max(0, target - event.certCount);
  const validated = event.tapOut > 0 || event.qualified > 0;
  const attendanceLabel = validated ? "VALIDATED" : event.tapIn > 0 ? "IN PROGRESS" : "PENDING";
  const generationLabel = event.certCount > 0 ? "GENERATED" : event.tapIn > 0 ? "QUEUED" : "PENDING";
  const distributionLabel = event.certCount > 0 ? "ISSUED" : "PENDING";
  return {
    completion,
    remaining,
    attendanceLabel,
    generationLabel,
    distributionLabel,
    progress: Math.min(100, Math.round(((event.tapIn > 0 ? 35 : 0) + (validated ? 30 : 0) + completion * 0.35))),
  };
}

let certHydrateRequest = 0;

async function hydrateCertificatesAdmin(root: Element, data: DashboardPayload) {
  const request = ++certHydrateRequest;
  let events: Array<{
    id: string;
    title: string;
    status: string;
    hasCertificateTemplate?: boolean;
    location?: string;
    dateLabel?: string;
    startsAt?: string;
    endsAt?: string;
    attendanceRequiredMinutes?: number;
    attachments?: { certificateTemplate?: string };
    allowedCourses?: string[];
    organizerEmail?: string;
  }> = [];
  let certificates: Array<{ eventId?: string; eventName?: string; status?: string }> = [];
  let attendance: Array<{
    eventId?: string;
    eventTitle?: string;
    action?: string;
    email?: string;
    qualifiedForCertificate?: boolean;
  }> = [];

  try {
    // Templated events only + lean cert metadata (no PDF blobs).
    const [eventsRes, certsRes, attendRes] = await Promise.all([
      fetch("/api/events?hasCertificateTemplate=1&limit=150", {
        cache: "no-store",
        credentials: "include",
      }),
      fetch("/api/user/certificates", { cache: "no-store", credentials: "include" }),
      fetch("/api/user/attendance", { cache: "no-store", credentials: "include" }),
    ]);
    if (eventsRes.ok) {
      events = ((await eventsRes.json()) as { events?: typeof events }).events || [];
    }
    if (certsRes.ok) {
      certificates =
        ((await certsRes.json()) as { certificates?: typeof certificates }).certificates || [];
    }
    if (attendRes.ok) {
      attendance =
        ((await attendRes.json()) as { attendance?: typeof attendance }).attendance || [];
    }
  } catch {
    /* dashboard stats still apply */
  }

  const pipelineEvents = events.filter(
    (event) =>
      Boolean(event.hasCertificateTemplate || event.attachments?.certificateTemplate) &&
      ["live", "completed", "approved"].includes(event.status),
  );

  const byEvent = new Map<string, CertBoardEvent>();
  const ensure = (id: string, title: string, status = "") => {
    const existing = byEvent.get(id);
    if (existing) return existing;
    const row: CertBoardEvent = {
      id,
      title: title || "Event",
      status,
      tapIn: 0,
      tapOut: 0,
      uniqueIn: 0,
      qualified: 0,
      registrations: 0,
      certCount: 0,
    };
    byEvent.set(id, row);
    return row;
  };

  pipelineEvents.forEach((event) => ensure(event.id, event.title, event.status));

  const uniqueIn = new Map<string, Set<string>>();
  for (const row of attendance) {
    const eventId = String(row.eventId || "");
    if (!eventId) continue;
    const bucket = ensure(eventId, String(row.eventTitle || ""), "");
    if (String(row.action || "in") === "in") {
      bucket.tapIn += 1;
      const emails = uniqueIn.get(eventId) || new Set<string>();
      const email = String(row.email || "").toLowerCase();
      if (email) emails.add(email);
      uniqueIn.set(eventId, emails);
    }
    if (String(row.action) === "out") bucket.tapOut += 1;
    if (row.qualifiedForCertificate) bucket.qualified += 1;
  }
  uniqueIn.forEach((emails, eventId) => {
    const bucket = byEvent.get(eventId);
    if (bucket) bucket.uniqueIn = emails.size;
  });

  for (const cert of certificates) {
    const eventId = String(cert.eventId || "");
    if (!eventId) continue;
    ensure(eventId, String(cert.eventName || "")).certCount += 1;
  }

  const unfiltered = [...byEvent.values()].filter((event) =>
    pipelineEvents.some((row) => row.id === event.id) || event.certCount > 0 || event.tapIn > 0,
  );

  // Filter bar (Certificates page only): event date, organizer's organization, courses.
  const filters = root.querySelector("#cert-date-btn") ? getAdminFilters("cert") : null;
  let keep: Set<string> | null = null;
  if (filters && (filters.period !== "all" || filters.date || filters.organization || filters.course)) {
    const range = filterRange(filters);
    const orgByEmail = new Map<string, string>();
    if (filters.organization) {
      const emails = [
        ...new Set(events.map((event) => String(event.organizerEmail || "").trim().toLowerCase()).filter(Boolean)),
      ];
      if (emails.length) {
        try {
          const res = await fetch(`/api/admin/users?limit=200&emails=${encodeURIComponent(emails.join(","))}`, {
            cache: "no-store",
            credentials: "include",
          });
          const payload = res.ok
            ? ((await res.json()) as { users?: Array<{ email?: string; organizationPart?: string }> })
            : null;
          for (const user of payload?.users || []) {
            orgByEmail.set(String(user.email || "").toLowerCase(), String(user.organizationPart || ""));
          }
        } catch {
          /* no organizer details: nothing matches the organization */
        }
      }
    }
    keep = new Set(
      events
        .filter(
          (event) =>
            (!range || inRange(new Date(campusTime(event.startsAt)), range)) &&
            matchesOrganization(orgByEmail.get(String(event.organizerEmail || "").toLowerCase()), filters.organization) &&
            matchesAnyCourse(event.allowedCourses, filters.course),
        )
        .map((event) => event.id),
    );
  }
  // A newer filter choice already started another refresh.
  if (request !== certHydrateRequest) return;
  const all = keep ? unfiltered.filter((event) => keep.has(event.id)) : unfiltered;
  if (keep) certificates = certificates.filter((cert) => keep.has(String(cert.eventId || "")));

  const needingAttention = all.filter((event) => {
    const workflow = certWorkflow(event);
    return (
      (event.status === "live" || event.status === "completed" || event.tapIn > 0) &&
      (workflow.attendanceLabel !== "VALIDATED" || event.certCount === 0)
    );
  });
  const processing = all.filter((event) => event.tapIn > 0 && event.certCount === 0);
  const workflowRows = all.filter((event) => event.certCount > 0 || event.status === "completed" || event.tapIn > 0);

  const boards = Array.from(root.querySelectorAll(".cert-board"));
  const fillBoard = (
    board: Element | undefined,
    rows: CertBoardEvent[],
    kind: "attention" | "timeline" | "workflow",
    empty: { title: string; text: string },
  ) => {
    if (!board) return;
    const body = board.querySelector(".cert-board-body") || board;
    patchChildren(body, "a.cert-card", rows.slice(0, 8), (el, event) => {
      const link = el as HTMLAnchorElement;
      link.href = `/admin/certdeets46?id=${encodeURIComponent(event.id)}`;
      const title = el.querySelector("h3");
      if (title) title.textContent = event.title;
      const workflow = certWorkflow(event);

      if (kind === "attention") {
        const values = el.querySelectorAll(".v");
        if (values[0]) {
          values[0].textContent =
            workflow.attendanceLabel !== "VALIDATED"
              ? "Attendance validation incomplete"
              : event.certCount === 0
                ? "Certificates not generated yet"
                : "Needs review";
          values[0].classList.add("danger");
        }
        if (values[1]) {
          values[1].textContent =
            workflow.attendanceLabel !== "VALIDATED"
              ? "Review attendance records"
              : "Generate certificates";
        }
      }

      if (kind === "timeline") {
        const num = el.querySelector(".timeline-num");
        const top = el.querySelector(".tl-top");
        const bot = el.querySelector(".tl-bot");
        const pct = el.querySelector(".pct");
        if (num) num.textContent = event.certCount > 0 ? "3" : workflow.attendanceLabel === "VALIDATED" ? "2" : "1";
        if (top) {
          top.textContent =
            event.certCount > 0
              ? "Certificates"
              : workflow.attendanceLabel === "VALIDATED"
                ? "Certificate Generation"
                : "Attendance Records";
        }
        if (bot) {
          bot.textContent =
            event.certCount > 0
              ? "Issued"
              : workflow.attendanceLabel === "VALIDATED"
                ? "Ready to generate"
                : "Finalizing";
        }
        if (pct) pct.textContent = `${workflow.progress}%`;
        const bars = el.querySelectorAll(".bar-row span");
        const filled = Math.round((workflow.progress / 100) * bars.length);
        bars.forEach((bar, index) => {
          bar.classList.toggle("dim", index >= filled);
        });
      }

      if (kind === "workflow") {
        const values = el.querySelectorAll(".v");
        if (values[0]) values[0].textContent = `${workflow.completion}%`;
        if (values[1]) {
          values[1].textContent =
            workflow.remaining > 0
              ? `Issue ${workflow.remaining} remaining certificate${workflow.remaining === 1 ? "" : "s"}`
              : "All issued certificates are up to date";
          values[1].classList.toggle("warn", workflow.remaining > 0);
        }
      }
    });
    setEventsEmptyState(body, rows.length === 0, empty);
  };

  fillBoard(boards[0], needingAttention, "attention", {
    title: "No events needing certificate attention.",
    text: "Live and completed events with incomplete attendance or missing certificates will appear here.",
  });
  fillBoard(boards[1], processing.length ? processing : all.filter((event) => event.tapIn > 0), "timeline", {
    title: "No certificate processing in progress.",
    text: "Events with recorded taps will show generation progress here in real time.",
  });
  fillBoard(boards[2], workflowRows, "workflow", {
    title: "No certificate workflow yet.",
    text: "When attendance qualifies, completion progress will appear here from the database.",
  });

  const generated = certificates.length;
  const eventsWithCerts = new Set(certificates.map((row) => String(row.eventId || "")).filter(Boolean)).size;
  const queued = processing.length;
  const reviews = needingAttention.length;

  setStatByLabel(root, "Generated Certificates", generated || data.stats.certificatesGenerated);
  // Nothing generates in the background; these events are waiting for an admin to issue them.
  root.querySelectorAll(".cert-stat.generating .label").forEach((label) => {
    label.textContent = "Events Awaiting Certificates";
  });
  setStatByLabel(root, "Events Awaiting Certificates", queued);
  setStatByLabel(root, "Events with Certificates", eventsWithCerts);
  setStatByLabel(root, "Manual Eligibility Reviews", reviews);

  const tableRows = (
    all.length || keep ? all : pipelineEvents.map((event) => ensure(event.id, event.title, event.status))
  ).slice(0, 200);
  patchTableRows(root.querySelector(".cert-table"), tableRows, (tr, event) => {
    const workflow = certWorkflow(event);
    const cells = tr.querySelectorAll("td");
    if (cells[0]) cells[0].textContent = event.title;
    if (cells[1]) cells[1].textContent = workflow.attendanceLabel;
    if (cells[2]) cells[2].textContent = workflow.generationLabel;
    if (cells[3]) cells[3].textContent = workflow.distributionLabel;
    const actionCell = cells[4] || tr.querySelector("td:last-child");
    if (actionCell) {
      actionCell.querySelectorAll("a.cert-view").forEach((el) => el.remove());
      actionCell.innerHTML = "";
      const gen = document.createElement("button");
      gen.type = "button";
      gen.className = "cert-generate-btn";
      gen.setAttribute("data-event-id", event.id);
      gen.textContent = "Generate";
      actionCell.appendChild(gen);
    }
  });

  // 5 events per page with working ‹ › and Ascending / Descending.
  attachTablePager({
    table: root.querySelector(".cert-table"),
    pageLabel: root.querySelector(".cert-page span"),
    prevButton: root.querySelector<HTMLElement>('.cert-page .nav-btn[aria-label="Previous"]'),
    nextButton: root.querySelector<HTMLElement>('.cert-page .nav-btn[aria-label="Next"]'),
    entriesLabel: root.querySelector(".cert-entries"),
    sortButtons: root.querySelectorAll<HTMLElement>(".cert-sort [data-sort]"),
    sortCellIndex: 0,
    pageSize: 5,
  });
}

function initialsFromName(name: string) {
  const parts = String(name || "Admin")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "AD";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

function formatReportDateTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function groupReportsByTime<T extends { generatedAt: string }>(reports: T[]) {
  const groups = new Map<string, T[]>();
  for (const report of reports) {
    const date = new Date(report.generatedAt);
    const label = Number.isNaN(date.getTime())
      ? "Recent"
      : date.toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        });
    const bucket = groups.get(label) || [];
    bucket.push(report);
    groups.set(label, bucket);
  }
  return [...groups.entries()];
}

function ensureUsersReportCategory(root: Element) {
  const cats = root.querySelector(".rp-cats");
  if (!cats || cats.querySelector('[href*="type=users"]')) return;

  const template = cats.querySelector(".rp-cat");
  if (!template) return;

  const card = template.cloneNode(true) as HTMLAnchorElement;
  card.href = "/admin/reportlist52?type=users";
  const label = card.querySelector("span");
  if (label) label.textContent = "User Directory";
  cats.appendChild(card);
}

function hydrateReportsAdmin(
  root: Element,
  reportsPayload: {
    stats: {
      totalReportsGenerated: number;
      thisMonth: number;
      lastGenerated: string;
      lastGeneratedId?: string;
      mostDownloaded: string;
      mostDownloadedId?: string;
    };
    reports: Array<{
      id?: string;
      name: string;
      type: string;
      generatedBy: string;
      date: string;
      format: string;
      value?: number;
      downloadPath?: string;
    }>;
  },
) {
  const stats = reportsPayload.stats;
  setStatByLabel(root, "Total Reports Generated", stats?.totalReportsGenerated ?? 0);
  setStatByLabel(root, "Reports Generated This Month", stats?.thisMonth ?? 0);
  setStatByLabel(root, "Last Generated Report", stats?.lastGenerated || "—");
  setStatByLabel(root, "Most Downloaded Report", stats?.mostDownloaded || "—");

  // Direct patch for rp-stat cards (name/value variants in legacy markup)
  root.querySelectorAll(".rp-stat").forEach((card) => {
    const label = (card.querySelector(".label")?.textContent || "").trim().toLowerCase();
    const valueEl = card.querySelector<HTMLElement>(".value, .name");
    if (!valueEl) return;
    if (label.includes("total reports")) {
      valueEl.textContent = String(stats?.totalReportsGenerated ?? 0);
    } else if (label.includes("this month")) {
      valueEl.textContent = String(stats?.thisMonth ?? 0);
    } else if (label.includes("last generated")) {
      valueEl.textContent = stats?.lastGenerated || "—";
    } else if (label.includes("most downloaded")) {
      valueEl.textContent = stats?.mostDownloaded || "—";
    }
    clearStatCardLoading(card);

    const open = card.querySelector<HTMLButtonElement>(".rp-open");
    if (!open) return;
    const reportDownload = (id?: string) => (id ? `/api/admin/reports/${encodeURIComponent(id)}/download` : "");
    const target = label.includes("total reports")
      ? "/admin/reportlist52?type=all"
      : label.includes("this month")
        ? "/admin/reportlist52?type=all&range=month"
        : label.includes("last generated")
          ? reportDownload(stats?.lastGeneratedId)
          : label.includes("most downloaded")
            ? reportDownload(stats?.mostDownloadedId)
            : "";
    open.disabled = !target;
    open.style.opacity = target ? "" : "0.4";
    open.style.cursor = target ? "pointer" : "default";
    open.title = target ? "" : "Nothing to open yet";
    open.onclick = target ? () => window.location.assign(target) : null;
  });

  ensureUsersReportCategory(root);

  patchTableRows(root.querySelector(".rp-table"), reportsPayload.reports, (tr, row) => {
    const cells = tr.querySelectorAll("td");
    if (cells[0]) {
      cells[0].textContent = `${row.name}${row.value != null ? ` (${row.value})` : ""}`;
    }
    if (cells[1]) cells[1].textContent = row.type;
    if (cells[2]) cells[2].textContent = row.generatedBy;
    if (cells[3]) cells[3].textContent = row.date;
    if (cells[4]) cells[4].textContent = row.format;
    if (row.downloadPath) {
      tr.classList.add("is-clickable");
      tr.style.cursor = "pointer";
      tr.onclick = () => {
        if (row.type === "Users" || row.name === "User Directory") {
          window.location.assign("/admin/reportlist52?type=users");
          return;
        }
        window.location.assign(row.downloadPath!);
      };
    }
  });
}

/** What a stored report downloads as, from its file extension (format label as fallback). */
function reportFileType(fileName: string, format: string) {
  const ext = (String(fileName || "").split(".").pop() || "").toLowerCase();
  const fmt = String(format || "").toLowerCase();
  if (ext === "pdf" || fmt === "pdf") return { kind: "pdf", label: "PDF", badge: "PDF" };
  if (ext === "doc" || ext === "docx" || ext === "rtf" || fmt === "word") {
    return { kind: "word", label: "Word", badge: "DOC" };
  }
  if (ext === "csv" || ext === "xlsx" || fmt === "csv" || fmt === "excel") {
    return { kind: "csv", label: "CSV / Excel", badge: "CSV" };
  }
  if (ext === "txt" || fmt.includes("smart report") || fmt.includes("google docs")) {
    return { kind: "txt", label: "Text", badge: "TXT" };
  }
  return { kind: "other", label: (ext || fmt || "File").toUpperCase(), badge: (ext || "FILE").toUpperCase().slice(0, 4) };
}

function hydrateReportCategoryList(
  root: Element,
  payload: {
    categoryLabel?: string;
    reports: Array<{
      id: string;
      name: string;
      fileName: string;
      format: string;
      generatedAt: string;
      generatedBy: string;
      downloadPath?: string;
      hasDownload?: boolean;
    }>;
  },
) {
  const params = new URLSearchParams(window.location.search);
  const type = (params.get("type") || "event").toLowerCase();
  const labels: Record<string, string> = {
    all: "All Reports",
    event: "Event Reports",
    attendance: "Attendance Reports",
    certificate: "Certificate Reports",
    feedback: "Feedback Reports",
    users: "User Directory Reports",
  };
  const title = root.querySelector("#rl-title");
  if (title) title.textContent = payload.categoryLabel || labels[type] || labels.event;

  const groups = groupReportsByTime(payload.reports);
  const templateGroup = root.querySelector(".rl-group");
  const host = templateGroup?.parentElement;
  if (!host || !templateGroup) return;

  host.querySelectorAll(".rl-group").forEach((node) => node.remove());

  if (!groups.length) {
    const empty = templateGroup.cloneNode(true) as HTMLElement;
    empty.querySelector(".rl-group-head h3")!.textContent = "No reports yet";
    const cards = empty.querySelector(".rl-cards");
    if (cards) {
      cards.innerHTML = buildEmptyStateMarkup(
        {
          title: "No reports yet",
          description:
            "Generate a report from the Reports page or Smart Report Assistant to see it here.",
        },
        { compact: true, extraClass: "dc-empty-state--inline" },
      );
    }
    const rows = empty.querySelector(".rl-list-rows");
    if (rows) rows.innerHTML = "";
    host.appendChild(empty);
    return;
  }

  for (const [timeLabel, reports] of groups) {
    const group = templateGroup.cloneNode(true) as HTMLElement;
    const heading = group.querySelector(".rl-group-head h3");
    if (heading) heading.textContent = timeLabel;

    const cards = group.querySelector(".rl-cards");
    const cardTemplate = cards?.querySelector(".rl-card");
    if (cards && cardTemplate) {
      cards.innerHTML = "";
      for (const report of reports) {
        const card = cardTemplate.cloneNode(true) as HTMLElement;
        card.dataset.reportId = report.id;
        const fileType = reportFileType(report.fileName, report.format);
        card.dataset.fileType = fileType.kind;
        const titleEl = card.querySelector("h4");
        if (titleEl) titleEl.textContent = report.name;
        const top = card.querySelector(".rl-card-top");
        if (top) {
          // The title row is a flex row with the ⋮ button, so the subtitle goes below it.
          let sub = card.querySelector<HTMLElement>(".dc-file-sub");
          if (!sub) {
            sub = document.createElement("p");
            sub.className = "dc-file-sub";
            top.insertAdjacentElement("afterend", sub);
          }
          sub.textContent = `${fileType.label} file · ${formatReportDateTime(report.generatedAt)}`;
        }
        const thumb = card.querySelector(".rl-thumb");
        if (thumb) {
          thumb.querySelector(".dc-file-badge")?.remove();
          const badge = document.createElement("span");
          badge.className = "dc-file-badge";
          badge.textContent = fileType.badge;
          thumb.appendChild(badge);
        }
        card.title = `Download ${report.fileName || report.name}`;
        const avatar = card.querySelector(".avatar");
        if (avatar) avatar.textContent = initialsFromName(report.generatedBy);
        const meta = card.querySelector(".rl-meta p");
        if (meta) meta.textContent = `${report.generatedBy} generated this report`;
        const downloadPath = report.downloadPath || `/api/admin/reports/${report.id}/download`;
        card.style.cursor = "pointer";
        card.addEventListener("click", () => {
          window.location.assign(downloadPath);
        });
        cards.appendChild(card);
      }
    }

    const listRows = group.querySelector(".rl-list-rows");
    const rowTemplate = listRows?.querySelector(".rl-list-row");
    if (listRows && rowTemplate) {
      listRows.innerHTML = "";
      for (const report of reports) {
        const row = rowTemplate.cloneNode(true) as HTMLElement;
        const cells = row.querySelectorAll("span");
        const ext = report.fileName.includes(".")
          ? `.${report.fileName.split(".").pop()}`
          : report.format.toLowerCase();
        if (cells[0]) cells[0].textContent = report.name;
        if (cells[1]) cells[1].textContent = formatReportDateTime(report.generatedAt);
        if (cells[2]) cells[2].textContent = report.generatedBy;
        if (cells[3]) cells[3].textContent = ext;
        const downloadPath = report.downloadPath || `/api/admin/reports/${report.id}/download`;
        row.style.cursor = "pointer";
        row.addEventListener("click", () => {
          window.location.assign(downloadPath);
        });
        listRows.appendChild(row);
      }
    }

    host.appendChild(group);
  }
}

/**
 * Updates existing admin markup in place with live Mongo data.
 * Preserves original layout, classes, and structure from frontend-admin.
 */
export function AdminDataBridge() {
  const pathname = usePathname();

  useEffect(() => {
    const pageId = pageIdFromPath(pathname);
    const watch = new Set([
      "home12",
      "user27",
      "event13",
      "aed15",
      "live16",
      "edetails14",
      "rr24",
      "rejected21",
      "postponed22",
      "complete18",
      "ongoing16",
      "inactive20",
      "attendance42",
      "deets43",
      "feedback47",
      "feeddeets49",
      "cert45",
      "certdeets46",
      "fulld46",
      "report51",
      "reportlist52",
      "reportgen53",
      "listp44",
      "ereg32",
      "eorga35",
      "eattend33",
      "vattend34",
      "regview33",
      "cert38",
      "fb39",
      "esaved37",
      "responses50",
      "scollection48",
      "fcollection48",
    ]);
    if (!watch.has(pageId)) return;

    wireFeedbackEventCardNavigation();

    let cancelled = false;
    let initialStatsLoadDone = false;
    let runInFlight = false;

    const onCertAction = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const btn = target?.closest<HTMLElement>(".cert-generate-btn");
      if (!btn) return;
      const eventId = btn.getAttribute("data-event-id");
      if (!eventId) return;
      event.preventDefault();
      event.stopPropagation();
      btn.setAttribute("aria-busy", "true");
      void fetch("/api/user/certificates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId }),
      })
        .then(async (res) => {
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed");
          window.alert(
            data.message ||
              `Generated ${data.certificates?.length || 0} certificate(s).`,
          );
          window.location.reload();
        })
        .catch((err) => {
          window.alert(err instanceof Error ? err.message : "Failed to generate.");
        })
        .finally(() => {
          btn.removeAttribute("aria-busy");
        });
    };

    document.addEventListener("click", onCertAction, true);

    const run = async () => {
      if (runInFlight || cancelled) return;
      runInFlight = true;
      try {
        const root =
          document.querySelector(".admin-legacy-root") ||
          document.querySelector("[data-admin-page]") ||
          document.body;
        if (!(root instanceof Element)) return;

        if (!initialStatsLoadDone && STAT_LOADING_PAGES.has(pageId)) {
          setStatCardsLoading(root, true);
        }

        if (root.getAttribute("data-dc-blanked") !== pageId) {
          hideLegacyDemoContent(root);
          root.setAttribute("data-dc-blanked", pageId);
        }

        const EVENT_LIST_PAGES = new Set([
      "event13",
      "aed15",
      "live16",
      "edetails14",
      "rr24",
      "rejected21",
      "postponed22",
      "complete18",
      "ongoing16",
      "inactive20",
    ]);

    type LiveEventRow = {
      id: string;
      title: string;
      status: string;
      location?: string;
      startsAt?: string;
      endsAt?: string;
      reservationStatus?: string;
      dateLabel?: string;
      hasPoster?: boolean;
      attachments?: { poster?: string };
    };

    const emptyDashboardShell = (liveEvents: LiveEventRow[]): DashboardPayload =>
      ({
        generatedAt: new Date().toISOString(),
        stats: {
          totalEvents: liveEvents.length,
          ongoingEvents: 0,
          totalUsers: 0,
          certificatesGenerated: 0,
          attendanceRate: 0,
          feedbackReceived: 0,
          pendingEvents: liveEvents.filter((e) => e.status === "pending").length,
          approvedEvents: liveEvents.filter((e) =>
            ["approved", "live", "completed"].includes(e.status),
          ).length,
          completedEvents: 0,
          facultyUsers: 0,
          newUsers: 0,
          activeUsers: 0,
        },
        attention: [],
        todayEvents: [],
        events: { pending: [], approved: [] },
        users: [],
        activities: [],
        attendance: [],
        feedback: [],
      }) as unknown as DashboardPayload;

    const paintLiveEvents = (
      liveEvents: LiveEventRow[] | null,
      data: DashboardPayload | null,
    ) => {
      if (cancelled || liveEvents === null) return;
      hydrateEvents(root, data || emptyDashboardShell(liveEvents), pageId, liveEvents);
    };

    // Event list pages: fetch Mongo events FIRST and paint immediately.
    // Do not wait on the heavy /api/admin/dashboard (often 10–60s).
    let liveEventsPainted = false;
    if (EVENT_LIST_PAGES.has(pageId)) {
      try {
        // Server maximum: with more events than this, older ones would drop off the lists.
        const eventsRes = await fetch("/api/events?limit=500", {
          cache: "no-store",
          credentials: "include",
        });
        if (cancelled) return;
        if (eventsRes.ok) {
          const payload = (await eventsRes.json()) as { events?: LiveEventRow[] };
          const liveEvents = Array.isArray(payload.events) ? payload.events : [];
          paintLiveEvents(liveEvents, null);
          liveEventsPainted = true;
        } else {
          console.warn(
            "[DC Space] /api/events failed for admin list:",
            eventsRes.status,
          );
        }
      } catch (error) {
        console.warn("[DC Space] /api/events unavailable for admin list:", error);
      }
    }

    const CERT_PAGES = new Set(["cert45", "certdeets46", "fulld46", "cert38"]);
    // Certificates board: lean APIs only — paint before heavy dashboard.
    let certsHydrated = false;
    if (CERT_PAGES.has(pageId)) {
      if (pageId === "cert45") {
        // Filter bar: rebuild the board for the new choice, from page 1 of the table.
        onAdminFilterChange("cert", () => {
          const table = root.querySelector(".cert-table") as (Element & { __dcPager?: { page: number } }) | null;
          if (table?.__dcPager) table.__dcPager.page = 1;
          void hydrateCertificatesAdmin(root, emptyDashboardShell([]));
        });
      }
      await hydrateCertificatesAdmin(root, emptyDashboardShell([]));
      certsHydrated = true;
      if (cancelled) return;
      if (STAT_LOADING_PAGES.has(pageId)) {
        initialStatsLoadDone = true;
        clearRemainingStatCardLoading(root);
      }
    }

    // Reports, Feedback and Attendance pages load their own data and use nothing
    // from /api/admin/dashboard (often the slowest request in the app). They used to
    // wait for it first, so the design's sample report/stats stayed on screen for
    // seconds, and a failed dashboard request meant the real data never loaded.
    const finishStats = () => {
      if (STAT_LOADING_PAGES.has(pageId)) {
        initialStatsLoadDone = true;
        clearRemainingStatCardLoading(root);
      }
    };
    if (pageId === "report51" || pageId === "reportgen53") {
      try {
        const reportsRes = await fetch("/api/admin/reports", {
          cache: "no-store",
          credentials: "include",
        });
        if (!cancelled && reportsRes.ok) hydrateReportsAdmin(root, await reportsRes.json());
      } finally {
        finishStats();
      }
      return;
    }
    if (pageId === "reportlist52") {
      const params = new URLSearchParams(window.location.search);
      const category = params.get("type") || "event";
      const range = params.get("range") === "month" ? "&range=month" : "";
      let loaded = false;
      try {
        const reportsRes = await fetch(
          `/api/admin/reports?category=${encodeURIComponent(category)}${range}`,
          {
            cache: "no-store",
            credentials: "include",
          },
        );
        if (!cancelled && reportsRes.ok) {
          hydrateReportCategoryList(root, await reportsRes.json());
          loaded = true;
        }
      } catch {
        /* handled below */
      }
      if (cancelled) return;
      const note = root.querySelector(".dc-reports-loading");
      if (loaded) {
        note?.remove();
        root.removeAttribute("data-dc-awaiting");
      } else if (note && root.getAttribute("data-dc-awaiting")) {
        // Keep the sample cards hidden; say what happened instead.
        note.textContent = "Couldn't load reports. Refresh the page to try again.";
      }
      return;
    }
    if (pageId === "attendance42") {
      // Events on the day picked in the strip, filtered by organization / course.
      wireAttendanceDay(root);
      void renderAttendanceDay(root);
      return;
    }
    if (
      pageId === "feedback47" ||
      pageId === "feeddeets49" ||
      pageId === "responses50" ||
      pageId === "scollection48" ||
      pageId === "fcollection48"
    ) {
      // Only the Feedback page has the filter bar; the other feedback pages show everything.
      const reloadFeedback = async () => {
        const feedbackAnalytics = await fetchFeedbackAnalytics(
          pageId === "feedback47" ? getAdminFilters("fb47") : undefined,
        );
        if (feedbackAnalytics && !cancelled) hydrateFeedbackAdmin(root, feedbackAnalytics, pageId);
      };
      if (pageId === "feedback47") onAdminFilterChange("fb47", () => void reloadFeedback());
      await reloadFeedback();
      return;
    }

    // Dashboard is optional for event list / cert pages once content already painted.
    let data: DashboardPayload | null = null;
    // Event list / cert pages already painted — skip heavy dashboard unless needed.
    const needsDashboard =
      pageId === "home12" ||
      pageId === "user27" ||
      (STAT_LOADING_PAGES.has(pageId) &&
        pageId !== "cert45" &&
        !EVENT_LIST_PAGES.has(pageId)) ||
      (EVENT_LIST_PAGES.has(pageId) && !liveEventsPainted) ||
      (!EVENT_LIST_PAGES.has(pageId) && !certsHydrated && pageId !== "home12");

    // The Users list is paged on the server (5 people at a time) with the filter bar
    // applied; it doesn't need the dashboard, so it loads alongside it.
    if (pageId === "user27") void loadUsersPage(root);

    if (needsDashboard) {
      try {
        const dashRes = await fetch("/api/admin/dashboard", {
          cache: "no-store",
          credentials: "include",
        });
        if (cancelled) {
          if (STAT_LOADING_PAGES.has(pageId)) {
            initialStatsLoadDone = true;
            clearRemainingStatCardLoading(root);
          }
          return;
        }
        if (dashRes.ok) {
          data = (await dashRes.json()) as DashboardPayload;
        } else if (!EVENT_LIST_PAGES.has(pageId) && !liveEventsPainted) {
          if (STAT_LOADING_PAGES.has(pageId)) {
            initialStatsLoadDone = true;
            clearRemainingStatCardLoading(root);
          }
          return;
        }
      } catch {
        if (!EVENT_LIST_PAGES.has(pageId) && !liveEventsPainted) {
          if (STAT_LOADING_PAGES.has(pageId)) {
            initialStatsLoadDone = true;
            clearRemainingStatCardLoading(root);
          }
          return;
        }
      }
    }

    if (cancelled) {
      if (STAT_LOADING_PAGES.has(pageId)) {
        initialStatsLoadDone = true;
        clearRemainingStatCardLoading(root);
      }
      return;
    }

    // Fallback: paint from dashboard pending/approved if /api/events failed.
    if (EVENT_LIST_PAGES.has(pageId) && !liveEventsPainted && data) {
      const liveEvents: LiveEventRow[] = [
        ...(data.events.pending || []).map((event) => ({
          id: event.id,
          title: event.title,
          status: event.status,
          location: event.location,
          startsAt: event.startsAt,
          dateLabel: event.dateLabel,
          reservationStatus: event.reservationStatus || "",
        })),
        ...(data.events.approved || []).map((event) => ({
          id: event.id,
          title: event.title,
          status: event.status,
          location: event.location,
          startsAt: event.startsAt,
          dateLabel: event.dateLabel,
          reservationStatus: event.reservationStatus || "",
        })),
      ];
      paintLiveEvents(liveEvents, data);
      liveEventsPainted = true;
    }

    if (!data && !liveEventsPainted) {
      if (STAT_LOADING_PAGES.has(pageId)) {
        initialStatsLoadDone = true;
        clearRemainingStatCardLoading(root);
      }
      return;
    }

    if (!data) {
      // Event lists already painted; nothing else on this page needs dashboard.
      if (STAT_LOADING_PAGES.has(pageId)) {
        initialStatsLoadDone = true;
        clearRemainingStatCardLoading(root);
      }
      return;
    }

    if (pageId === "home12") hydrateHome(root, data);
    if (pageId === "user27") hydrateUsers(root, data);
    if (pageId === "deets43" || pageId === "eattend33" || pageId === "vattend34") {
      hydrateAttendance(root, data);
    }
    if (CERT_PAGES.has(pageId) && !certsHydrated && data) {
      await hydrateCertificatesAdmin(root, data);
    }
    if (STAT_LOADING_PAGES.has(pageId)) {
      initialStatsLoadDone = true;
      clearRemainingStatCardLoading(root);
    }
      } catch {
        /* keep original static markup */
        const root =
          document.querySelector(".admin-legacy-root") ||
          document.querySelector("[data-admin-page]") ||
          document.body;
        if (root instanceof Element && STAT_LOADING_PAGES.has(pageId)) {
          initialStatsLoadDone = true;
          clearRemainingStatCardLoading(root);
        }
      } finally {
        runInFlight = false;
      }
    };

    const t1 = window.setTimeout(() => void run(), 50);
    const t2 = window.setTimeout(() => void run(), 300);
    const onLegacyReady = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string }>).detail;
      if (detail?.pageId && detail.pageId !== pageId) return;
      void run();
    };
    document.addEventListener("dc-legacy-content-ready", onLegacyReady);
    const EVENT_LIST_POLL = new Set([
      "event13",
      "aed15",
      "live16",
      "complete18",
      "ongoing16",
      "inactive20",
      "rejected21",
      "postponed22",
    ]);
    const pollMs =
      pageId === "cert45" ||
      pageId === "reportgen53" ||
      pageId === "report51" ||
      pageId === "reportlist52" ||
      pageId === "feedback47" ||
      pageId === "fcollection48" ||
      pageId === "scollection48"
        ? 10000
        : EVENT_LIST_POLL.has(pageId)
          ? 30000
          : 20000;
    const stopPoll = startSmartPoll(run, pollMs);

    return () => {
      cancelled = true;
      feedbackEventsHydrationCache.clear();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      stopPoll();
      document.removeEventListener("dc-legacy-content-ready", onLegacyReady);
      document.removeEventListener("click", onCertAction, true);
    };
  }, [pathname]);

  return null;
}
