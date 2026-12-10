"use client";

import { useEffect } from "react";
import {
  cachedCertificatePreview,
  dropOldCertificatePreviews,
  isCertificatePreviewUnavailable,
  renderCertificatePreview,
} from "@/lib/client/certificate-preview";

/**
 * Fills the top box of each certificate card with a picture of that
 * certificate. Cards are drawn by the legacy page scripts (and redrawn on
 * search), so this watches for them. Pictures saved on the device show at once;
 * new ones are made one at a time, only for cards near the screen.
 */

const SEEN_ATTR = "data-dc-preview";
const CERT_ID = /^[a-f0-9]{24}$/i;

/** looking: checking the device; waiting: until near the screen; queued: being drawn. */
type PreviewState = "looking" | "waiting" | "queued" | "done" | "failed";

function cardsFor(certId: string) {
  return document.querySelectorAll<HTMLElement>(`.cert-card[data-cert-id="${certId}"]`);
}

function showPicture(card: Element, url: string) {
  const preview = card.querySelector(".cert-card__preview");
  if (!preview || preview.querySelector(".cert-card__preview-img")) return;
  const img = document.createElement("img");
  img.className = "cert-card__preview-img";
  img.alt = "";
  img.decoding = "async";
  img.addEventListener("load", () => img.classList.add("is-ready"), { once: true });
  img.addEventListener("error", () => img.remove(), { once: true });
  img.src = url;
  preview.appendChild(img);
}

export function CertificatePreviews() {
  useEffect(() => {
    let disposed = false;
    let running = false;
    const state = new Map<string, PreviewState>();
    const urls = new Map<string, string>();
    const pdfUrls = new Map<string, string>();
    const queue: string[] = [];

    dropOldCertificatePreviews();

    const show = (certId: string, picture: Blob) => {
      if (disposed) return;
      const url = URL.createObjectURL(picture);
      urls.set(certId, url);
      state.set(certId, "done");
      cardsFor(certId).forEach((card) => showPicture(card, url));
    };

    const pump = async () => {
      if (running) return;
      running = true;
      while (!disposed && queue.length) {
        const certId = queue.shift() as string;
        const box = document.querySelector(
          `.cert-card[data-cert-id="${certId}"] .cert-card__preview`,
        );
        try {
          const picture = await renderCertificatePreview(
            certId,
            pdfUrls.get(certId) as string,
            box?.clientWidth || 360,
          );
          show(certId, picture);
        } catch {
          // Keep the plain box; don't keep retrying on this visit.
          state.set(certId, "failed");
        }
      }
      running = false;
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          const certId = entry.target.getAttribute("data-cert-id") || "";
          if (state.get(certId) !== "waiting") continue;
          state.set(certId, "queued");
          queue.push(certId);
        }
        void pump();
      },
      { rootMargin: "300px 0px" },
    );

    const lookUp = async (certId: string) => {
      state.set(certId, "looking");
      const saved = await cachedCertificatePreview(certId);
      if (disposed) return;
      if (saved) {
        show(certId, saved);
        return;
      }
      // Not on this device yet: draw it once its card is near the screen.
      state.set(certId, "waiting");
      cardsFor(certId).forEach((card) => observer.observe(card));
    };

    const scan = () => {
      document
        .querySelectorAll<HTMLElement>(`.cert-card[data-cert-id]:not([${SEEN_ATTR}])`)
        .forEach((card) => {
          card.setAttribute(SEEN_ATTR, "");
          const certId = card.getAttribute("data-cert-id") || "";
          if (!CERT_ID.test(certId) || !card.querySelector(".cert-card__preview")) return;
          pdfUrls.set(
            certId,
            card.getAttribute("data-download-url") ||
              `/api/user/certificates/${encodeURIComponent(certId)}/download`,
          );
          const url = urls.get(certId);
          if (url) {
            showPicture(card, url); // card redrawn (e.g. after a search)
            return;
          }
          const current = state.get(certId);
          if (current === "waiting") observer.observe(card);
          if (current) return; // looking/queued reach every card when done
          if (isCertificatePreviewUnavailable(certId)) {
            state.set(certId, "failed");
            return;
          }
          void lookUp(certId);
        });
    };

    let scheduled = false;
    const mutations = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(() => {
        scheduled = false;
        if (!disposed) scan();
      });
    });
    scan();
    mutations.observe(document.body, { childList: true, subtree: true });

    return () => {
      disposed = true;
      observer.disconnect();
      mutations.disconnect();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  return null;
}
