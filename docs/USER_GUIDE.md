# Using MAGI

[Back to MAGI](../README.md) · [Troubleshooting](DEVELOPMENT.md#troubleshooting)

These instructions describe source version **1.19.0**. Compare the version shown in Settings with the release you downloaded.

Open **Practice → Find patterns in my replays** to compare decisions and jump to examples. Choose a focus to track the next 20 comparable decisions. Check both how often you repeat the choice and how often the adverse outcome occurs across all options. See [How MAGI chooses a practice focus](coaching-evidence.md) for details.

## Quick Start

1. Download and open MAGI from [GitHub Releases](https://github.com/Bloodshed-Rain/TheMAGI/releases).
2. Follow the **setup wizard**, which opens automatically on a fresh installation. Enter your Slippi connect code (or your player tag for offline games).
3. Choose your Slippi replay folder and select **Import my replays**. Subfolders are included; duplicates are skipped. You can also import later.
4. Optionally configure Slippi **Netplay Dolphin**, **Playback Dolphin**, and your own Melee game image. Detected paths are filled in for you. **Check setup** verifies readable paths; launching a game is the final compatibility check.
5. Open the Dashboard, launch Play Mode on Windows, or configure optional coaching in **Settings → AI**.

Use **Finish later** to save your progress. Reopen the guide with **Settings → Setup wizard**. Existing installations keep their settings and are not forced through onboarding.

For automatic imports, enable **Settings → Replays → Watch for New Games**. Configure your controller in Dolphin before playing. MAGI does not include Slippi Dolphin or a Melee game image.

Replay parsing, statistics, browsing, trends, and manual notes do not require an AI provider.

## Play Mode and Live Coaching

**Play Mode (Windows):** Open **Play Mode** from the sidebar or command palette for a dedicated workspace with Melee in the center and configurable sidebars. Use **Settings → Play Mode settings** to select Slippi **Netplay** Dolphin and your Melee image; this is separate from Playback Dolphin used by Game Theater. Slippi Launcher's usual Windows installation and ISO settings are detected when available.

Use **Customize** to arrange the sidebars. The module tray lists every module with what it shows: add one with **Add left** or **Add right**, or drag its card into a sidebar. Drag a module by its title to reorder it or move it to the other side; the buttons under each title do the same from the keyboard (move up, move down, move to the other sidebar, remove). A module sits in one sidebar at a time. Drag a sidebar's inner edge to resize it, or focus the edge and use the arrow keys. The chevron on a module folds it to its title, in or out of Customize. **Scenes** apply a whole arrangement at once: Minimal, Live Coaching, and Practice are built in, and **Save scene** stores the current arrangement under a name (up to 12; saving under an existing name replaces that scene). You can still choose live statistics and hide either sidebar. Layout, scenes, practice focus, and notes are saved locally. **Back to MAGI** hides the game while preserving its process; returning to Play Mode restores it. **Stop Game** ends the game, and quitting MAGI closes its hosted Dolphin session.

**Input display:** Add **Input display** from the module tray to see your controller as a GameCube wireframe. Each control lights in its own color while it is held (A green, B red, Z purple, C-stick yellow, the rest white), the stick caps move with the sticks, and L and R brighten with how far they are pressed. It shows the inputs the running game read on each frame, so it is live during a game, stays dark in menus, and online follows Slippi's delay setting. Only your controller is shown: MAGI matches you by the connect code or tag in your profile, or by being the only human player; when it cannot tell, the display stays dark and says so. The display reads Dolphin's local spectator stream and connects only while Melee is running and the module is on screen. If the module reports that the stream is off, set `SlippiEnableSpectator = True` in that Dolphin's `Dolphin.ini` and relaunch the game.

**Session record:** Add **Session record** from the module tray for a win and loss count sized to be read on a stream, with the current streak from two in a row. It counts games that started since 6 AM, or since you pressed **Reset count**, whichever is later; the line under the numbers says which. A session that runs past midnight keeps its count until 6 AM. The numbers are the results MAGI stores for imported games, so they update as each replay is imported (start a live session, or turn on the replay watcher in Settings) and match the Library. Only games stored under the connect code or tag in your profile count. A game stored as neither a win nor a loss, such as a quit inside 30 seconds, is in neither number and does not end a streak. A game whose replay has no start time is not counted.

**OBS overlays:** **Settings → OBS → Serve overlays to OBS** makes MAGI's stream modules available to OBS as web pages. Four are single modules: Session record, Input display, Opponent & set, and Live stats. Save Settings, copy an address from the list, and in OBS add a **Browser Source** with that address and the suggested size. The pages have a transparent background and scale to fill the source, so any size works. Add `?panel=1` to an address for a dark backing, `?align=left` or `?align=right` to move the content to an edge, and on Live stats `?stats=lCancelRate,neutralWins` to choose stats for the stream alone (otherwise it shows the stats chosen in Play Mode's Live stats module). The overlays show the same numbers as the Play Mode modules and do not need those modules to be in a sidebar. Opponent & set and Live stats fill in during a live session; the input display needs Melee launched from Play Mode. While MAGI is closed the overlays are empty. The pages are served only to this computer, on the port shown in Settings (47826 unless you change it); pick another port if Settings reports that it is taken.

**Stream sidebars and alert popups:** The same list has **Left sidebar** and **Right sidebar**. Each draws one of your Play Mode sidebars as arranged in **Customize**, at 240 × 1080 for the bar beside a 4:3 game on a 1080p canvas (any size works; the page scales to the source's width). Arrange modules, choose stats and write your practice focus in Play Mode and the stream follows. A module appears only while it has something to show. Modules folded to their title, the Oracle and the notebook are never shown on a stream, and a sidebar you have hidden in the window is still served. Add `?panel=1` to fill the whole bar with a dark backing. **Alert popups** shows each high-importance live alert for 7 seconds as it happens, up to three at once, with a green edge when it is good news for you and a pink one when it is not; add `?level=all` for minor alerts and `?valign=bottom` to stack from the bottom. On a stream an alert names you by your tag where the app says "You". The Cornerman module and the alert popups need a live session, and clear when it stops.

**One-click scene:** Once **Connect to OBS** shows as connected (see below), **Create the MAGI scene in OBS** builds the layout for you: a scene named **MAGI** with Dolphin fitted at 4:3 in the middle of the canvas, your left and right sidebars in the bars beside it, and alert popups over the game, all sized from your OBS canvas. It adds only that scene and sources named "MAGI …", never changes your other scenes, and does not switch the scene OBS is showing; switch to **MAGI** yourself when you are ready. Open Dolphin first so MAGI can point the game source at it; otherwise choose the Dolphin window in the **MAGI Game** source's properties afterwards. Pressing the button again repairs and updates the same scene.

**OBS remote control:** **Settings → OBS → Connect to OBS** connects MAGI to OBS's WebSocket server. In OBS 28 or newer, open **Tools → WebSocket Server Settings**, enable the server, and copy the password from **Show Connect Info** into MAGI (leave it empty if OBS has authentication turned off). Leave the address empty when OBS runs on the same computer, or enter the name or IP address of a second streaming PC. Settings shows the connection, the OBS version, and whether the replay buffer is running. **Save the replay buffer** chooses which live alerts save a clip: **My highlights** keeps high-importance alerts where you are the one who landed it (self-destructs and shield breaks are left out), **Every highlight** keeps either player's. The save is sent 4 seconds after the alert, alerts close together share one clip, and the replay buffer must already be running in OBS, where its length is set. Name a scene under **When a game starts** and **When a game ends** to have MAGI switch scenes; leave either empty to keep the current scene. The switch after a game waits 3 seconds. Apart from the scene button above, MAGI asks OBS for nothing else. Saves and scene switches follow the live session, so they need Cornerman enabled and a session running, but no AI provider.

**Fullscreen:** The game keeps its 4:3 aspect ratio, with information visible in the unused space beside it by default. Choose **Customize → Fullscreen panels → Auto-hide until hovered** for edge reveal. When there is not enough room for a readable bar on each side (16:10 and 3:2 screens), the game sits against one edge at the same size and every module shares one bar on the other: on the left when all your modules are in the left sidebar, otherwise on the right. When even that bar would be under 160 pixels wide, edge reveal is used automatically. **Ctrl+Shift+F11** returns to the regular layout. Sidebar visibility controls live in Customize.

Cornerman runs inside Play Mode; there is no separate popup window. Use **Settings → Play Mode settings → Enable Cornerman in Play Mode** to control its live-session button and automatic tracking. Game paths and the replay output folder are configured in the same Settings section. Voice and optional desktop notifications remain under **Settings → Cornerman**.

Play Mode uses the existing Cornerman service for live tracking and coaching. Configure your player identity in Settings first. Tracking, watching, and the game have independent controls: leaving Play Mode does not stop the live session. Oracle and Cornerman use your configured AI provider; game hosting, replay parsing, layout, notes, and focus do not require AI. Native hosting does not yet support macOS or Linux.

Launching Melee in Play Mode starts live tracking automatically when Cornerman is enabled and your player identity is configured. MAGI reads the hosted Dolphin's `SlippiReplayDir` and replay-saving setting, so an old import folder cannot silently receive the live session. **Start live session** also prepares that folder and enables live stats. The setup strip shows the replay source and AI readiness separately; **Stop live session** stops Cornerman, while the app-wide import watcher stays active.

## What MAGI Measures

MAGI parses Slippi game, frame, input, and interaction data into a local SQLite database. Depending on the replay and available sample size, it tracks:

- game result, stage, duration, stocks, characters, opponent tag, and connect code
- neutral wins and losses, neutral win rate, openings, conversions, conversion rate, damage per opening, and openings per kill
- L-cancel rate, wavedashes, dash-dance frames, platform time, airtime, and ledge time
- recovery attempts, route and landing outcomes, double-jump timing, contested recoveries, edgeguard commitment depth, and edgeguard success
- blocked-hit frame gaps, out-of-shield decisions, punish windows, pressure quality, shield breaks, shield pokes, and powershields
- whiff-punish opportunities, capture rate, reaction delay, and move-by-move whiff exposure
- measured directional influence on deaths, self-destructs, unused recovery resources, throw DI, average death percent, and survival estimates
- ledge, knockdown, shield, and other situational habits, including cornered/pressured splits and punished choices
- character-specific signature events and per-character totals across all 26 fighters
- highlight moments such as high-damage conversions, spikes, zero-to-deaths, comebacks, four-stocks, and character-specific sequences

These metrics are descriptive. MAGI displays sample counts and suppresses some conclusions until enough observations exist.

## AI Coaching and Providers

AI coaching is optional. In **Settings → AI → ChatGPT plan**, select **Continue with ChatGPT**, complete sign-in and plan-usage consent in your browser, and choose an available model. The connection supplies coaching for Cornerman, Oracle, replay reports, and practice generation. It does not grant access to your ChatGPT conversations. Tokens use OS-encrypted main-process storage; account switching, refresh, disconnect, and **Manage usage** are available. Eligibility, model access, and usage limits are determined by OpenAI. [Official sign-in documentation](https://developers.openai.com/siwc/token-sharing-open-source).

MAGI also supports API-key and local-model workflows:

| Provider           | Key required | Notes                                                                                            |
| ------------------ | ------------ | ------------------------------------------------------------------------------------------------ |
| ChatGPT plan       | No API key   | Browser sign-in and plan-usage consent; account eligibility, available models, and limits apply. |
| OpenAI             | Yes          | Coaching plus optional streamed Cornerman text-to-speech.                                        |
| Azure OpenAI       | Yes          | Requires an Azure resource endpoint and deployment name; also supports optional Cornerman voice. |
| OpenRouter         | Yes          | Choose OpenRouter Free Models Router (rate-limited), another listed model, or a custom model ID.                                  |
| Anthropic          | Yes          | Direct Anthropic model access.                                                                   |
| Google Gemini      | Yes          | Direct Gemini model access.                                                                      |
| Ollama / LM Studio | No           | Uses a local OpenAI-compatible endpoint, defaulting to `http://localhost:1234/v1`.               |

Provider-aware model selection and model discovery are available in Settings. Analysis requests are queued, streamed where appropriate, retried on transient failures, and cached locally when possible.

AI suggestions can be wrong. Replay timestamps and bounded clips are available for supported moments, not every AI claim. Named Melee techniques require their specific evidence; an approximate hit sequence does not confirm a technique. See the [technical accuracy policy](melee-accuracy.md).

AI appears in:

- the Dashboard analysis of every recorded game
- individual game coaching
- character analysis and identity blurbs
- session reports
- rival dossiers
- practice-plan generation
- Cornerman adjustments
- Oracle chat

Example Oracle questions:

- “Why am I losing to Marth this week?”
- “What changed in my last 20 games?”
- “Which opponent habits am I failing to punish?”
- “What should I drill today if I only have 30 minutes?”

## Replay Playback

MAGI launches Slippi Dolphin from the replay path stored during import and can seek to specific frames from stock markers, highlights, or coaching timestamps.

- **Windows:** Game Theater can position the Dolphin playback window inside MAGI and provides playback controls, timeline scrubbing, marker-based clips, and looping.
- **macOS and Linux:** the same review actions open playback externally in Slippi Dolphin; embedded playback is not available.
- **Requirements:** Slippi Dolphin and a legally obtained Melee ISO. MAGI tries common Slippi Launcher locations first, and both paths can be set manually in Settings.

Moving or deleting an imported `.slp` file leaves its statistics in MAGI, but playback for that game will be unavailable until the stored file path is valid again.

## Local Data and Privacy

MAGI does not require an account or a MAGI-hosted backend.

| Data                                | Default location                                               |
| ----------------------------------- | -------------------------------------------------------------- |
| SQLite database                     | `~/.magi-melee/magi.db`                                        |
| App configuration, provider keys, OBS password | `~/.magi-melee/config.json`                         |
| ChatGPT connection tokens           | `~/.magi-melee/chatgpt-auth.enc`, encrypted with OS credential storage |
| Development-only environment keys   | `key.env` in the repository root                               |
| Replay files                        | Your existing Slippi folder; MAGI does not copy or delete them |

Replay parsing, statistics, training logs, review notes, and cached analyses remain local. When a hosted AI provider is selected, MAGI sends the assembled coaching prompt and relevant derived game context to that provider. Raw `.slp` files are not uploaded by MAGI. Choose the local Ollama/LM Studio provider if you want the coaching request itself to remain on your machine.

The OBS overlays are off by default. When turned on, MAGI serves them on `127.0.0.1` only: other programs on this computer can read your session record, set score, live stats and controller inputs from that port, and nothing on the network can. OBS remote control connects only to the address you enter, and sends OBS a hash of the password, never the password.

**Do not commit** `key.env`, API keys, `.slp` files, or personal database files. Clearing data from Settings removes imported games, stats, notes, and generated analyses from MAGI's database; it does not delete the original replay files.

## Install a Release

Download the latest package from [GitHub Releases](https://github.com/Bloodshed-Rain/TheMAGI/releases):

- **Windows x64:** NSIS installer or portable `.exe`
- **macOS Intel / Apple Silicon:** `.dmg`
- **Linux x64:** `.AppImage`; local builds can also produce `.deb`

Package and architecture availability depends on the release. Native Play Mode hosting and embedded replay playback are Windows-only. MAGI does not include Slippi Dolphin or a Melee game image.

Packaged builds check GitHub Releases for updates when the app launches. Availability and signing behavior can vary by platform and release.
