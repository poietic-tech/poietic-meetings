import { fetchWithSession, keepSessionAlive, whoAmI as askAuth } from "/vendor/poietic-auth/browser.js";
import { AUTH_ORIGIN } from "/vendor/poietic-auth/constants.js";

/** An element the page's HTML always has. */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
// Local `wrangler dev` can't see the .poietic.tech cookie; the Worker's
// DEV_AUTH_BYPASS lets localhost create rooms without it.
const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);

// The auth server the Worker trusts (its AUTH_ORIGIN), from the meta tag it
// adds to this page; auth.poietic.tech if the tag is missing.
function authOrigin(): string {
  const meta = document.querySelector('meta[name="poietic-auth-origin"]')?.getAttribute("content");
  try {
    return new URL(meta || AUTH_ORIGIN).origin;
  } catch {
    return AUTH_ORIGIN;
  }
}
const AUTH = authOrigin();
const session = { authOrigin: AUTH };

function show(state: "in" | "out", name = ""): void {
  $("loading").hidden = true;
  $("signed-out").hidden = state !== "out";
  $("signed-in").hidden = state !== "in";
  $("who").textContent = name;
}

// /me says who this is, and renews the 10-minute session cookie while the
// auth.poietic.tech session lasts (@poietic-tech/auth/browser, vendored).
async function whoAmI(): Promise<{ authenticated: boolean; shownAs?: string }> {
  if (isLocal) return { authenticated: true, shownAs: "Local dev" };
  const me = await askAuth(session);
  return me.authenticated ? { authenticated: true, shownAs: me.user?.shownAs } : { authenticated: false };
}

async function createRoom(): Promise<void> {
  // A lobby left open can outlive the cookie: a 401 renews it and tries once more.
  const res = await fetchWithSession("/rooms", { method: "POST" }, session);
  if (res.status === 401) return show("out");
  if (!res.ok) throw new Error(`Couldn't create a room (${res.status})`);
  const { url } = (await res.json()) as { url: string };
  location.href = url;
}

const back = encodeURIComponent(location.href);
for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-provider]")) {
  a.href = `${AUTH}/login/${a.dataset.provider}?redirect=${back}&reuse_session=1`;
}
$<HTMLAnchorElement>("signout").href = `${AUTH}/logout?redirect=${back}`;

const button = $<HTMLButtonElement>("create");
button.onclick = async () => {
  button.disabled = true;
  $("error").textContent = "";
  try {
    await createRoom();
  } catch (err) {
    $("error").textContent = (err as Error).message;
    button.disabled = false;
  }
};

const me = await whoAmI();
if (me.authenticated) {
  show("in", me.shownAs ?? "you");
  // Every five minutes, and at once when the tab is shown again or the
  // network returns, so "New meeting" works after the laptop slept.
  if (!isLocal) keepSessionAlive(session);
} else show("out");
