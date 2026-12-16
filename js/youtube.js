import { youtubeApiKey } from "./config.js";

export function createPlayer(elementId, { onBlocked, onError }) {
  return new Promise((resolve, reject) => {
    const make = () => {
      const player = new window.YT.Player(elementId, {
        width: "100%",
        height: "100%",
        playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, fs: 0, origin: location.origin },
        events: {
          onReady: () => resolve(player),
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
    throw new Error(res.status === 403 || res.status === 429
      ? "Search is unavailable (daily limit reached, or API key not set up). Paste a YouTube link instead."
      : "Search failed. Paste a YouTube link instead.");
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
