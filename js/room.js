// Everything that talks to Firebase.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, signInAnonymously, connectAuthEmulator }
  from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getDatabase, ref, push, set, remove, update, onValue, onChildAdded, onDisconnect,
         runTransaction, serverTimestamp, query, limitToLast, connectDatabaseEmulator }
  from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";
import { firebaseConfig } from "./config.js";
import { change } from "./timeline.js";

export async function joinRoom(roomId, name, { onState, onMembers, onMessage, onConnection, onError }) {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getDatabase(app);
  if (firebaseConfig.emulator) {   // local testing only
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectDatabaseEmulator(db, "127.0.0.1", 9000);
  }
  const { user } = await signInAnonymously(auth);

  const base = `rooms/${roomId}`;
  const stateRef = ref(db, `${base}/state`);
  const meRef = push(ref(db, `${base}/members`));
  const memberId = meRef.key;

  let offset = 0;
  const now = () => Date.now() + offset;
  onValue(ref(db, ".info/serverTimeOffset"), (s) => { offset = s.val() || 0; });

  let state = null;
  let holding = false;
  const adId = `${memberId}-ad`;
  // If we vanish while the room waits for us, the server lifts our hold
  // and restarts the clock from where it was frozen.
  const bail = onDisconnect(stateRef);

  function mutate(fn) {
    return runTransaction(stateRef, (current) => {
      // null can just mean "not downloaded yet"; the server will retry with real data.
      const next = fn(current);
      return next === undefined ? current : next;
    }).catch(onError);
  }

  onValue(stateRef, (snap) => {
    state = snap.val();
    if (holding && !state?.holds?.[memberId] && !state?.holds?.[adId]) { holding = false; bail.cancel(); }
    if (!state?.holds?.[memberId] && state?.holds?.[adId]) holding = true;
    onState(state);
  }, onError);

  onValue(ref(db, ".info/connected"), async (snap) => {
    const up = snap.val() === true;
    onConnection(up);
    if (!up) return;
    await onDisconnect(meRef).remove();
    await set(meRef, { uid: user.uid, name }).catch(onError);
  });

  onValue(ref(db, `${base}/members`), (snap) => onMembers(Object.values(snap.val() || {})), onError);
  onChildAdded(query(ref(db, `${base}/chat`), limitToLast(100)), (snap) => onMessage(snap.val()), onError);

  const edit = (patch) => mutate((s) => s && change(s, patch(s), now(), serverTimestamp()));

  const guard = () => bail.update({
    [`holds/${memberId}`]: null, [`holds/${adId}`]: null, updatedAt: serverTimestamp(),
  });
  const drop = (test) => edit((s) => ({
    holds: Object.fromEntries(Object.entries(s.holds || {}).filter(([id]) => !test(id))),
  }));

  return {
    memberId,
    now,
    loadVideo: (videoId, title) => mutate(() => ({
      videoId, title: title.slice(0, 200), playing: true, position: 0, updatedAt: serverTimestamp(),
    })),
    setPlaying: (playing) => edit(() => ({ playing })),
    seek: (position) => edit(() => ({ position: Math.max(0, position) })),
    async acquireHold() {
      if (holding) return;
      holding = true;
      guard();
      await edit((s) => ({ holds: { ...s.holds, [memberId]: true } }));
    },
    releaseHold() {
      if (!state?.holds?.[memberId]) return;
      drop((id) => id === memberId);
    },
    setAd(on) {
      if (!on) return drop((id) => id === adId);
      holding = true;
      guard();
      // replaces any short "loading" hold of mine with the untimed one
      edit((s) => {
        const holds = { ...s.holds, [adId]: true };
        delete holds[memberId];
        return { holds };
      });
    },
    resumeAnyway: () => drop((id) => id.endsWith("-ad")),
    send: (text) => set(push(ref(db, `${base}/chat`)), {
      uid: user.uid, name, text: text.slice(0, 500), at: serverTimestamp(),
    }).catch(onError),
  };
}
