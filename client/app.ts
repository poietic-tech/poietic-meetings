import { openSignaling, type Drop, type Identity, type Signaling } from "./signaling.js";
import { MeshCall, type MediaState, type MeshEvents } from "./mesh.js";

const MAX_PEOPLE = 6; // matches MAX_PEERS in src/room.ts
const NAME_KEY = "meetings-name";
const MAX_MESSAGES = 200; // older chat lines are dropped, so a flood can't grow the page forever

/** An element the page's HTML always has. */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const grid = $("grid");
const statusEl = $("status");
const messages = $("messages");
const chatForm = $<HTMLFormElement>("chat-form");
const chatInput = $<HTMLInputElement>("chat-input");
const chatButton = chatForm.querySelector("button")!;
const micButton = $<HTMLButtonElement>("mic");
const camButton = $<HTMLButtonElement>("cam");
const shareButton = $<HTMLButtonElement>("share");

const roomId = location.pathname.split("/").pop() ?? "";
if (!/^[0-9a-f-]{36}$/.test(roomId)) location.replace("/");
// Add ?relay=1 to force all media through TURN (for testing TURN setup).
const forceRelay = new URLSearchParams(location.search).has("relay");

const names = new Map<string, string>(); // peer id -> name
const tiles = new Map<string, HTMLElement>(); // peer id ("self" for us) -> tile element
let signaling: Signaling | undefined;
let call: MeshCall | undefined;
let localStream: MediaStream | undefined;
let screen: MediaStream | null = null; // the shared screen's stream, while sharing
let ended = false;
let me: Identity | null = null; // { id, token } from the server's welcome; used to resume after a drop
let joinedAt = 0;
let reconnecting = false;
let lastDrop: (Drop & { inCallMs: number }) | null = null; // details of the latest drop, resent on reconnect in case the first report was lost

/** Tell the server something went wrong, for Workers Logs. Best effort. */
function report(event: string, fields: object = {}): void {
  const body = JSON.stringify({ event, room: roomId, peer: me?.id, peers: names.size, ...fields });
  fetch("/report", { method: "POST", body, keepalive: true }).catch(() => {});
}

const setStatus = (text: string) => (statusEl.textContent = text);

function addMessage(text: string, { from, cls }: { from?: string; cls?: string } = {}): void {
  const li = document.createElement("li");
  if (cls) li.className = cls;
  if (from) {
    const who = document.createElement("strong");
    who.textContent = from;
    li.append(who, " ");
  }
  li.append(text);
  messages.append(li);
  while (messages.childElementCount > MAX_MESSAGES) messages.firstElementChild?.remove();
  messages.scrollTop = messages.scrollHeight;
}

// --- Video tiles ---
function initials(name: string): string {
  return name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase() || "?";
}

/** One of the elements #tile-template gives every tile. */
const part = (tile: HTMLElement, selector: string) => tile.querySelector<HTMLElement>(selector)!;
const videoOf = (tile: HTMLElement) => tile.querySelector("video")!;

function addTile(id: string, name: string): HTMLElement {
  const tile = $<HTMLTemplateElement>("tile-template").content.firstElementChild!.cloneNode(true) as HTMLElement;
  tile.dataset.id = id;
  part(tile, ".name").textContent = id === "self" ? `${name} (you)` : name;
  part(tile, ".avatar").textContent = initials(name);
  if (id === "self") {
    tile.classList.add("self");
    videoOf(tile).muted = true;
  }
  tiles.set(id, tile);
  grid.append(tile);
  updateLayout();
  return tile;
}

function removeTile(id: string): void {
  tiles.get(id)?.remove();
  tiles.delete(id);
  updateLayout();
}

function setTileState(id: string, state: MeshEvents["state"]["state"]): void {
  const label = { connecting: "Connecting…", failed: "Couldn't connect", connected: "" }[state];
  const tile = tiles.get(id);
  if (!tile) return;
  part(tile, ".state").textContent = label;
  tile.classList.toggle("failed", state === "failed");
}

function setTileMedia(id: string, { mic, cam, screen }: MediaState): void {
  const tile = tiles.get(id);
  if (!tile) return;
  part(tile, ".muted").hidden = mic;
  tile.classList.toggle("cam-off", !cam);
  tile.classList.toggle("screen", screen); // shown whole, not cropped or mirrored
}

/** What we're sending, for our tile and for everyone else's. A shared screen counts as video. */
function sendMediaState(): void {
  const media = {
    mic: localStream?.getAudioTracks()[0]?.enabled ?? false,
    cam: screen ? true : (localStream?.getVideoTracks()[0]?.enabled ?? false),
    screen: screen !== null,
  };
  setTileMedia("self", media);
  call?.setMediaState(media);
}

function updateLayout(): void {
  grid.dataset.count = String(tiles.size);
  const others = tiles.size - (tiles.has("self") ? 1 : 0);
  $("count").textContent = `${tiles.size} of ${MAX_PEOPLE}`;
  if (!ended && !reconnecting && call) setStatus(others === 0 ? "Waiting for others… Share the link!" : "");
}

function setChatEnabled(open: number): void {
  chatInput.disabled = chatButton.disabled = open === 0;
  chatInput.placeholder = open === 0 ? "Waiting for others…" : "Say something…";
}

function end(text: string): void {
  ended = true;
  setStatus(text);
  // We're out of the room: stop the camera and mic, and drop any calls.
  call?.leave();
  stopTracks();
}

function stopTracks(): void {
  localStream?.getTracks().forEach((t) => t.stop());
  screen?.getTracks().forEach((t) => {
    t.onended = null;
    t.stop();
  });
}

// --- Join flow ---
function defaultName(): string {
  try {
    const saved = localStorage.getItem(NAME_KEY);
    if (saved) return saved;
  } catch {}
  return `Guest ${Math.floor(1000 + Math.random() * 9000)}`;
}

function askName(): Promise<string> {
  const dialog = $<HTMLDialogElement>("join-dialog");
  const input = $<HTMLInputElement>("name-input");
  const again = $("join-again");
  input.value = defaultName();
  return new Promise((resolve) => {
    let named = false;
    $("join-form").onsubmit = () => {
      named = true;
      const name = input.value.trim().slice(0, 32) || "Guest";
      try {
        localStorage.setItem(NAME_KEY, name);
      } catch {}
      resolve(name);
    };
    // Esc or Android back can close the dialog no matter what we do
    // (browsers ignore preventDefault without a user gesture), so don't
    // strand the page: offer a button to open it again.
    dialog.onclose = () => {
      if (named) return;
      setStatus("Pick a name to join.");
      again.hidden = false;
    };
    again.onclick = () => {
      again.hidden = true;
      setStatus("");
      dialog.showModal();
      input.select();
    };
    dialog.showModal();
    input.select();
  });
}

/** Camera and mic if we can; otherwise whichever works; otherwise just watch and chat. */
async function getMedia(): Promise<MediaStream> {
  const video = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };
  for (const constraints of [{ video, audio: true }, { audio: true }, { video }]) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      console.warn("getUserMedia", Object.keys(constraints).join("+"), (err as Error).name);
    }
  }
  return new MediaStream();
}

function wireCall(mesh: MeshCall): void {
  const on = <K extends keyof MeshEvents>(type: K, listener: (detail: MeshEvents[K]) => void) =>
    mesh.addEventListener(type, (e) => listener((e as CustomEvent<MeshEvents[K]>).detail));

  on("peer-joined", ({ id, name }) => {
    names.set(id, name);
    addTile(id, name);
    addMessage(`${name} joined`, { cls: "sys" });
  });
  on("peer-left", ({ id }) => {
    if (names.has(id) && !ended) addMessage(`${names.get(id)} left`, { cls: "sys" });
    names.delete(id);
    removeTile(id);
  });
  on("stream", ({ id, stream }) => {
    const video = tiles.get(id)?.querySelector("video");
    if (video && video.srcObject !== stream) video.srcObject = stream;
  });
  on("state", (change) => {
    setTileState(change.id, change.state);
    if (change.state === "failed") report("peer-failed", { remote: change.id, ...change.diag });
  });
  on("media", ({ id, ...media }) => setTileMedia(id, media));
  on("chat", ({ id, text }) => addMessage(text, { from: names.get(id) ?? "?" }));
  on("channels", ({ open }) => setChatEnabled(open));
}

async function start(): Promise<void> {
  const name = await askName();
  setStatus("Starting camera…");
  localStream = await getMedia();
  if (!localStream.getVideoTracks().length) Object.assign(camButton, { disabled: true, textContent: "No camera" });
  if (!localStream.getAudioTracks().length) Object.assign(micButton, { disabled: true, textContent: "No mic" });

  videoOf(addTile("self", name)).srcObject = localStream;

  // ICE servers (including TURN) arrive with the room's welcome.
  const mesh = new MeshCall({ forceRelay, sendSignal: (msg) => signaling?.send(msg) });
  call = mesh;
  mesh.start(localStream);
  sendMediaState();
  wireCall(mesh);
  // Phone browsers can't share a screen.
  shareButton.hidden = !navigator.mediaDevices?.getDisplayMedia;

  signaling = openSignaling(roomId, {
    onOpen: () => {
      if (!reconnecting) setStatus("Joining…");
      signaling?.send({ type: "join", name, resume: me ?? undefined });
    },
    onMessage: (msg) => {
      if (msg.type === "full") {
        if (reconnecting) return; // temporary while we're coming back; signaling retries
        return end(`This room is full (${MAX_PEOPLE} people max).`);
      }
      if (msg.type === "not-found") return end("This room doesn't exist or has expired.");
      if (msg.type === "welcome") {
        me = { id: msg.id, token: msg.token };
        joinedAt ||= Date.now();
        const outage = signaling?.recovered();
        if (outage) report("reconnected", { ...lastDrop, ...outage, resumed: msg.resumed });
        lastDrop = null;
        reconnecting = false;
        updateLayout();
      }
      mesh.handleSignal(msg);
    },
    onDrop: ({ code, wasClean, online, visible }) => {
      reconnecting = true;
      setStatus("Reconnecting to the room… (video continues)");
      lastDrop = { code, wasClean, online, visible, inCallMs: joinedAt ? Date.now() - joinedAt : 0 };
      report("ws-close", lastDrop); // may not arrive if the server is what went away
    },
    onGiveUp: ({ downMs, attempts }) => {
      report("gave-up", { ...lastDrop, downMs, attempts });
      end("Lost the connection to the room. Reload to rejoin.");
    },
  });
}

// --- Controls ---
function toggle(button: HTMLButtonElement, kind: "audio" | "video", onLabel: string, offLabel: string): void {
  const tracks = localStream?.getTracks().filter((t) => t.kind === kind) ?? [];
  const enabled = !tracks[0]?.enabled;
  tracks.forEach((t) => (t.enabled = enabled));
  button.textContent = enabled ? onLabel : offLabel;
  button.classList.toggle("off", !enabled);
  sendMediaState();
}

// Sharing swaps the screen in for the camera on every connection.
async function startSharing(): Promise<void> {
  shareButton.disabled = true;
  let display: MediaStream;
  try {
    display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 15 } }, audio: false });
  } catch (err) {
    const { name } = err as Error;
    if (name !== "NotAllowedError") console.warn("getDisplayMedia", name); // NotAllowedError: they cancelled
    return;
  } finally {
    shareButton.disabled = false;
  }
  const track = display.getVideoTracks()[0];
  if (ended || !track) return display.getTracks().forEach((t) => t.stop());
  screen = display;
  track.contentHint = "detail"; // sharp text over smooth motion
  track.onended = stopSharing; // the browser's own "Stop sharing"
  call?.setVideoTrack(track);
  showOwnVideo(display);
  shareButton.textContent = "Stop sharing";
  shareButton.classList.add("primary");
  camButton.disabled = true;
  sendMediaState();
}

function stopSharing(): void {
  if (!screen) return;
  screen.getTracks().forEach((t) => {
    t.onended = null;
    t.stop();
  });
  screen = null;
  const camera = localStream?.getVideoTracks()[0] ?? null;
  call?.setVideoTrack(camera);
  showOwnVideo(localStream);
  shareButton.textContent = "Share screen";
  shareButton.classList.remove("primary");
  camButton.disabled = !camera;
  sendMediaState();
}

function showOwnVideo(stream: MediaStream | undefined): void {
  const tile = tiles.get("self");
  if (tile) videoOf(tile).srcObject = stream ?? null;
}

micButton.onclick = () => toggle(micButton, "audio", "Mic on", "Mic off");
camButton.onclick = () => toggle(camButton, "video", "Cam on", "Cam off");
shareButton.onclick = () => (screen ? stopSharing() : startSharing());
const copyButton = $<HTMLButtonElement>("copy");
copyButton.onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.origin + location.pathname);
    copyButton.textContent = "Copied!";
  } catch {
    copyButton.textContent = "Couldn't copy";
  }
  setTimeout(() => (copyButton.textContent = "Copy link"), 1500);
};
$("leave").onclick = async () => {
  ended = true;
  call?.leave();
  stopTracks();
  await signaling?.close(me ?? undefined); // says goodbye even mid-reconnect
  location.href = "/";
};

chatForm.onsubmit = (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text || !call) return;
  if (call.sendChat(text) > 0) {
    addMessage(text, { from: "You", cls: "me" });
    chatInput.value = "";
  }
};

start();
