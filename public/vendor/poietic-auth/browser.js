/**
 * Keeping a poietic.tech session alive in the browser.
 *
 * The shared cookie (`__Secure-poietic-session`, Domain=.poietic.tech) holds a
 * ten-minute identity token. auth.poietic.tech/me re-sets it for as long as
 * the auth session behind it is live, so a page that stays open must ask /me
 * before the token lapses, and must ask again when a call meets a lapsed one:
 * timers stop while the computer sleeps or the browser freezes the tab, so the
 * interval alone is never enough.
 *
 * Each site used to hand-roll this, three different ways; this is the one way.
 * No dependencies beyond `fetch`, and nothing runs at import.
 */
import { AUTH_ORIGIN } from "./constants.js";
const NOBODY = { authenticated: false };
const DEFAULT_INTERVAL_MS = 5 * 60_000;
function originOf(authOrigin) {
    return new URL(authOrigin ?? AUTH_ORIGIN).origin;
}
const asking = new Map();
/**
 * Ask /me who this is, renewing the shared token if it has lapsed and the auth
 * session is still good. Concurrent callers share one request; a call after it
 * settles asks again. Never throws: an unreachable server, a bad answer or a
 * bad `authOrigin` all read as `{ authenticated: false }`.
 */
export function whoAmI(options = {}) {
    let origin;
    try {
        origin = originOf(options.authOrigin);
    }
    catch {
        return Promise.resolve(NOBODY);
    }
    let pending = asking.get(origin);
    if (!pending) {
        pending = ask(origin, options.fetch).finally(() => asking.delete(origin));
        asking.set(origin, pending);
    }
    return pending;
}
async function ask(origin, fetchImpl) {
    try {
        const f = fetchImpl ?? globalThis.fetch.bind(globalThis);
        const res = await f(`${origin}/me`, { credentials: "include", mode: "cors", cache: "no-store" });
        if (!res.ok)
            return NOBODY;
        const body = (await res.json());
        return body?.authenticated === true && body.user && typeof body.user === "object"
            ? { authenticated: true, user: body.user }
            : NOBODY;
    }
    catch {
        return NOBODY;
    }
}
/**
 * Renew the shared token now. True when /me answered signed in (the cookie is
 * good for another ten minutes); false when signed out, the auth session has
 * ended, or the server can't be reached. Single-flight, never throws.
 */
export async function renewSession(options = {}) {
    return (await whoAmI(options)).authenticated;
}
/**
 * `fetch`, but a 401 renews the session and retries the request once. The
 * retry happens only when the renewal succeeded; otherwise the 401 is returned
 * as it is, and the session really is over.
 *
 * A `Request` is cloned before the first attempt so its body can be sent
 * twice. A `ReadableStream` body in `init` can't be replayed: send those with
 * plain `fetch`.
 */
export async function fetchWithSession(input, init, options = {}) {
    const f = options.fetch ?? globalThis.fetch.bind(globalThis);
    const again = typeof Request !== "undefined" && input instanceof Request ? input.clone() : input;
    const res = await f(input, init);
    if (res.status !== 401 || !(await renewSession(options)))
        return res;
    return f(again, init);
}
const keeping = new Map();
/**
 * Keep the session alive while the page is open: renew every `intervalMs`, and
 * at once when the tab is shown again or the network comes back, the first
 * moments a page that slept can notice. Calls that still meet a lapsed token
 * should go through `fetchWithSession`.
 *
 * One keep-alive per auth origin per page: a second call returns the first
 * one's stop function without starting another. Stopping it lets a later call
 * start afresh. Outside a browser it only sets the interval.
 */
export function keepSessionAlive(options = {}) {
    const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
        throw new RangeError("keepSessionAlive: intervalMs must be a positive number of milliseconds");
    }
    const origin = originOf(options.authOrigin);
    const running = keeping.get(origin);
    if (running)
        return running;
    const renew = () => void renewSession(options);
    const onVisible = () => {
        if (document.visibilityState === "visible")
            renew();
    };
    const timer = setInterval(renew, intervalMs);
    const doc = typeof document !== "undefined" ? document : undefined;
    const win = typeof window !== "undefined" ? window : undefined;
    doc?.addEventListener("visibilitychange", onVisible);
    win?.addEventListener("online", renew);
    const stop = () => {
        if (keeping.get(origin) !== stop)
            return;
        keeping.delete(origin);
        clearInterval(timer);
        doc?.removeEventListener("visibilitychange", onVisible);
        win?.removeEventListener("online", renew);
    };
    keeping.set(origin, stop);
    return stop;
}
