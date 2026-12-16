// The shared "clock" of a room. Everyone computes the same answer from the same data.
//   state = { videoId, title, playing, position, updatedAt, holds: {memberId: true} }
// position = seconds into the video at server time updatedAt.

// A viewer's "I have an ad" hold is stored as "<memberId>-ad" and has no time limit.
export const hasAdHold = (s) => Object.keys(s?.holds || {}).some((id) => id.endsWith("-ad"));
export const isHeld = (s) => Object.keys(s.holds || {}).length > 0;
export const isRunning = (s) => Boolean(s.playing) && !isHeld(s);

export function positionAt(s, now) {
  if (!isRunning(s)) return s.position;
  return s.position + Math.max(0, now - s.updatedAt) / 1000;
}

// Returns a new state with the clock re-anchored at "now", then patched.
// Every change goes through here so that no time is lost or invented.
export function change(s, patch, now, stamp) {
  return { ...s, position: positionAt(s, now), updatedAt: stamp, ...patch };
}
