// Keeps the local YouTube player glued to the room's timeline.
import { positionAt, isRunning, hasAdHold } from "./timeline.js";

const TICK = 250;
const DRIFT_PLAYING = 0.6;   // seconds off before we jump
const DRIFT_PAUSED = 0.15;
const SEEK_COOLDOWN = 2500;  // let a jump finish before judging it
const HOLD_AFTER = 500;      // buffering this long makes the room wait
const HOLD_MAX = 20000;      // never make the room wait longer than this
const HOLD_RETRY = 30000;    // after giving up, don't hold again for this long
const AD_DRIFT = 3;          // still this far off after a jump = the player ignored it (likely an ad)
const AD_PROBE = 2000;       // how often to retry the jump during an ad
const AD_IGNORE = 60000;     // after someone overrides an automatic ad pause

export class Syncer {
  constructor({ player, now, acquireHold, releaseHold, memberId, onStatus, onBlocked, setAd }) {
    Object.assign(this, { player, now, acquireHold, releaseHold, memberId, onStatus, onBlocked, setAd });
    this.state = null;
    this.videoId = null;
    this.connected = true;
    this.timer = setInterval(() => this.tick(), TICK);
    this.reset();
  }

  reset() {
    this.ready = false;       // has this viewer played once since joining?
    this.stallSince = 0;
    this.holdSince = 0;
    this.noHoldUntil = 0;
    this.lastSeek = 0;
    this.lead = 0;            // learned delay between asking to seek and playing
    this.measure = false;
    this.blocked = false;
    this.idleSince = 0;
    this.seen = false;
    this.autoAd = false;      // did we raise the ad pause ourselves?
    this.adSeen = false;
    this.probed = 0;
    this.noAutoUntil = 0;
  }

  setState(state) {
    const old = this.state;
    this.state = state;
    const wasHere = this.seen;   // were we already in the room before this update?
    this.seen = true;
    if (!state?.videoId) return;
    if (state.videoId !== this.videoId) {
      this.videoId = state.videoId;
      this.stallSince = this.holdSince = this.noHoldUntil = this.idleSince = 0;
      this.blocked = false;
      this.autoAd = this.measure = false;
      this.noAutoUntil = 0;
      if (wasHere) this.ready = true;   // we load together, so the room can wait for us
      this.lastSeek = this.now();
      this.player.loadVideoById(state.videoId, positionAt(state, this.now()));
    } else if (old && (old.position !== state.position || old.playing !== state.playing)) {
      this.lastSeek = 0;      // someone pressed something: react immediately
    }
    this.tick();
  }

  seek(to, now) {
    this.player.seekTo(to, true);
    this.lastSeek = now;
  }

  tick() {
    const s = this.state, p = this.player;
    if (!s?.videoId) return;
    const now = this.now();

    // Offline means we would miss other people's pauses, so stop.
    if (!this.connected) {
      p.pauseVideo();
      return this.onStatus("Reconnecting…");
    }

    const ps = p.getPlayerState();            // -1 new, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
    const duration = p.getDuration() || 0;
    const target = positionAt(s, now);
    const mine = Boolean(s.holds?.[this.memberId]);
    const others = Object.keys(s.holds || {}).filter((id) => id !== this.memberId).length;

    if (ps === 1) { this.ready = true; this.blocked = false; }

    // I'm watching an ad: leave my player alone so the ad can finish.
    if (s.holds?.[`${this.memberId}-ad`]) {
      this.stallSince = this.holdSince = this.idleSince = 0;
      this.measure = false;
      if (this.autoAd) {      // keep trying the jump; when it works, the ad is over
        this.adSeen = true;
        if (ps === 2) p.playVideo();
        if (this.probed && now - this.probed >= 1000 && Math.abs(p.getCurrentTime() - target) < 2) {
          this.setAd(false);
          this.autoAd = false;
          this.probed = 0;
        } else if (!this.probed || now - this.probed >= AD_PROBE) {
          p.seekTo(target, true);
          this.probed = now;
        }
        return this.onStatus("Ad detected. Everyone is waiting for you.");
      }
      return this.onStatus("Everyone is waiting for you. Press “Ad done” when your video starts.");
    }

    // Ask the room to wait while we load, and tell it when we're done.
    const stalled = s.playing && this.ready && !this.blocked && (ps === 3 || ps === -1);
    if (stalled) this.stallSince ||= now; else this.stallSince = 0;

    if (mine) {
      this.holdSince ||= now;
      const gaveUp = now - this.holdSince > HOLD_MAX;
      if (ps === 1 || !s.playing || this.blocked || gaveUp) {
        if (gaveUp) this.noHoldUntil = now + HOLD_RETRY;
        this.releaseHold();
      } else if (ps !== 3) {
        p.playVideo();        // keep loading; we release as soon as it plays
      }
      return this.onStatus("Loading your video, others are waiting…");
    }
    this.holdSince = 0;

    if (stalled && now - this.stallSince > HOLD_AFTER && now > this.noHoldUntil) {
      this.acquireHold();
      return;
    }

    if (duration && target >= duration - 0.3) return this.onStatus("Video finished");

    // Our automatic ad pause was removed by someone ("Resume anyway" or "Ad done").
    if (this.autoAd && this.adSeen) {
      this.autoAd = false;
      this.noAutoUntil = now + AD_IGNORE;
    }

    const drift = p.getCurrentTime() - target;

    if (!isRunning(s)) {
      if (ps === 1 || ps === 3) p.pauseVideo();
      // A brand new player has to start once before it can seek reliably.
      if (ps === -1 || ps === 5) {
        if (!this.ready && now - this.lastSeek > SEEK_COOLDOWN) { p.playVideo(); this.lastSeek = now; }
      } else if (Math.abs(drift) > DRIFT_PAUSED && now - this.lastSeek > 500) {
        this.seek(target, now);
      }
      return this.onStatus(hasAdHold(s) ? "Waiting for someone's ad to finish…"
        : others ? "Waiting for someone to finish loading…" : "Paused for everyone");
    }

    if (ps !== 1 && ps !== 3) p.playVideo();

    // Some browsers refuse to start a video without a tap, and don't say so.
    if (ps === -1 || ps === 5 || ps === 2) {
      this.idleSince ||= now;
      if (now - this.idleSince > 3000) { this.blocked = true; this.onBlocked(); }
    } else this.idleSince = 0;

    if (ps === 1 && now - this.lastSeek > SEEK_COOLDOWN) {
      if (this.measure && Math.abs(drift) > AD_DRIFT && now > this.noAutoUntil) {
        this.measure = false;
        this.autoAd = true;
        this.adSeen = false;
        this.probed = 0;
        return this.setAd(true);
      }
      if (this.measure) {     // how late did the last jump land? aim further next time
        // (a huge miss means the jump was ignored, so there is nothing to learn from it)
        if (Math.abs(drift) <= AD_DRIFT) this.lead = Math.min(2, Math.max(0, this.lead - drift * 0.7));
        this.measure = false;
      }
      if (Math.abs(drift) > DRIFT_PLAYING) {
        this.seek(target + this.lead, now);
        this.measure = true;
      }
    }
    this.onStatus(Math.abs(drift) > DRIFT_PLAYING ? "Catching up…" : "In sync");
  }
}
