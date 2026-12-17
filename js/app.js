import { firebaseConfig } from "./config.js";
import { joinRoom } from "./room.js";
import { Syncer } from "./sync.js";
import { positionAt, hasAdHold } from "./timeline.js";
import { createPlayer, parseVideoId, search, setCaptions } from "./youtube.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

let room, player, syncer, state = null;
// Add ?debug to the address to see what the site is doing.
let lastWrite = "none yet", lastError = "none";
const noteError = (e) => { lastError = String(e?.message || e); };
window.addEventListener("error", (e) => noteError(e.message));
window.addEventListener("unhandledrejection", (e) => noteError(e.reason));
if (new URLSearchParams(location.search).has("debug")) {
  const box = document.body.appendChild(document.createElement("pre"));
  box.style.cssText = "position:fixed;left:8px;top:8px;z-index:99;margin:0;padding:8px;background:#000d;color:#7f7;font-size:12px;white-space:pre-wrap;max-width:90vw;pointer-events:none";
  setInterval(() => {
    box.textContent = [
      "DEBUG v4",
      "database connected: " + online,
      "joined room: " + Boolean(room),
      "last video save: " + lastWrite,
      "video in room: " + (state?.videoId || "none"),
      "player state: " + (player?.getPlayerState?.() ?? "not ready"),
      "video length: " + (player?.getDuration?.() ?? "unknown"),
      "player time: " + (player?.getCurrentTime?.()?.toFixed(1) ?? "?"),
      "room time: " + (state && room ? positionAt(state, room.now()).toFixed(1) : "?"),
      "status: " + $("status").textContent,
      "last error: " + lastError,
    ].join("\n");
  }, 500);
}
let dragging = false;
let adShown = false;
let captionsOn = false;
let captionedVideo = "";   // the video we last applied the caption choice to
let online = false;
const OFFLINE = "Can't reach the database. Check that Realtime Database is created and databaseURL in js/config.js matches it.";

const roomFromHash = () => new URLSearchParams(location.hash.slice(1)).get("room") || "";
const clean = (code) => code.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
const newCode = () => [...crypto.getRandomValues(new Uint8Array(10))]
  .map((n) => "abcdefghjkmnpqrstuvwxyz23456789"[n % 31]).join("");

$("nameInput").value = store.get("name") || "";
$("roomInput").value = clean(roomFromHash());
window.addEventListener("hashchange", () => location.reload());
if (firebaseConfig.apiKey.startsWith("PASTE")) {
  $("lobbyError").textContent = "Setup needed: add your Firebase settings to js/config.js (see README.md).";
  $("joinBtn").disabled = true;
}

$("joinForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("nameInput").value.trim().slice(0, 24);
  if (!name) return;
  const code = clean($("roomInput").value) || newCode();
  store.set("name", name);
  history.replaceState(null, "", "#room=" + code);
  $("joinBtn").disabled = true;
  try {
    await enter(code, name);
  } catch (err) {
    $("lobby").hidden = false;
    $("room").hidden = true;
    $("joinBtn").disabled = false;
    $("lobbyError").textContent = "Could not join: " + err.message;
  }
});

function setStatus(text) { $("status").textContent = text; }
const fail = (err) => { console.error(err); noteError(err); setStatus("Connection problem: " + err.message); };

async function enter(code, name) {
  $("lobby").hidden = true;
  $("room").hidden = false;
  setStatus("Loading player…");

  const onBlocked = () => { if (syncer) syncer.blocked = true; $("startBtn").hidden = false; };
  let videoError = "";
  captionsOn = store.get("captions") === "on";
  showCaptionLabel();
  player = await createPlayer("player", {
    onBlocked,
    // the list of caption languages can arrive late, so apply the choice again
    onCaptionsReady: () => { if (player) setCaptions(player, captionsOn); },
    onError: (errorCode) => {
      if (syncer) syncer.blocked = true;   // don't make the room wait for a broken video
      videoError = [101, 150].includes(errorCode)
        ? "This video's owner doesn't allow it to play here. Pick another."
        : `YouTube could not play this video (error ${errorCode}).`;
    },
  });
  player.setVolume(Number($("volume").value));

  room = await joinRoom(code, name, {
    onState: (s) => { state = s; syncer ? syncer.setState(s) : null; render(); },
    onMembers: (list) => {
      $("members").textContent = `${list.length} watching: ${list.map((m) => m.name).join(", ")}`;
    },
    onMessage: addMessage,
    onConnection: (up) => {
      online = up;
      if (up && $("status").textContent === OFFLINE) setStatus("Connected.");
      if (syncer) { syncer.connected = up; render(); }
    },
    onError: fail,
  });

  syncer = new Syncer({
    player, memberId: room.memberId, now: room.now,
    acquireHold: room.acquireHold, releaseHold: room.releaseHold, setAd: room.setAd, onBlocked,
    onStatus: (t) => {
      if (player.getPlayerState() === 1) { $("startBtn").hidden = true; videoError = ""; }
      setStatus(videoError || t);
    },
  });
  syncer.connected = online;
  syncer.setState(state);
  render();
  setInterval(render, 250);
  setStatus(state?.videoId ? "Syncing…" : "You're in. Invite friends with the link.");
  setTimeout(() => { if (!online) setStatus(OFFLINE); }, 6000);
}

function render() {
  const has = Boolean(state?.videoId);
  // Every new video starts with YouTube's own defaults, so re-apply once it plays.
  if (has && state.videoId !== captionedVideo && player?.getPlayerState?.() === 1) {
    captionedVideo = state.videoId;
    setCaptions(player, captionsOn);
  }
  const usable = has && syncer?.connected;
  $("empty").hidden = has;
  for (const id of ["playBtn", "backBtn", "fwdBtn", "seek"]) $(id).disabled = !usable;
  $("playBtn").textContent = !state?.playing ? "Play" : hasAdHold(state) ? "Resume anyway" : "Pause";
  const myAd = Boolean(state?.holds?.[`${room?.memberId}-ad`]);
  $("waitBtn").disabled = !usable;
  $("waitBtn").textContent = myAd ? "Ad done" : "I have an ad";
  if (myAd !== adShown) { adShown = myAd; setUnlocked(myAd); }   // so "Skip" is clickable
  if (!has || !room) return;
  const duration = player.getDuration() || 0;
  const at = duration ? Math.min(positionAt(state, room.now()), duration) : positionAt(state, room.now());
  $("seek").max = duration;
  if (!dragging) $("seek").value = at;
  $("time").textContent = `${clock(dragging ? $("seek").value : at)} / ${clock(duration)}`;
}

function clock(total) {
  const s = Math.floor(total), h = Math.floor(s / 3600);
  const mmss = `${h ? String(Math.floor(s / 60) % 60).padStart(2, "0") : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return h ? `${h}:${mmss}` : mmss;
}

// ---- Shared controls (affect everyone) ----
function togglePlay() {
  if (!state?.videoId || !syncer?.connected) return;
  const ended = positionAt(state, room.now()) >= (player.getDuration() || Infinity) - 0.3;
  if (ended) { room.seek(0); room.setPlaying(true); }
  else if (state.playing && hasAdHold(state)) room.resumeAnyway();
  else room.setPlaying(!state.playing);
}
const jump = (delta) => room.seek(Math.min(positionAt(state, room.now()) + delta, player.getDuration() || Infinity));
$("playBtn").onclick = togglePlay;
$("backBtn").onclick = () => jump(-10);
$("fwdBtn").onclick = () => jump(10);
$("seek").oninput = () => { dragging = true; };
$("seek").onchange = () => { dragging = false; room.seek(Number($("seek").value)); };

document.addEventListener("keydown", (e) => {
  if ($("room").hidden || e.repeat || e.target.closest("input, button")) return;
  if (e.code === "Space" || e.key === "k") { e.preventDefault(); togglePlay(); }
  if (e.key === "f") toggleFull();
});

// ---- Personal controls ----
$("volume").oninput = () => { player.unMute(); player.setVolume(Number($("volume").value)); $("muteBtn").textContent = "Mute"; };
$("muteBtn").onclick = () => {
  const muted = player.isMuted();
  muted ? player.unMute() : player.mute();
  $("muteBtn").textContent = muted ? "Mute" : "Unmute";
};
$("startBtn").onclick = () => { syncer.blocked = false; player.playVideo(); $("startBtn").hidden = true; };
function showCaptionLabel() {
  $("ccBtn").textContent = captionsOn ? "Captions: on" : "Captions: off";
  $("ccBtn").setAttribute("aria-pressed", String(captionsOn));
}
$("ccBtn").onclick = () => {
  captionsOn = !captionsOn;
  store.set("captions", captionsOn ? "on" : "off");
  showCaptionLabel();
  if (player) setCaptions(player, captionsOn);
};
function setUnlocked(open) {
  document.querySelector(".screen").classList.toggle("unlocked", open);
  $("adBtn").textContent = open ? "Lock video" : "Unlock video";
}
$("adBtn").onclick = () => setUnlocked(!document.querySelector(".screen").classList.contains("unlocked"));
$("waitBtn").onclick = () => room.setAd(!state?.holds?.[`${room.memberId}-ad`]);
$("chatBtn").onclick = () => {
  const hidden = $("stage").classList.toggle("no-chat");
  $("chatBtn").textContent = hidden ? "Show chat" : "Hide chat";
};

function toggleFull() {
  const stage = $("stage");
  if (document.fullscreenElement) return document.exitFullscreen();
  if (stage.classList.contains("theater")) stage.classList.remove("theater");
  else if (stage.requestFullscreen) return stage.requestFullscreen().catch(() => stage.classList.add("theater"));
  else stage.classList.add("theater"); // iPhone has no element full screen
  syncFullLabel();
}
const syncFullLabel = () => {
  const full = document.fullscreenElement || $("stage").classList.contains("theater");
  $("fullBtn").textContent = full ? "Exit full screen" : "Full screen";
};
document.addEventListener("fullscreenchange", syncFullLabel);
$("fullBtn").onclick = toggleFull;

$("copyBtn").onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $("copyBtn").textContent = "Copied!";
  } catch {
    prompt("Copy this link:", location.href);
  }
  setTimeout(() => { $("copyBtn").textContent = "Copy invite link"; }, 2000);
};

// ---- Search ----
function pick(id, title) {
  $("results").hidden = true;
  $("searchInput").value = "";
  setStatus(online ? "Loading video…" : OFFLINE);
  lastWrite = "sending " + id;
  room.loadVideo(id, title).then((r) => {
    lastWrite = r?.committed ? "saved " + id : "failed";
  });
}

$("searchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("searchInput").value.trim();
  if (!text || !room) return;
  const id = parseVideoId(text);
  if (id) return pick(id, "Shared link");
  const box = $("results");
  box.hidden = false;
  box.replaceChildren(el("p", { textContent: "Searching…" }));
  try {
    const items = await search(text);
    box.replaceChildren(...(items.length ? items.map((v) =>
      el("button", { type: "button", onclick: () => pick(v.id, v.title) },
        el("img", { src: v.thumb, alt: "" }),
        el("span", {}, v.title, el("small", { textContent: v.channel }))))
      : [el("p", { textContent: "No videos found." })]));
  } catch (err) {
    box.replaceChildren(el("p", { textContent: err.message }));
  }
});
document.addEventListener("click", (e) => { if (!e.target.closest("header")) $("results").hidden = true; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("results").hidden = true; });

// ---- Chat ----
function addMessage(m) {
  const list = $("messages");
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const hue = [...m.uid].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 0);
  const who = el("b", { textContent: m.name });
  who.style.color = `hsl(${hue} 80% 72%)`;
  list.append(el("li", {}, who, m.text));
  while (list.children.length > 200) list.firstChild.remove();
  if (atBottom) list.scrollTop = list.scrollHeight;
}
$("chatForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("chatInput").value.trim();
  if (!text || !room) return;
  room.send(text);
  $("chatInput").value = "";
});
