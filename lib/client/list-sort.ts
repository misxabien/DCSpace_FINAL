/**
 * Ascending / Descending under the admin event lists and tables (Events,
 * Ongoing, Completed, Inactive, Users, Dashboard). Sorts A→Z or Z→A by what
 * each row shows first (event title, user name, …) and keeps that order when
 * the live data refreshes the list.
 *
 * Tables with their own pager (Certificates, Participants, Feedback Details)
 * use attachTablePager instead; their buttons carry data-sort and are skipped.
 */

type Dir = "asc" | "desc";

type SortTarget = {
  /** Element whose content changes when the list is refreshed. */
  watch: HTMLElement;
  /** Re-order every list this footer controls. */
  sort: (dir: Dir) => void;
};

const isTemplate = (el: Element) =>
  el.hasAttribute("hidden") || el.classList.contains("dc-legacy-hidden");

const compare = (dir: Dir) => (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }) * (dir === "desc" ? -1 : 1);

/** Put `items` in order before `before` — only touching the DOM when the order changed. */
function placeInOrder(parent: Element, items: HTMLElement[], key: (el: HTMLElement) => string, dir: Dir, before: Element | null) {
  const shown = items.filter((el) => !isTemplate(el));
  const rest = items.filter((el) => isTemplate(el));
  const byKey = compare(dir);
  const ordered = [...shown].sort((a, b) => byKey(key(a), key(b)));
  const desired = [...ordered, ...rest];
  if (items.every((el, index) => el === desired[index])) return;
  desired.forEach((el) => parent.insertBefore(el, before));
}

const firstText = (row: HTMLTableRowElement) => {
  for (const cell of Array.from(row.cells)) {
    const text = (cell.textContent || "").trim();
    if (text) return text;
  }
  return "";
};

function targetFor(group: HTMLElement): SortTarget | null {
  // Event cards: the panel that holds the cards and this footer.
  const panel = group.closest<HTMLElement>(".events-panel");
  if (panel) {
    return {
      watch: panel,
      sort: (dir) => {
        const items = Array.from(panel.querySelectorAll<HTMLElement>(":scope > .event-item"));
        const footer = panel.querySelector(":scope > .events-footer");
        placeInOrder(panel, items, (el) => (el.querySelector("h3")?.textContent || "").trim(), dir, footer);
      },
    };
  }
  // Tables: every table in the card above the footer (the Dashboard card has one per tab).
  const footer = group.closest(".table-footer");
  const card = footer?.parentElement as HTMLElement | null;
  if (!card || !card.querySelector("table")) return null;
  return {
    watch: card,
    sort: (dir) => {
      card.querySelectorAll("table tbody").forEach((tbody) => {
        const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(":scope > tr"));
        placeInOrder(tbody, rows, (el) => firstText(el as HTMLTableRowElement), dir, null);
      });
    },
  };
}

/** Wire every Ascending / Descending pair under `root` (safe to call on every refresh). */
export function wireListSorts(root: ParentNode | null) {
  if (!root) return;
  root
    .querySelectorAll<HTMLElement>(".events-footer .sort-group, .table-footer .sort-group")
    .forEach((group) => {
      if (group.dataset.dcSortWired === "1") return;
      const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>("button"));
      if (buttons.some((button) => button.dataset.sort)) return; // has its own pager
      const asc = buttons.find((button) => /ascending/i.test(button.textContent || ""));
      const desc = buttons.find((button) => /descending/i.test(button.textContent || ""));
      const target = targetFor(group);
      if (!asc || !desc || !target) return;
      group.dataset.dcSortWired = "1";

      let busy = false;
      const sortNow = () => {
        const dir = group.dataset.dcSort as Dir | undefined;
        if (!dir || busy) return;
        busy = true;
        try {
          target.sort(dir);
        } finally {
          busy = false;
        }
      };

      const choose = (dir: Dir) => (event: Event) => {
        // Taken over later by a server-side sort (Users page): let that handler run.
        if (asc.dataset.sort || desc.dataset.sort) return;
        event.preventDefault();
        // The Events page also ships a one-off sort; this one replaces it.
        event.stopImmediatePropagation();
        group.dataset.dcSort = dir;
        asc.classList.toggle("active", dir === "asc");
        desc.classList.toggle("active", dir === "desc");
        asc.setAttribute("aria-pressed", String(dir === "asc"));
        desc.setAttribute("aria-pressed", String(dir === "desc"));
        sortNow();
      };
      asc.addEventListener("click", choose("asc"), true);
      desc.addEventListener("click", choose("desc"), true);

      // Live refreshes rewrite rows in database order: sort again right after.
      let queued = false;
      new MutationObserver(() => {
        if (busy || queued || !group.dataset.dcSort) return;
        queued = true;
        window.requestAnimationFrame(() => {
          queued = false;
          sortNow();
        });
      }).observe(target.watch, { childList: true, subtree: true, characterData: true });
    });
}
