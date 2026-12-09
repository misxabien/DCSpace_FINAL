/**
 * The admin sidebar's user card ships with the design's placeholder
 * ("First Name Last Name", "firstname.lastname@sdca.edu.ph"). The real name is
 * known only after the session/profile load, so every page change briefly showed
 * the placeholder. We remember the last real card for this browser tab and paint
 * it before the new page is shown.
 */

export type AdminCard = { name: string; email: string; photoUrl?: string };

const KEY = "dc_admin_card";
const PLACEHOLDER = /^(First Name Last Name|firstname\.lastname@sdca\.edu\.ph)$/;

export function applySidebarUserCard(user: { name: string; email: string }, photoUrl?: string) {
  // Top bar "Welcome, <name>" (the design shipped "First Name Last Name").
  if (user.name) {
    document.querySelectorAll<HTMLElement>(".topbar .welcome p:nth-of-type(2)").forEach((el) => {
      if (el.textContent !== user.name) el.textContent = user.name;
    });
  }

  const cards = document.querySelectorAll<HTMLElement>(".user-card, #user-menu-toggle, button.user-card");
  let found = false;

  cards.forEach((card) => {
    found = true;
    const strong = card.querySelector(".user-meta strong");
    const span = card.querySelector(".user-meta span");
    if (strong && user.name) strong.textContent = user.name;
    if (span && user.email) span.textContent = user.email;

    const avatar = card.querySelector<HTMLElement>(".user-avatar");
    if (!avatar) return;
    if (photoUrl) {
      avatar.style.backgroundImage = `url("${photoUrl}")`;
      avatar.style.backgroundSize = "cover";
      avatar.style.backgroundPosition = "center";
      avatar.style.backgroundRepeat = "no-repeat";
      avatar.classList.add("has-photo");
      if (avatar.textContent) avatar.textContent = "";
    } else {
      avatar.style.backgroundImage = "";
      avatar.classList.remove("has-photo");
      // No photo: show the admin's initials instead of an empty blue dot.
      const parts = String(user.name || user.email || "").trim().split(/\s+/).filter(Boolean);
      const initials = ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase();
      if (avatar.textContent !== initials) avatar.textContent = initials;
      avatar.style.display = "flex";
      avatar.style.alignItems = "center";
      avatar.style.justifyContent = "center";
      avatar.style.color = "#fff";
      avatar.style.fontWeight = "700";
      avatar.style.fontSize = "14px";
      avatar.style.lineHeight = "1";
    }
  });

  return found;
}

export function rememberAdminCard(card: AdminCard) {
  if (!card.name && !card.email) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(card));
  } catch {
    // A very large photo can exceed storage: keep the name at least.
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ name: card.name, email: card.email }));
    } catch {
      /* storage unavailable */
    }
  }
}

export function forgetAdminCard() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** Before paint: show the remembered admin, or at least never the design placeholder. */
export function paintRememberedAdminCard() {
  let card: AdminCard | null = null;
  try {
    card = JSON.parse(sessionStorage.getItem(KEY) || "null") as AdminCard | null;
  } catch {
    card = null;
  }
  if (card && (card.name || card.email)) {
    applySidebarUserCard({ name: card.name || "", email: card.email || "" }, card.photoUrl || undefined);
    return;
  }
  document
    .querySelectorAll<HTMLElement>(".user-card .user-meta strong, .user-card .user-meta span, .topbar .welcome p")
    .forEach((el) => {
      if (PLACEHOLDER.test((el.textContent || "").trim())) el.textContent = "";
    });
}
