// Who is making this request? Answered from the shared poietic session
// cookie, verified against the public key of the auth server AUTH_ORIGIN names
// (auth.poietic.tech by default). This Worker holds
// no auth secret and can't mint tokens; see @poietic-tech/auth.

import {
  AUD_PUBLIC,
  AUTH_ORIGIN,
  SESSION_COOKIE,
  authEndpoints,
  parseCookies,
  verifyIdentityToken,
} from "@poietic-tech/auth";

export interface Caller {
  sub: string;
  name: string;
}

interface AuthEnv {
  /** Local development only: see isDevBypass. Never set in production. */
  DEV_AUTH_BYPASS?: string;
  /** The auth server whose tokens are accepted (wrangler.jsonc `vars`). */
  AUTH_ORIGIN?: string;
}

let cached: { setting: string | undefined; endpoints: ReturnType<typeof authEndpoints> } | null = null;

/**
 * The auth server this Worker trusts: AUTH_ORIGIN, canonical, or
 * auth.poietic.tech when unset. A value that isn't an https origin (or http on
 * localhost) throws, naming the setting.
 */
export function authServer(env: Pick<AuthEnv, "AUTH_ORIGIN">): ReturnType<typeof authEndpoints> {
  if (cached && cached.setting === env.AUTH_ORIGIN) return cached.endpoints;
  let endpoints;
  try {
    endpoints = authEndpoints(env.AUTH_ORIGIN || AUTH_ORIGIN);
  } catch (err) {
    throw new Error(`meetings: AUTH_ORIGIN: ${(err as Error).message}`, { cause: err });
  }
  cached = { setting: env.AUTH_ORIGIN, endpoints };
  return endpoints;
}

// The .poietic.tech cookie can't exist on localhost, so local dev needs a way
// to create rooms. Requiring BOTH the var and a localhost hostname means a
// stray production var can't open the gate on the real domain.
function isDevBypass(request: Request, env: AuthEnv): boolean {
  const host = new URL(request.url).hostname;
  return env.DEV_AUTH_BYPASS === "1" && (host === "localhost" || host === "127.0.0.1");
}

export async function authenticate(
  request: Request,
  env: AuthEnv,
  fetchImpl?: typeof fetch,
): Promise<Caller | null> {
  if (isDevBypass(request, env)) return { sub: "dev", name: "Local dev" };
  const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE];
  if (!token) return null;
  const { issuer, jwksUrl } = authServer(env);
  const claims = await verifyIdentityToken(token, jwksUrl, {
    issuer,
    audience: AUD_PUBLIC,
    fetchImpl,
  });
  return claims ? { sub: claims.sub, name: claims.name } : null;
}
