"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { isAdminRole } from "@/lib/auth/types";

function ensureErrorEl(form: HTMLFormElement) {
  let errorEl = form.querySelector<HTMLParagraphElement>(".login-error");
  if (!errorEl) {
    errorEl = document.createElement("p");
    errorEl.className = "login-error";
    errorEl.setAttribute("role", "alert");
    errorEl.style.cssText =
      "color:#c0392b;font-size:13px;font-weight:600;margin:0 0 12px;text-align:left;";
    const submitBtn = form.querySelector(".btn-signin");
    form.insertBefore(errorEl, submitBtn);
  }
  return errorEl;
}

/** Strip invisible / autofill junk that can break domain checks. */
function normalizeSchoolEmail(raw: string) {
  return String(raw || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .trim()
    .toLowerCase();
}

function isSchoolEmail(email: string) {
  return email.endsWith("@sdca.edu.ph");
}

function readLoginFields(form: HTMLFormElement) {
  const emailInput =
    form.querySelector<HTMLInputElement>("#email") ||
    form.querySelector<HTMLInputElement>('input[type="email"][name="email"]') ||
    form.querySelector<HTMLInputElement>('input[type="email"]');
  const passwordInput =
    form.querySelector<HTMLInputElement>("#password") ||
    form.querySelector<HTMLInputElement>('input[type="password"][name="password"]') ||
    form.querySelector<HTMLInputElement>('input[type="password"]');

  // Prefer live input values; FormData helps when Safari autofill is visual-only.
  const data = new FormData(form);
  const email = normalizeSchoolEmail(
    emailInput?.value || String(data.get("email") || ""),
  );
  const password = passwordInput?.value || String(data.get("password") || "");

  return { emailInput, passwordInput, email, password };
}

/**
 * Student/organizer login — same UI, wired to shared /api/auth/login.
 * Document-level listeners survive legacy HTML remounts.
 */
export function LoginBridge() {
  const { login } = useAuth();

  useEffect(() => {
    let submitting = false;

    const runLogin = async (form: HTMLFormElement) => {
      if (submitting) return;
      if (!form.closest(".signin-card")) return;

      form.setAttribute("action", "#");
      form.setAttribute("method", "post");

      const errorEl = ensureErrorEl(form);
      errorEl.textContent = "";

      let { emailInput, passwordInput, email, password } = readLoginFields(form);

      // Safari sometimes paints autofill before committing .value — retry once.
      if (!email || !password) {
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => resolve());
        });
        ({ emailInput, passwordInput, email, password } = readLoginFields(form));
      }

      if (!email) {
        errorEl.textContent = "Please enter your school email.";
        emailInput?.focus();
        return;
      }
      if (!isSchoolEmail(email)) {
        errorEl.textContent = "Use your school email ending in @sdca.edu.ph";
        emailInput?.focus();
        return;
      }
      if (!password) {
        errorEl.textContent = "Please enter your password.";
        passwordInput?.focus();
        return;
      }

      submitting = true;
      try {
        const result = await login(email, password, { portal: "user" });
        if (!result.ok) {
          errorEl.textContent = result.error || "Unable to sign in.";
          if (result.redirectTo) {
            window.setTimeout(() => {
              window.location.assign(result.redirectTo!);
            }, 1000);
          }
          return;
        }

        let destination = "/home";
        if (result.user?.isAdmin || isAdminRole(result.user?.role)) {
          destination = "/admin/home12";
        } else if (result.user?.isOrganizer) {
          destination = "/organized";
        }
        // Sent here from a page that needs sign-in (e.g. a shared event link): go back to it.
        // Only this site's own app pages — never another site or the admin console.
        const next = new URLSearchParams(window.location.search).get("next") || "";
        const isAdminUser = Boolean(result.user?.isAdmin || isAdminRole(result.user?.role));
        if (!isAdminUser && /^\/(?!\/|\\)/.test(next) && !/^\/(admin|login|api)\b/.test(next)) {
          destination = next;
        }
        window.location.assign(destination);
      } catch (error) {
        errorEl.textContent =
          error instanceof Error ? error.message : "Unable to sign in.";
      } finally {
        submitting = false;
      }
    };

    const onSubmit = (event: Event) => {
      const form = event.target as HTMLFormElement | null;
      if (!form || form.tagName !== "FORM") return;
      if (!form.closest(".signin-card")) return;
      event.preventDefault();
      event.stopPropagation();
      void runLogin(form);
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const button = target?.closest<HTMLButtonElement>(".btn-signin");
      if (!button || button.disabled) return;
      const form = button.closest("form");
      if (!form || !form.closest(".signin-card")) return;
      event.preventDefault();
      event.stopPropagation();
      void runLogin(form);
    };

    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("click", onClick, true);

    return () => {
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [login]);

  return null;
}
