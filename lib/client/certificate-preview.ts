/**
 * A picture of a student's certificate for the top box of its card.
 *
 * The certificate only exists as a PDF, so the browser draws its first page with
 * pdf.js and keeps the picture on this device (browser cache storage); later
 * visits show it at once without downloading the PDF again. Cleared on sign-in
 * and sign-out (it shows the student's name).
 */

/** Bump the version when the pictures change (size, or certificates redrawn). */
const CACHE_NAME = "dc-cert-previews-v2";
/** The first version kept smaller pictures in localStorage. */
const OLD_LOCAL_PREFIX = "dc_cert_preview_v1:";
/** Certificates whose file the server doesn't have (kept for this session only). */
const UNAVAILABLE_KEY = "dc_cert_preview_unavailable";
const MAX_CACHED = 40;
const MIN_WIDTH = 480;
const MAX_WIDTH = 1000;
/** pdf.js's worker, copied from node_modules/pdfjs-dist/legacy/build (same version). */
const WORKER_SRC = "/vendor/pdfjs-4.10.38/pdf.worker.min.mjs";

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = WORKER_SRC;
      return pdfjs;
    });
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

function previewKey(certId: string): string {
  return new URL(`/__dc-cert-preview/${encodeURIComponent(certId)}.jpg`, window.location.origin).toString();
}

async function openCache(): Promise<Cache | null> {
  try {
    return "caches" in window ? await window.caches.open(CACHE_NAME) : null;
  } catch {
    return null; // not available (e.g. private mode): pictures just aren't kept
  }
}

/** The saved picture of this certificate, if this device has one. */
export async function cachedCertificatePreview(certId: string): Promise<Blob | null> {
  const cache = await openCache();
  if (!cache) return null;
  try {
    const response = await cache.match(previewKey(certId));
    return response ? await response.blob() : null;
  } catch {
    return null;
  }
}

async function rememberPreview(certId: string, picture: Blob) {
  const cache = await openCache();
  if (!cache) return;
  try {
    await cache.put(
      previewKey(certId),
      new Response(picture, { headers: { "Content-Type": "image/jpeg" } }),
    );
    // Keep the most recent ones only (oldest first in the list).
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_CACHED))) {
      await cache.delete(old);
    }
  } catch {
    /* storage full or blocked: show it this time without keeping it */
  }
}

/** Remove the smaller pictures the first version kept in localStorage. */
export function dropOldCertificatePreviews() {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(OLD_LOCAL_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
}

function readUnavailable(): string[] {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(UNAVAILABLE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** True when this session already learned the certificate has no file to draw. */
export function isCertificatePreviewUnavailable(certId: string): boolean {
  return readUnavailable().includes(certId);
}

function markUnavailable(certId: string) {
  const ids = readUnavailable().filter((id) => id !== certId);
  ids.push(certId);
  try {
    window.sessionStorage.setItem(UNAVAILABLE_KEY, JSON.stringify(ids.slice(-100)));
  } catch {
    /* ignore */
  }
}

/** Remove every stored certificate picture (on sign-in and sign-out). */
export async function forgetCertificatePreviews() {
  dropOldCertificatePreviews();
  try {
    window.sessionStorage.removeItem(UNAVAILABLE_KEY);
  } catch {
    /* ignore */
  }
  try {
    if ("caches" in window) await window.caches.delete(CACHE_NAME);
  } catch {
    /* ignore */
  }
}

/**
 * Download the certificate PDF and draw its first page as a JPEG, about
 * `displayWidth` CSS pixels wide on this screen.
 */
export async function renderCertificatePreview(
  certId: string,
  pdfUrl: string,
  displayWidth: number,
): Promise<Blob> {
  const response = await fetch(pdfUrl, { credentials: "same-origin" });
  if (!response.ok) {
    // Missing file or not this student's: don't ask again this session.
    // Other failures (offline, server error) are tried again next visit.
    if (response.status === 400 || response.status === 403 || response.status === 404) {
      markUnavailable(certId);
    }
    throw new Error(`Certificate PDF ${response.status}`);
  }
  const data = new Uint8Array(await response.arrayBuffer());

  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  try {
    const page = await doc.getPage(1);
    const target = Math.round(
      Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, displayWidth * (window.devicePixelRatio || 1))),
    );
    const scale = target / page.getViewport({ scale: 1 }).width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    // JPEG has no transparency; start from white like the paper.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    const picture = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("No picture"))),
        "image/jpeg",
        0.85,
      ),
    );
    await rememberPreview(certId, picture);
    return picture;
  } finally {
    await doc.destroy();
  }
}
