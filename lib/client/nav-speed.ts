/**
 * Faster page switches for the legacy pages, whose data bridges fetch their data
 * only after the page has mounted.
 *
 * - Identical GET /api requests share one network request, and a finished
 *   response is reused for a few seconds (several bridges ask for the same data).
 * - Each route remembers which GET /api URLs it loads right after opening. When
 *   someone hovers or touches a link to that route, those URLs are fetched ahead,
 *   so the data is usually there by the time the page asks for it.
 * - Any non-GET request (a save, approve, login…) clears everything, so a page
 *   never shows data from before a change made in this tab.
 */

const FRESH_MS = 3_000;
const WARM_MS = 10_000;
const LEARN_WINDOW_MS = 3_000;
const MAX_ENTRIES = 80;
const MAX_URLS_PER_ROUTE = 8;
const STORAGE_KEY = "dc_route_api_v1";

const EXCLUDED = [/^\/api\/auth\//, /^\/api\/ai\//, /\/attachments\//, /download|export|stream|rfid|scan/i];
const OBJECT_ID = /[0-9a-f]{24}/i;

type Entry = {
  promise: Promise<CachedBody>;
  startedAt: number;
  doneAt: number;
  warm: boolean;
};

type CachedBody = { blob: Blob; status: number; statusText: string; headers: [string, string][] };

const entries = new Map<string, Entry>();
let originalFetch: typeof fetch | null = null;
let lastAuth = "";
let navMark = { address: "", pathname: "", params: new URLSearchParams(), at: 0 };
let learned: Record<string, string[]> | null = null;

function eligibleGet(url: URL) {
  return (
    url.origin === window.location.origin &&
    url.pathname.startsWith("/api/") &&
    !EXCLUDED.some((pattern) => pattern.test(url.pathname))
  );
}

function headerValue(headers: HeadersInit | undefined, name: string) {
  if (!headers) return "";
  try {
    return new Headers(headers).get(name) || "";
  } catch {
    return "";
  }
}

function toResponse(body: CachedBody) {
  return new Response(body.blob, {
    status: body.status,
    statusText: body.statusText,
    headers: body.headers,
  });
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal | null | undefined) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function prune() {
  if (entries.size <= MAX_ENTRIES) return;
  const oldest = [...entries.entries()].sort((a, b) => a[1].startedAt - b[1].startedAt);
  for (const [key] of oldest.slice(0, entries.size - MAX_ENTRIES)) entries.delete(key);
}

function startShared(key: string, url: string, init: RequestInit, warm: boolean) {
  const base = originalFetch!;
  const entry: Entry = { promise: Promise.resolve(null as unknown as CachedBody), startedAt: Date.now(), doneAt: 0, warm };
  entry.promise = base(url, init).then(async (res) => {
    const body: CachedBody = {
      blob: await res.blob(),
      status: res.status,
      statusText: res.statusText,
      headers: [...res.headers.entries()],
    };
    entry.doneAt = Date.now();
    // Errors are shared with requests already waiting, but never reused later.
    if (!res.ok && entries.get(key) === entry) entries.delete(key);
    return body;
  });
  entry.promise.catch(() => {
    if (entries.get(key) === entry) entries.delete(key);
  });
  entries.set(key, entry);
  prune();
  return entry;
}

function reusable(entry: Entry | undefined, now: number) {
  if (!entry) return false;
  if (!entry.doneAt) return true;
  if (entry.warm && now - entry.startedAt < WARM_MS) return true;
  return now - entry.doneAt < FRESH_MS;
}

function readLearned() {
  if (learned) return learned;
  try {
    learned = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}") || {};
  } catch {
    learned = {};
  }
  return learned!;
}

function saveLearned() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(learned || {}));
  } catch {
    /* storage full or blocked: learning just stays in memory */
  }
}

/** Store `url` as a template for the current route: its own query values become {name}. */
function learn(url: URL, hasAuth: boolean) {
  // The router updates the address before the new page's effects run, so the first
  // request seen on a new address starts that route's learning window.
  const { pathname, search } = window.location;
  if (`${pathname}${search}` !== navMark.address) {
    navMark = { address: `${pathname}${search}`, pathname, params: new URLSearchParams(search), at: Date.now() };
  }
  if (Date.now() - navMark.at > LEARN_WINDOW_MS) return;
  let template = `${url.pathname}${url.search}`;
  navMark.params.forEach((value, name) => {
    if (value.length < 3) return;
    template = template.split(encodeURIComponent(value)).join(`{${name}}`);
    template = template.split(value).join(`{${name}}`);
  });
  // Ids and emails that didn't come from the page URL come from the page's own data.
  if (OBJECT_ID.test(template.replace(/\{[^}]+\}/g, "")) || /@|%40/.test(template)) return;
  const stored = `${hasAuth ? "A" : "-"}|${template}`;
  const map = readLearned();
  const list = map[navMark.pathname] || [];
  if (list.includes(stored)) return;
  map[navMark.pathname] = [stored, ...list].slice(0, MAX_URLS_PER_ROUTE);
  saveLearned();
}

export function installNavSpeed() {
  if (typeof window === "undefined" || originalFetch) return;
  originalFetch = window.fetch.bind(window);
  const base = originalFetch;

  window.fetch = function dcFetch(input: RequestInfo | URL, init?: RequestInit) {
    try {
      if (input instanceof Request) return base(input, init);
      const url = new URL(String(input), window.location.href);
      const method = String(init?.method || "GET").toUpperCase();
      if (url.origin !== window.location.origin) return base(input, init);
      if (method !== "GET" && method !== "HEAD") {
        entries.clear();
        const pending = base(input, init);
        pending.finally(() => entries.clear()).catch(() => {});
        return pending;
      }
      if (method !== "GET" || !eligibleGet(url)) return base(input, init);

      const auth = headerValue(init?.headers, "Authorization");
      if (auth) lastAuth = auth;
      learn(url, Boolean(auth));

      const key = `${url.pathname}${url.search}|${auth}`;
      const now = Date.now();
      let entry = entries.get(key);
      if (reusable(entry, now)) {
        entry!.warm = false;
      } else {
        const { signal: _signal, ...rest } = init || {};
        entry = startShared(key, url.toString(), rest, false);
      }
      return withAbort(entry!.promise, init?.signal).then(toResponse);
    } catch {
      return base(input, init);
    }
  } as typeof fetch;

  // Another tab signed in or out: drop everything this tab fetched.
  window.addEventListener("storage", () => entries.clear());
}

/** Fetch ahead the data a route is known to load, for a link the user is about to open. */
export function warmRouteData(href: string) {
  if (!originalFetch) return;
  let target: URL;
  try {
    target = new URL(href, window.location.href);
  } catch {
    return;
  }
  if (target.origin !== window.location.origin) return;
  const templates = readLearned()[target.pathname] || [];
  const now = Date.now();
  for (const stored of templates) {
    const needsAuth = stored.startsWith("A|");
    if (needsAuth && !lastAuth) continue;
    let missing = false;
    const path = stored.slice(2).replace(/\{([^}]+)\}/g, (_, name: string) => {
      const value = target.searchParams.get(name);
      if (!value) missing = true;
      return encodeURIComponent(value || "");
    });
    if (missing) continue;
    const url = new URL(path, window.location.origin);
    if (!eligibleGet(url)) continue;
    const auth = needsAuth ? lastAuth : "";
    const key = `${url.pathname}${url.search}|${auth}`;
    if (reusable(entries.get(key), now)) continue;
    const entry = startShared(
      key,
      url.toString(),
      {
        cache: "no-store",
        credentials: "include",
        headers: auth ? { Authorization: auth } : undefined,
      },
      true,
    );
    entry.promise.catch(() => {});
  }
}
