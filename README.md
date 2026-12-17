# Watch Together

Watch YouTube videos in sync with friends, with chat beside the video.
Plain HTML, CSS and JavaScript: no build step. GitHub Pages hosts the site,
and Firebase carries play/pause, timestamps and chat between viewers.

## Setup (once)

### 1. Firebase (required)
1. At https://console.firebase.google.com create a project (the free Spark plan is enough).
2. **Realtime Database** > Create database > start in locked mode.
3. In the database's **Rules** tab, replace everything with the contents of `database.rules.json`, then Publish.
4. **Authentication** > Sign-in method > enable **Anonymous**.
5. **Project settings** > Your apps > add a **Web app**. Copy its config values into `js/config.js`.
   Make sure `databaseURL` is included (it is shown at the top of the Realtime Database page).

### 2. YouTube search key (required for the search bar; pasting links works without it)
1. At https://console.cloud.google.com select the same project.
2. **APIs & Services** > Library > enable **YouTube Data API v3**.
3. **Credentials** > Create credentials > API key. Put it in `js/config.js`.
4. Edit the key: restrict it to **Websites** `https://YOUR-USERNAME.github.io/*`
   and to the **YouTube Data API v3**. Do this before sharing the site, because anyone can read the key.

### 3. Put it on GitHub
1. Create a repository and upload everything in this folder (`index.html` must be at the top level).
2. **Settings** > **Pages** > Deploy from a branch > `main`, `/ (root)`.
3. After a minute or two, open `https://YOUR-USERNAME.github.io/REPO-NAME/`.

To run it on your own computer: `python3 -m http.server` in this folder, then open
http://localhost:8000 (add `http://localhost:8000/*` to the key restriction for search).

## How the sync works
- The room stores one clock: video, playing or paused, position, and the server time of that position.
  Every browser works out "where we should be" from it, so your computer's clock doesn't matter.
- Play, pause, seek and the +/-10s buttons change that clock, so they apply to everyone.
- A viewer more than about 0.6s off is moved back into place.
- If someone buffers, the room waits for them (up to 20s), then everyone resumes together.
- A viewer who loses connection is paused until they reconnect.

## Good to know
- **Ads:** YouTube may show each person different ads. It doesn't tell the site about them, so the site
  guesses: if a viewer's player ignores a jump, everyone pauses until it works again. If the guess misses,
  press **I have an ad** to pause everyone (it also unlocks the video so you can click "Skip"),
  then **Ad done** when your video starts. Anyone can press **Resume anyway** to stop waiting.
- **Captions:** each viewer turns them on or off for themselves. Not every video has them.
- **Tap to start:** some browsers (especially on phones) require a tap before a video can play.
- **Search limit:** about 100 new searches per day for the whole site. Pasting a link never counts.
- **Free Firebase limit:** 100 people connected at once.
- **Privacy:** there are no passwords. Anyone with a room link can join, control playback and chat.
  Old rooms and chat stay in the database until you delete them in the Firebase console.
- Some videos don't allow playback on other sites. Live streams are left out of search.
- iPhones don't allow true full screen for web pages, so the button fills the browser window instead.

## Files
- `index.html`, `css/style.css`: the page and layout
- `js/sync.js`: keeps the player in sync
- `js/timeline.js`: the shared clock
- `js/room.js`: Firebase (rooms, chat, presence)
- `js/youtube.js`: player and search
- `js/app.js`: buttons and screen
- `js/config.js`: your keys
- `database.rules.json`, `firebase.json`: database security rules
