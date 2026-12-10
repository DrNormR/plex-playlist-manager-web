# Plex Manager

A web app for managing **lots** of Plex playlists, collections and metadata, across several accounts, without
fighting the Plex UI. It replaces the old WinForms
[plex-playlist-manager](https://github.com/DrNormR/plex-playlist-manager).

## What it does

**Accounts**
- Sign in with Plex (the normal plex.tv sign-in page), or paste a token.
- Add your **Plex Home** users (family profiles) from the admin account. A PIN is asked once if the profile has one, and it isn't stored.
- Switch accounts from the top bar. Each account sees and edits its own playlists.

**Recent** (for the profile selected in the top bar)
- **In progress** with a progress bar and time left, and **Up next** episodes.
- **Recently watched**: that profile's latest plays from Plex's history, filterable by library.
- **Playlists**: recently played, recently created and recently changed playlists. Click one to open it in the Playlists tab. (A playlist counts as played only if its last play is after it was created, because Plex sets both when it's made.)
- **Recently added** for every library. New episodes are grouped by season ("Season 2 · 4 new episodes"), and libraries can be collapsed.
- Click any title to open the side panel (playlists, edit, artwork, watched).

**Stats** (from Plex's play history, all profiles)
- Filter by period (7 days to all time), profile, and library. Show plays or hours.
- Totals: plays, watch time, different titles, days with plays, time per active day, longest daily streak, busiest day.
- Plays/hours over time (by day, week or month), by day of week, and by time of day.
- **Most watched** titles by plays or by time, for movies, shows (episodes add up to their show) or everything. Click one to open it.
- Plays by library, profile and device, and how much of each library the selected profile has watched.
- Watch time counts each play as the title's full length. Title lengths are looked up once and cached in `data/durations.json`. Plays of titles that have since been deleted use the library's average length.

**Library**
- Browse any library as a list or a poster grid, 100 titles at a time as you scroll.
- Filter by title, genre, year range, or unwatched, or jump to a starting letter. Sort by title, year, date added, release date, rating, or last watched.
- **Not in any playlist** shows only titles you haven't put in a playlist yet.
- Drill into shows → seasons → episodes, and artists → albums → tracks.
- **📁 Folders** (switch next to the filters): browse a library by its folders on disk, like Plex's "By Folder" view. Click a folder to open it, use the path at the top to go back, and filter the current folder by name. Titles work as usual (side panel, ticking, quick add, mark watched). **Select everything in this folder** ticks every title in the folder and its subfolders (up to 5,000).
- Click a title to see its details, and tick or untick playlists (any account) and collections (admin) in the side panel.
- **+ New…** in the side panel's playlist list makes a new playlist starting with that title, for the account picked above it.
- Tick several titles to add them anywhere at once, or pick a **Quick add** playlist and use the **+** button on each title.
- **Add to playlists** lets you tick any number of playlists (or collections), plus a new one, and adds to all of them in one go.
- **For shows add:** when you add a show or season to a playlist, choose **First episode** (the default), **Next unwatched episode** (using that account's watch history), or **All episodes**. Specials (season 0) are skipped. The choice is remembered.
- **Mark watched / unwatched** for one title (side panel) or many (tick them first), for the current account. Shows and seasons mark all their episodes.

**Edit, match & info** (Edit…, Match… and Info buttons in the title panel)
- **General:** title, sort title, original title, edition, release date, year, content rating, studio, tagline, and summary. The fields shown depend on the type (movie, show, season, episode, artist, album, track).
- **Tags:** genres, labels, collections, directors, writers, producers, countries, styles, and moods, as chips with suggestions from the library. Typing a new collection name creates that collection.
- Every field has a 🔒 lock like in Plex. Editing a field locks it, so a metadata refresh won't overwrite your change.
- **Match:** search for a match and apply it (Fix Match), unmatch, or refresh metadata. The search starts with the title and year read from the **file name** (or the folder name for shows), e.g. `The.Crucible.1996.1080p.BluRay.x264.mkv` → *The Crucible*, 1996. One click switches back to the current Plex title.
- **Info:** file paths (with a Copy button), resolution, codecs, bitrate, size, streams, external IDs, and dates. Any account can see Info; editing and matching need the server admin account.

**Dates from file names** (sports libraries; 📅 button in the Library toolbar, admin account)
- Reads the date in names like `MLB - 2025-11-01 - Dodgers at Blue Jays (World Series Game 7).mp4` (full date) or
  `Super Bowl 56 - 2022 - Rams vs. Bengals.mp4` (year only) and sets each title's **year** and **release date**. If the file name has no date, its folder name is tried.
  It also understands `2024.01.15`, `2024_01_15` and `01-15-2024`.
- Shows a preview of what would change (now → new). Untick any rows you want to skip, then update them all at once.
- Year-only names can set the release date to Jan 1 of that year (an exact date already in that year is kept), or set the year only.
- Optionally also set the title to the file name.
- Works on movie libraries (each movie) and TV libraries (each episode). Changed fields are locked so a Plex refresh won't undo them.
- **Automatic:** tick it for a library and titles added from then on are updated every 30 minutes (`AUTO_DATES_MINUTES` changes that), with **Check now** to run it right away.

**Artwork**
- Change a poster/thumbnail or background art for titles, playlists, and collections.
- Upload a file (choose or drag-and-drop JPEG, PNG or WebP, up to 20 MB), paste an image URL, or pick one of the alternatives Plex already has.
- **Search the web** right in the artwork window. The search box starts with the title; click an image to preview it, then **Use as poster/background**. Poster-shaped (or wide, for backgrounds) images are listed first.
  This uses Google Images through [SerpApi](https://serpapi.com/): paste your API key on the Accounts page (the free plan has 250 searches a month, and repeat searches within a day are cached). Without a key, **Open in Google Images** opens the search in a new tab.
- Changing a title's or collection's artwork needs the server admin account.

**Playing & resuming playlists**
- On an open playlist:
  - **▶ Resume** plays the first item that's in progress or unwatched, from where you stopped.
  - **⏭ After last watched** picks up the item you watched most recently (if unfinished), or starts the one after it.
  - **From the start**, or select one row and use **▶ Play from here**.
- The player plays the queue in order and moves to the next item automatically. Partly watched items resume where they were left.
  - Prev/Next buttons and the queue list let you jump around.
  - Progress is saved to Plex as you watch, for the selected profile. Finished items are marked watched.
- MP4 files play directly. Other formats (MKV, HEVC, AC3/DTS audio, AVI) are converted on the fly by the Plex server.
- **📺 Cast…** sends the playlist to a TV or Plex app signed in to the same profile, starting from the same resume point, and the device carries on through the playlist.
  - The Plex app has to be open on the device.
  - Some newer Plex apps don't accept remote control.
- **▶ Play / Resume** in the title side panel plays a single movie or episode. Its **Up next** panel lists the playlists the title is in: pick one in advance and, when the title ends (or you press Next), the player carries on in that playlist, either with the item after this title or from the playlist's resume point.
- **Subtitles and audio tracks:** pick them in the player's top bar (C toggles subtitles, A switches audio). The choice is saved in Plex for that profile, like choosing it in Plex.
  - Separate `.srt`/`.ass` subtitle files are shown by the browser.
  - Subtitles inside the video file (and image subtitles like PGS) are drawn into the picture by Plex, which means converting the video.
- **Keyboard shortcuts** (press **?** in the player for the list):
  - Space/K play/pause, F or double-click full screen, M mute.
  - ←/J back 10 s, →/L forward 30 s, ↑/↓ volume, 0–9 jump to 0–90%.
  - Shift+&lt; / &gt; speed, Shift+N / P next/previous, Q queue, I file info and versions, Esc.
  - Fine scrubbing: **, / .** one frame back/forward (pauses; uses the file's frame rate), **Shift+← / →** 1 second, **Home / End** start / near the end, **[ / ]** previous/next chapter.
- **Seek preview:** hover the seek bar to see the time, the chapter, and a picture. The picture comes from Plex's preview thumbnails if the library makes them (Plex: Settings → Library → *Generate video preview thumbnails*). Otherwise it's a real frame for files that play directly, or the nearest chapter image for converted ones. Chapters show as ticks on the bar.
- **📷 Copy frame** (Shift+C or Ctrl/⌘+C) copies the picture on screen, at full size, as a PNG. Browsers only allow copying on https (e.g. through Cloudflare); on a plain http address it saves the PNG instead.
- **TV shows:** a show's (or season's) panel has a **Seasons & episodes** tab: click an episode to open it, or ▶ to play it and carry on through the show. **▶ Continue SxxEyy** picks up after the episode watched last.
- **Next episode:** when an episode plays on its own, *Up next* offers the show's next episode alongside the playlists it's in. Once picked, episodes played on their own carry on by default.
- **Downloads:** **⬇ Download…** on a movie, episode or show (next N episodes) has Plex convert a browser-friendly MP4 (1080p / 720p / 480p) on this app's server, one at a time. The **Downloads** tab shows progress; then **Save file** (a normal .mp4), **Keep in browser** (for watching offline; https address only) or **Play**. Server copies are deleted after a week. When the server can't be reached, the app opens straight to the copies kept in the browser. **Open a video file…** plays any MP4/WebM from the computer.
- **Optimize (admin):** **Optimize…** on a title (or a show/season) asks Plex for an easy-to-play copy (Optimized for TV / Mobile / Original Quality), kept as another version. Use it for files that stall or won't seek (e.g. 10-bit HEVC); the player also offers it when a video won't start. The player picks an optimized copy automatically when the original can't play directly in the browser.
- Speed (0.5×–2×), volume and mute are remembered.
- **Play version:** for titles with several files (versions), the title panel has **Play version…**, and the player has a version menu and an **ⓘ** panel (key **I**).
  - Each version shows its file name and full path, run time, resolution, video and audio format, bitrate, size, container and edition.
  - Switching versions keeps your place. The version you choose is remembered for that title.

**Playlists**
- Filter, sort, and bulk-select playlists. Bulk **delete**, or bulk **copy to another account** (in the same order).
- **+ New playlist**: name it, then search and tick the first titles (Plex can't make an empty playlist). A playlist holds only video, only music or only photos.
- **Copy between profiles** (e.g. robertlnorman ↔ Family): as a new playlist, or **into an existing playlist** on the other profile, skipping titles already there. It warns if the other profile can't see some titles (libraries not shared with it).
- Mark selected items watched or unwatched.
- Drag-and-drop reorder with **multi-select** (Ctrl/Shift-click, then drag the group).
- Move selected items to the top, up, down, to the bottom, or to a numbered position.
- Sort the whole list, or only the selected rows: title, year, release date, show → season → episode, date added, length, unwatched first, reverse, shuffle.
- Remove selected items, remove duplicates, or remove watched items.
- Add titles by searching your libraries. Copy selected items to another playlist or collection, for any account.
- Click a title (or its thumbnail) in a playlist or collection to open its details panel: artwork, info, edit, match, watched, play.
- Rename, duplicate, or delete a playlist.
- **Edits are staged**: nothing changes in Plex until you click **Save**. Undo (Ctrl+Z), Discard, and "restore" for removed items all work before you save. Saving uses the fewest Plex "move" calls needed.

**Collections** (admin account)
- The same editor for collections in any library. Saving a new order switches the collection to custom sort.
- Add, remove, rename, delete, and bulk delete.

**Search**
- Search all libraries. Click a result to see **every playlist it's in**, and tick or untick to add or remove it.
  This works for whole shows and seasons too, matched by their episodes. You can check another account's playlists from the same panel.
- Tick several results to add them all to a playlist or collection at once, or to create a new one.

Keyboard shortcuts in a list: `Delete` removes the selected items, `Alt+↑/↓` moves them, `Ctrl+A` selects all, `Ctrl+Z` undoes.

## Run it on the server (Docker)

```bash
git clone <this repo> /opt/plex-playlist-manager && cd /opt/plex-playlist-manager
echo "APP_PASSWORD=choose-a-password" > .env
# optional: echo "PLEX_URL=http://192.168.0.158:32400" >> .env
docker compose up -d --build
```

Then open `http://<server>:8085`, log in with the app password, and on **Accounts**:
1. Check the Plex server address. It is read from `PLEX_URL` when that is set.
2. Click **Sign in with Plex** and sign in with your admin account.
3. Click **Home users…** next to it and add the family profiles.

Accounts and tokens are saved in `./data/config.json` (file mode 600). Back up that folder, and keep it private.

## Develop

```bash
npm install
npm run dev        # API on :8080, UI with hot reload on http://localhost:5173
npm test           # reorder, metadata and file-name parsing tests
npm run typecheck
npm run build && npm start   # production build on :8080
```

Environment variables: `PLEX_URL`, `APP_PASSWORD`, `PORT` (default 8080), `DATA_DIR` (default `./data`), optionally `SERPAPI_KEY` (instead of entering it on the Accounts page), and `AUTO_DATES_MINUTES` (default 30).

## Notes

- Plex playlists and watched status belong to each profile. Metadata, artwork and collections belong to the library, and Plex only lets the server admin change them, so the app makes those changes with the admin account whichever profile is selected (the admin account must be added on the Accounts page).
- Smart playlists and smart collections are read-only here, because Plex builds them from rules. You can still copy items out of them.
- The app talks to Plex from the server, so tokens never reach the browser. Artwork is proxied for the same reason.
