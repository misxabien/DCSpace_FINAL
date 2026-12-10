"use client";

import { useEffect } from "react";
import {
  cachedCertificatePreview,
  isCertificatePreviewUnavailable,
  renderCertificatePreview,
} from "@/lib/client/certificate-preview";

/**
 * Fills the empty top box of each certificate card with a picture of that
 * certificate. Cards are drawn by the legacy page scripts (and redrawn on
 * search), so this watches for them; pictures are made one at a time, only for
 * cards near the screen, and come from the device's cache after the first time.
 */

const SEEN_ATTR = "data-dc-preview";
const CERT_ID = /^[a-f0-9]{24}$/i;

function showPicture(preview: Element, dataUrl: string) {
  if (preview.querySelector(".cert-card__preview-img")) return;
  const img = document.createElement("img");
  img.className = "cert-card__preview-img";
  img.alt = "";
  img.decoding = "async";
  img.addEventListener("load", () => img.classList.add("is-ready"), { once: true });
  img.addEventListener("error", () => img.remove(), { once: true });
  img.src = dataUrl;
  preview.appendChild(img);
}

function showOnEveryCard(certId: string, dataUrl: string) {
  document
    .querySelectorAll(`.cert-card[data-cert-id="${certId}"] .cert-card__preview`)
    .forEach((preview) => showPicture(preview, dataUrl));
}

export function CertificatePreviews() {
  useEffect(() => {
    let disposed = false;
    let running = false;
    const queue: string[] = [];
    const queued = new Set<string>();
    const failed = new Set<string>();
    const pdfUrls = new Map<string, string>();
    // Also kept here in case the device storage is full.
    const rendered = new Map<string, string>();

    const pump = async () => {
      if (running) return;
      running = true;
      while (!disposed && queue.length) {
        const certId = queue.shift() as string;
        const cached = cachedCertificatePreview(certId);
        if (cached) {
          showOnEveryCard(certId, cached);
          continue;
        }
        try {
          const dataUrl = await renderCertificatePreview(certId, pdfUrls.get(certId) as string);
          rendered.set(certId, dataUrl);
          if (!disposed) showOnEveryCard(certId, dataUrl);
        } catch {
          // Keep the plain box; don't keep retrying on this visit.
          failed.add(certId);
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
          if (!queued.has(certId) && !failed.has(certId)) {
            queued.add(certId);
            queue.push(certId);
          }
        }
        void pump();
      },
      { rootMargin: "300px 0px" },
    );

    const scan = () => {
      document
        .querySelectorAll<HTMLElement>(`.cert-card[data-cert-id]:not([${SEEN_ATTR}])`)
        .forEach((card) => {
          card.setAttribute(SEEN_ATTR, "");
          const certId = card.getAttribute("data-cert-id") || "";
          const preview = card.querySelector(".cert-card__preview");
          if (!CERT_ID.test(certId) || !preview) return;
          if (failed.has(certId) || isCertificatePreviewUnavailable(certId)) return;
          pdfUrls.set(
            certId,
            card.getAttribute("data-download-url") ||
              `/api/user/certificates/${encodeURIComponent(certId)}/download`,
          );
          const cached = rendered.get(certId) || cachedCertificatePreview(certId);
          if (cached) showPicture(preview, cached);
          else if (queued.has(certId)) return; // the picture will reach this card too
          else observer.observe(card);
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
    };
  }, []);

  return null;
}
