/**
 * The names both sides of the identity boundary must agree on.
 *
 * The auth service issues tokens under these; every other service verifies
 * them against the same values. They used to be spelled separately in each
 * workspace, where a rename in one compiled cleanly in the other and would
 * have made every visitor silently anonymous.
 */
export const ROOT_DOMAIN = "poietic.tech";
export const AUTH_ORIGIN = "https://auth.poietic.tech";
export const ISSUER = AUTH_ORIGIN;
export const JWKS_URL = `${AUTH_ORIGIN}/.well-known/jwks.json`;
/**
 * The issuer and key address of the auth server at `origin`, for a service
 * configured to trust one other than auth.poietic.tech (a self-hosted stack,
 * say). Accepts any spelling a URL allows (`HTTPS://Auth.Example.com:443/`)
 * and uses its canonical origin, which is what that server puts in `iss`.
 * Throws unless `origin` is an https origin with no path; `http://localhost`
 * is allowed for local development.
 */
export function authEndpoints(origin) {
    let url;
    try {
        url = new URL(origin.trim());
    }
    catch {
        throw new TypeError(`Not an auth server origin: ${JSON.stringify(origin)}`);
    }
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
        throw new TypeError(`An auth server origin is https with no path: ${JSON.stringify(origin)}`);
    }
    return { origin: url.origin, issuer: url.origin, jwksUrl: `${url.origin}/.well-known/jwks.json` };
}
/** The shared parent-domain cookie carries PUBLIC-tier tokens only. */
export const AUD_PUBLIC = "poietic:public";
export const SESSION_COOKIE = "__Secure-poietic-session";
/** Longest name any service will print, in code points. */
export const NAME_MAX = 40;
