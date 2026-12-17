import { youtubeApiKey } from "./config.js";

export function createPlayer(elementId, { onBlocked, onError, onCaptionsReady }) {
  return new Promise((resolve, reject) => {
    const make = () => {
      const player = new window.YT.Player(elementId, {
        width: "100%",
        height: "100%",
        playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, fs: 0, origin: location.origin },
        events: {
          onReady: () => resolve(player),
          onApiChange: () => onCaptionsReady?.(),
          onAutoplayBlocked: onBlocked,
          onError: (e) => onError(e.data),
        },
      });
    };
    if (window.YT?.Player) return make();
    window.onYouTubeIframeAPIReady = make;
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => reject(new Error("Could not load YouTube. Check ad or script blockers."));
    document.head.append(script);
  });
}

// Captions belong to this viewer's player only. YouTube doesn't document the
// "captions" module, so every call is guarded in case it changes.
export function setCaptions(player, on) {
  try {
    if (!on) return player.unloadModule("captions");
    player.loadModule("captions");
    const tracks = player.getOption("captions", "tracklist") || [];
    const mine = navigator.language.slice(0, 2);
    const track = tracks.find((t) => t.languageCode?.startsWith(mine)) || tracks[0];
    if (track) player.setOption("captions", "track", { languageCode: track.languageCode });
  } catch (err) {
    console.warn("Captions unavailable", err);
  }
}

export function parseVideoId(text) {
  const m = text.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/);
  return m ? m[1] : null;
}

// Turns "&amp;" back into "&". A textarea never runs or renders what's inside it.
const decode = (html) => Object.assign(document.createElement("textarea"), { innerHTML: html }).value;

export async function search(query) {
  // Cached for a day: the free quota only allows about 100 searches per day.
  const key = "search:" + query.toLowerCase();
  try {
    const hit = JSON.parse(localStorage.getItem(key));
    if (hit && Date.now() - hit.at < 864e5) return hit.items;
  } catch {}

  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.search = new URLSearchParams({
    part: "snippet", type: "video", videoEmbeddable: "true", videoSyndicated: "true",
    maxResults: "12", q: query, key: youtubeApiKey,
  });
  const res = await fetch(url);
  if (!res.ok) {
    const reason = (await res.json().catch(() => null))?.error?.message?.replace(/<[^>]*>/g, "");
    throw new Error(`Search failed (error ${res.status}): ${reason || "no reason given"} You can still paste a YouTube link.`);
  }
  const items = (await res.json()).items
    .filter((i) => i.snippet.liveBroadcastContent === "none")
    .map((i) => ({
      id: i.id.videoId,
      title: decode(i.snippet.title),
      channel: decode(i.snippet.channelTitle),
      thumb: i.snippet.thumbnails.medium.url,
    }));
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), items })); } catch {}
  return items;
}
