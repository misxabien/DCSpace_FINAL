"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  fetchProfile,
  readAuthSession,
  applyUserDisplayNameToDom,
  resolveUserDisplayName,
  saveAuthSession,
  syncProfileToLegacyStorage,
  updateProfile,
  type UserProfile,
} from "@/lib/user-api";
import {
  applyAvatarToDom,
  applyBannerToDom,
  applyCoverImageLocally,
  applyProfilePhotoLocally,
  cacheAccountImages,
  getProfileInfoStorageKey,
  prepareCoverImageForStorage,
  prepareProfilePhotoForStorage,
  readCachedAccountImages,
} from "@/lib/profile-images";
import { preloadImageUrls } from "@/lib/image-preload";
import { courseCode, courseLabel, humanizeCode, schoolCode, schoolLabel } from "@/lib/labels/academic";

/** Split legacy "officer:Vice President" into role + position. */
function parseOrganizationRole(raw: string | undefined | null) {
  const value = String(raw || "").trim();
  if (!value || value === "None") {
    return { roleKey: "", roleLabel: "None", position: "" };
  }

  const colon = value.indexOf(":");
  const roleKey = (colon >= 0 ? value.slice(0, colon) : value).trim().toLowerCase();
  const position = colon >= 0 ? value.slice(colon + 1).trim() : "";

  const ROLE_LABELS: Record<string, string> = {
    officer: "Officer",
    member: "Member",
    president: "President",
    "vice-president": "Vice President",
    secretary: "Secretary",
    treasurer: "Treasurer",
    organizer: "Organizer",
  };

  const roleLabel =
    ROLE_LABELS[roleKey] ||
    roleKey.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) ||
    "None";

  return { roleKey, roleLabel, position };
}

/** Persist only the role key — never "officer:position". */
function normalizeOrganizationRoleForSave(raw: string) {
  const value = String(raw || "").trim();
  if (!value || value === "None") return "";
  return parseOrganizationRole(value).roleKey;
}

function setInputValue(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement | null;
  if (input) {
    input.value = value || "";
  }
}

function showPhotoHint(message: string, isError = false) {
  const saveHint = document.getElementById("profile-save-hint");
  if (!saveHint) {
    return;
  }
  saveHint.textContent = message;
  saveHint.classList.toggle("is-saved", !isError);
}

function syncRfidVerificationUi(rfidNumber: string) {
  const hasRfid = Boolean(String(rfidNumber || "").trim());
  const banner = document.getElementById("rfid-verify-banner");
  const panel = document.getElementById("rfid-verify-panel");
  const status = document.getElementById("profile-rfid-status") as HTMLInputElement | null;
  const verifyInput = document.getElementById(
    "profile-rfid-verify",
  ) as HTMLInputElement | null;

  if (banner) banner.hidden = hasRfid;
  if (panel && hasRfid) panel.hidden = true;
  if (status) status.value = hasRfid ? "Registered" : "Not Registered";
  if (verifyInput && hasRfid) verifyInput.value = String(rfidNumber || "").trim();
}

function applyProfileToDom(profile: UserProfile) {
  const fullName =
    profile.fullName || `${profile.firstName || ""} ${profile.lastName || ""}`.trim();

  applyUserDisplayNameToDom(fullName || profile.email || "");

  // Always reset/apply photos for the active account (empty = default placeholder).
  // Also updates the top-right profile logo on every app page.
  applyAvatarToDom(profile.photoUrl || "");
  applyBannerToDom(profile.bannerUrl || "");
  cacheAccountImages(profile);

  if (!document.getElementById("profile-name")) {
    return;
  }

  setInputValue("profile-name", fullName);
  setInputValue("profile-email", profile.email || "");
  setInputValue("profile-student-number", profile.studentNumber || "");
  setInputValue("profile-course", courseLabel(profile.course));
  setInputValue("profile-department", schoolLabel(profile.school));
  setInputValue("profile-organization", profile.organizationPart || "None");
  const org = parseOrganizationRole(profile.organizationRole);
  setInputValue("profile-org-role", org.roleLabel);
  // Position is separate — never copy the role string into this field.
  setInputValue("profile-org-position", humanizeCode(org.position));
  setInputValue("profile-rfid", profile.rfidNumber || "");
  setInputValue("profile-rfid-verify", profile.rfidNumber || "");
  syncRfidVerificationUi(profile.rfidNumber || "");
  setInputValue(
    "profile-account-type",
    profile.role?.toLowerCase() === "faculty" ? "Faculty" : "Student",
  );

  const aboutTitle = document.getElementById("profile-about-title");
  if (aboutTitle) {
    const firstName = (profile.firstName || fullName.split(/\s+/)[0] || "You").trim();
    aboutTitle.textContent = `About ${firstName}`;
  }

  try {
    window.localStorage.setItem(
      getProfileInfoStorageKey(profile.id || profile.email),
      JSON.stringify({
        name: fullName,
        email: profile.email || "",
        studentNumber: profile.studentNumber || "",
        course: courseLabel(profile.course),
        department: schoolLabel(profile.school),
        organization: profile.organizationPart || "None",
        orgRole: org.roleLabel,
        orgPosition: humanizeCode(org.position),
        rfidNumber: profile.rfidNumber || "",
        accountType: profile.role?.toLowerCase() === "faculty" ? "Faculty" : "Student",
      }),
    );
  } catch {
    /* ignore quota errors */
  }
}

function splitFullName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { firstName: "", lastName: "" };
  }
  if (parts.length === 1) {
    return { firstName: parts[0], lastName: "" };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
}

export function useProfileHydration() {
  const pathname = usePathname();

  useEffect(() => {
    const session = readAuthSession();
    const cached = readCachedAccountImages();

    if (cached.photoUrl || cached.bannerUrl) {
      applyAvatarToDom(cached.photoUrl || session?.user.photoUrl || "");
      applyBannerToDom(cached.bannerUrl || session?.user.bannerUrl || "");
      preloadImageUrls([cached.photoUrl, cached.bannerUrl]);
    }

    if (!session?.user) {
      applyUserDisplayNameToDom(resolveUserDisplayName());
      return;
    }

    applyProfileToDom({
      ...session.user,
      photoUrl: cached.photoUrl || session.user.photoUrl || "",
      bannerUrl: cached.bannerUrl || session.user.bannerUrl || "",
    });

    let cancelled = false;

    async function refreshFromServer() {
      try {
        const cacheKey = "dc_profile_refreshed_at";
        const last = Number(window.sessionStorage.getItem(cacheKey) || 0);
        if (Date.now() - last < 120_000) {
          return;
        }

        const result = await fetchProfile(session?.token);
        if (cancelled) return;
        if (session?.token && result.profile) {
          saveAuthSession(session.token, result.profile);
        }
        syncProfileToLegacyStorage(result.profile);
        applyProfileToDom(result.profile);
        window.sessionStorage.setItem(cacheKey, String(Date.now()));
      } catch {
        /* keep local session data if API is unreachable */
      }
    }

    void refreshFromServer();

    if (pathname !== "/profile") {
      return () => {
        cancelled = true;
      };
    }

    // The page's HTML is put in a frame after this effect runs. Wire the buttons
    // only once they exist: before, the photo upload never got the
    // resize-and-save handler below, so only a raw, unshrunk copy was saved and
    // phone photos (too large for the server) were silently lost.
    let detach: (() => void) | null = null;
    const attach = () => {
      if (detach || cancelled) return;
      const saveBtn = document.getElementById("save-profile-btn");
      const avatarInput = document.getElementById("avatar-photo-input") as HTMLInputElement | null;
      if (!saveBtn && !avatarInput) return; // not in the page yet
      const bannerInput = document.getElementById("banner-photo-input") as HTMLInputElement | null;
      const verifyNowBtn = document.getElementById("rfid-verify-now-btn");
      const verifySaveBtn = document.getElementById(
        "rfid-verify-save-btn",
      ) as HTMLButtonElement | null;
      const verifyPanel = document.getElementById("rfid-verify-panel");
      const verifyInput = document.getElementById(
        "profile-rfid-verify",
      ) as HTMLInputElement | null;
      const profileRfidInput = document.getElementById(
        "profile-rfid",
      ) as HTMLInputElement | null;

      const onVerifyNowClick = () => {
        if (!verifyPanel) return;
        verifyPanel.hidden = false;
        window.setTimeout(() => {
          verifyInput?.focus();
          verifyInput?.select();
        }, 0);
      };

      const onVerifySaveClick = async () => {
        const current = readAuthSession();
        const rfidNumber = String(verifyInput?.value || profileRfidInput?.value || "").trim();
        if (!rfidNumber) {
          showPhotoHint("Tap or enter your RFID tag number first.", true);
          verifyInput?.focus();
          return;
        }
        if (verifySaveBtn) verifySaveBtn.disabled = true;
        try {
          showPhotoHint("Saving RFID Student ID…");
          if (profileRfidInput) profileRfidInput.value = rfidNumber;
          const result = await updateProfile(current?.token, { rfidNumber });
          if (current?.token) {
            saveAuthSession(current.token, result.profile);
          }
          syncProfileToLegacyStorage(result.profile);
          applyProfileToDom(result.profile);
          showPhotoHint("RFID Student ID verified. You can now use the attendance tapper.");
        } catch (error) {
          showPhotoHint(
            error instanceof Error ? error.message : "Could not save RFID tag number.",
            true,
          );
        } finally {
          if (verifySaveBtn) verifySaveBtn.disabled = false;
        }
      };

      const onSaveClick = () => {
        const isSaving = saveBtn?.classList.contains("is-editing");
        if (!isSaving) {
          return;
        }

        window.setTimeout(async () => {
          const current = readAuthSession();

          const name =
            (document.getElementById("profile-name") as HTMLInputElement | null)?.value || "";
          const { firstName, lastName } = splitFullName(name);
          // The fields show display names; save the stored codes so nothing drifts.
          const course = courseCode(
            (document.getElementById("profile-course") as HTMLInputElement | null)?.value || "",
          );
          const school = schoolCode(
            (document.getElementById("profile-department") as HTMLInputElement | null)?.value || "",
          );
          const organizationPart =
            (document.getElementById("profile-organization") as HTMLInputElement | null)?.value || "";
          const organizationRoleRaw =
            (document.getElementById("profile-org-role") as HTMLInputElement | null)?.value || "";
          const organizationRole = normalizeOrganizationRoleForSave(organizationRoleRaw);
          const rfidNumber =
            (document.getElementById("profile-rfid") as HTMLInputElement | null)?.value || "";

          try {
            const result = await updateProfile(current?.token, {
              firstName,
              lastName,
              course,
              school,
              organizationPart: organizationPart === "None" ? "" : organizationPart,
              organizationRole,
              rfidNumber,
            });
            if (current?.token) {
              saveAuthSession(current.token, result.profile);
            }
            syncProfileToLegacyStorage(result.profile);
            // Saved: the fields follow the stored profile again.
            document.querySelectorAll<HTMLElement>("[data-dc-edited]").forEach((el) => {
              delete el.dataset.dcEdited;
            });
            applyProfileToDom(result.profile);
          } catch (error) {
            showPhotoHint(
              error instanceof Error ? error.message : "Could not save profile.",
              true,
            );
          }
        }, 0);
      };

      const onAvatarChange = async (event: Event) => {
        event.stopImmediatePropagation();
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = "";
        if (!file) {
          return;
        }

        const current = readAuthSession();

        try {
          showPhotoHint("Saving profile photo…");
          const photoUrl = await prepareProfilePhotoForStorage(file);
          applyAvatarToDom(photoUrl);
          applyProfilePhotoLocally(photoUrl);
          const result = await updateProfile(current?.token, { photoUrl });
          if (current?.token) {
            saveAuthSession(current.token, result.profile);
          }
          syncProfileToLegacyStorage(result.profile);
          applyProfileToDom(result.profile);
          showPhotoHint("Profile photo saved to your account.");
        } catch (error) {
          showPhotoHint(
            error instanceof Error ? error.message : "Could not save profile photo.",
            true,
          );
        }
      };

      const onBannerChange = async (event: Event) => {
        event.stopImmediatePropagation();
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = "";
        if (!file) {
          return;
        }

        const current = readAuthSession();

        try {
          showPhotoHint("Saving background photo…");
          const bannerUrl = await prepareCoverImageForStorage(file);
          applyBannerToDom(bannerUrl);
          applyCoverImageLocally(bannerUrl);
          const result = await updateProfile(current?.token, { bannerUrl });
          if (current?.token) {
            saveAuthSession(current.token, result.profile);
          }
          syncProfileToLegacyStorage(result.profile);
          applyProfileToDom(result.profile);
          showPhotoHint("Background photo saved to your account.");
        } catch (error) {
          showPhotoHint(
            error instanceof Error ? error.message : "Could not save background photo.",
            true,
          );
        }
      };

      const onVerifySaveClickHandler = () => {
        void onVerifySaveClick();
      };

      saveBtn?.addEventListener("click", onSaveClick, true);
      avatarInput?.addEventListener("change", onAvatarChange, true);
      bannerInput?.addEventListener("change", onBannerChange, true);
      verifyNowBtn?.addEventListener("click", onVerifyNowClick);
      verifySaveBtn?.addEventListener("click", onVerifySaveClickHandler);

      // Keep the verify panel input in sync with the profile RFID field.
      const onProfileRfidInput = () => {
        if (verifyInput && profileRfidInput) {
          verifyInput.value = profileRfidInput.value;
        }
      };
      const onVerifyRfidInput = () => {
        if (verifyInput && profileRfidInput) {
          profileRfidInput.value = verifyInput.value;
        }
      };
      profileRfidInput?.addEventListener("input", onProfileRfidInput);
      verifyInput?.addEventListener("input", onVerifyRfidInput);

      detach = () => {
        saveBtn?.removeEventListener("click", onSaveClick, true);
        avatarInput?.removeEventListener("change", onAvatarChange, true);
        bannerInput?.removeEventListener("change", onBannerChange, true);
        verifyNowBtn?.removeEventListener("click", onVerifyNowClick);
        verifySaveBtn?.removeEventListener("click", onVerifySaveClickHandler);
        profileRfidInput?.removeEventListener("input", onProfileRfidInput);
        verifyInput?.removeEventListener("input", onVerifyRfidInput);
      };
    };

    attach();
    const frame = window.requestAnimationFrame(attach);
    const retry = window.setTimeout(attach, 300);
    window.addEventListener("dc-legacy-content-ready", attach);
    window.addEventListener("dc-legacy-scripts-ready", attach);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(retry);
      window.removeEventListener("dc-legacy-content-ready", attach);
      window.removeEventListener("dc-legacy-scripts-ready", attach);
      detach?.();
    };
  }, [pathname]);
}
