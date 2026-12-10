/**
 * A small picture of a student's certificate for the top box of its card.
 *
 * The certificate only exists as a PDF, so the browser draws its first page with
 * pdf.js and keeps the picture on this device; later visits show it at once
 * without downloading the PDF again. Cleared on sign-out (it shows the name).
 */

const CACHE_PREFIX = "dc_cert_preview_v1:";
const INDEX_KEY = `${CACHE_PREFIX}index`;
/** Certificates whose file the server doesn't have (kept for this session only). */
const UNAVAILABLE_KEY = `${CACHE_PREFIX}unavailable`;
const MAX_CACHED = 24;
/** Wide enough for the card box on a 2x phone screen; keeps each picture ~30 KB. */
const RENDER_WIDTH = 420;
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

function readIndex(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(INDEX_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function writeIndex(ids: string[]) {
  try {
    window.localStorage.setItem(INDEX_KEY, JSON.stringify(ids));
  } catch {
    /* storage full or blocked: previews just won't be kept */
  }
}

export function cachedCertificatePreview(certId: string): string | null {
  try {
    return window.localStorage.getItem(CACHE_PREFIX + certId);
  } catch {
    return null;
  }
}

function rememberPreview(certId: string, dataUrl: string) {
  const ids = readIndex().filter((id) => id !== certId);
  ids.push(certId);
  // Keep the most recent ones only.
  while (ids.length > MAX_CACHED) {
    const old = ids.shift();
    if (old) {
      try {
        window.localStorage.removeItem(CACHE_PREFIX + old);
      } catch {
        /* ignore */
      }
    }
  }
  try {
    window.localStorage.setItem(CACHE_PREFIX + certId, dataUrl);
    writeIndex(ids);
  } catch {
    /* storage full: show it this time without keeping it */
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
export function forgetCertificatePreviews() {
  try {
    for (const id of readIndex()) window.localStorage.removeItem(CACHE_PREFIX + id);
    window.localStorage.removeItem(INDEX_KEY);
    window.sessionStorage.removeItem(UNAVAILABLE_KEY);
  } catch {
    /* ignore */
  }
}

/** Download the certificate PDF and draw its first page as a JPEG data URL. */
export async function renderCertificatePreview(certId: string, pdfUrl: string): Promise<string> {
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
    const scale = RENDER_WIDTH / page.getViewport({ scale: 1 }).width;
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
    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    rememberPreview(certId, dataUrl);
    return dataUrl;
  } finally {
    await doc.destroy();
  }
}
