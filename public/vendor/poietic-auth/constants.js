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
/** The shared parent-domain cookie carries PUBLIC-tier tokens only. */
export const AUD_PUBLIC = "poietic:public";
export const SESSION_COOKIE = "__Secure-poietic-session";
/** Longest name any service will print, in code points. */
export const NAME_MAX = 40;
