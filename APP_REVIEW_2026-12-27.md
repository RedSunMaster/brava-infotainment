# App and phone app review, 27 December 2026

> **Later the same day:** the problems listed here were fixed in the commit that added this file, along with the smaller features 13, 14, 39, 40 and 57. Left for later: 27 (dimming the screen), 50 (keeping Spotify's player script apart from the rest of the app), 54 (backups) and the bigger ideas 79 to 82.

Reviewed revision `9c6a52c`. No application code was changed.

Six reviewers read the car app, phone app, relay and deploy scripts, and three more tried to disprove each finding. Two of 69 were thrown out. A packaged copy of the car app and a local copy of the phone app and relay were then run together on the PC with a throwaway profile and made-up trips. Findings marked **seen live** were reproduced there. The rest were traced in code.

Baseline: type check clean, all 62 test files pass. Lint reports 7 errors: three unused names, and four references to a `react-hooks` rule whose plugin is not installed.

## Found in the live run

#### A. The roundabout arrow points left at almost every roundabout

`src/lib/maneuverIcon.ts:91-104` · bug · small job · high

Driving straight through Northwood Boulevard's roundabouts, the card shows a left arrow beside "2nd exit". Mapbox's `modifier` for a roundabout describes how the car enters the ring, which in New Zealand is always towards the left. On 20 routes around Christchurch the arrow was right for 3 of 54 roundabout turns: 43 straight-on exits and all 7 right turns showed left. One straight-on exit showed right because its text contained "right", which any street such as New Brighton Road will also trigger. The exit number in the text is correct.

**Fix:** use the exit angle Mapbox already sends in `bannerInstructions[].primary.degrees` (180 is straight on), and draw a clockwise ring with an arrow at that angle. Never look for "left" or "right" inside a street name. For offline routes, work the angle out from the route line.

#### B. The app's font is never loaded

`src/theme.ts:72`, `src/index.css` · visual · small job · medium

The theme asks for Poppins, but nothing in the app or the deploy scripts supplies it. On the PC, headings and numbers fell back to Arial Black while the text beside them was Arial, which is why "Settings" and "288 m" look like a different typeface. The car was offline, so which font it falls back to was not checked.

**Fix:** put the Poppins files for the weights in use in `public/` with `@font-face`, so it works with no signal. Delete the unused `.poppins-*` classes.

#### C. The other route is almost invisible on the map at dusk

`src/hooks/useRoute.ts:83` · visual · small job · medium

The route preview offers "Fastest" and "Shortest", but the second line is dark grey on a dark map and cannot be followed. **Fix:** a lighter line with a casing at dusk and night, and let a tap on the line choose it.

#### D. Settings uses under half the screen

`src/components/MapControls.tsx:317` · ux · small job · medium

Settings only opens when parked, yet it is capped at 45% of the height. Sound needs four screens of scrolling, Trips nearly four, and the map below sits unused. **Fix:** let it fill down to the music card. This also fixes finding 25.

#### E. Smaller things seen

- **Route times do not add up:** "19 min" beside "22 min, +2 min". Work out the difference from the rounded figures (`ConfirmNavDialog.tsx:36`).
- **Two time formats:** the preview says "10:04 PM", everything else says "10:04 pm" (`ConfirmNavDialog.tsx:23` lacks `en-NZ`).
- **Add a stop offers the place already being driven to**, twice: as "Work" and again as "Cathedral Square · 1 trip". The "1 trip" is counted when the route starts, not on arrival. Part of this was in the November review.
- **The streak tile is cut off:** "Smooth trips in a row · b…" on the Trips tab.
- **Small targets:** the volume sliders in Sound are 44 px (8 mm) and "Test" is 64 px high.
- **Phone, Stats:** the first card touches the Trips / Places / Stats buttons (`webapp/styles.css:159`), and "14 h 41 min" wraps and makes its row uneven.
- **Phone, map:** Mapbox's locate button is a 32 px white square on an otherwise dark screen.
- **Phone, trip page:** the route is drawn on a blank card. A map behind it would show where it went.

## Car app

### High

#### 1. Turn guidance freezes completely whenever the network answers slower than one GPS fix

`src/hooks/useNavigation.ts:136` · reliability · small job

Driving a route on a slow phone hotspot, or on Wi-Fi to a phone that has no signal. The distance to the turn stops counting, the instruction never advances, no turns are spoken and arrival never triggers. The car marker keeps moving, so it looks as if navigation is working. I ran the real hook with a stubbed network: at 0.2 s latency guidance advanced normally. At 1.5 s and 5 s latency, after 100 s at 58 km/h it was still on step 0 and no distance had ever been set.

**Fix:** Compute step, distance and time synchronously from the raw or smoothed position with locateOnRoute and drop the per-fix map-match request. Keep the 'trusted' path as it is.

#### 16. One tap on "Update" in the status bar rebuilds and restarts the app, even while driving

`src/components/ClockWeatherChip.tsx:140` · reliability · small job

A new commit is pushed and the car is online, so a highlighted "Update" button appears in the status bar mid-drive, about 1 cm from the phone button that is used while driving. A stray tap starts a full npm rebuild on the 2-core car computer (slowing the map), then kills the app at an arbitrary moment with guidance running. There is no question, no cancel and no parked check. If the ignition goes off part-way, the build can be left half written, which has already bricked the app once.

**Fix:** Hide or disable the button while moving or navigating, add a two-tap confirm, and refuse update:apply in the main process while moving. Build into a separate folder, sync, then swap it in, so an interrupted build cannot break the running app.

#### 41. A failed or interrupted update can never be retried, and the car then says it is up to date

`deploy/updater/update.sh:41` · reliability · small job

The owner taps Update on the hotspot. npm ci drops out, the build fails, or the ignition goes off during the build. The old app keeps running but the checkout has already moved to the new commit. 'Retry update' does nothing and fails again after 5 s. At the next 5-minute check or restart the bar goes back to 'Check for updates' / 'Up to date'. The fix never installs until another commit is pushed. If npm ci was the step that failed, node_modules can be left half installed and is not reinstalled for the next commit either, so later builds can fail too.

**Fix:** Write a stamp file (for example out/BUILT_COMMIT) only after a successful build and sync. Compare that with origin/master in both --check and the update path, instead of HEAD. Keep a second stamp with the package-lock hash after a successful npm ci, and reinstall whenever it does not match. Have the Retry button pass --force. Also show the built commit in Settings > System, because appVersion is always 1.0.0. a built-commit stamp written after build and sync, used by both --check and the update path, plus a lockfile-hash stamp for npm ci. Retry should pass --force.

#### 42. An update overwrites the only copy of the app, with no sync and no way back

`deploy/updater/update.sh:49` · reliability · medium job

The owner updates in the driveway and switches off within about half a minute of the restart, or while the packager is copying files into out/. On the next start app.asar and other files are empty or missing. The kiosk loop then relaunches a broken binary every second, and the car has no screen until someone rebuilds over SSH. An empty app.asar already happened once after a hand-run build on the car. The in-app updater has the same gap.

**Fix:** First, one line: after packaging, fail if `find out/brava-infotainment-linux-x64 -type f -size 0` lists app.asar, the binary or a .pak, then run `sync` before stopping the old app. The versioned folder with an atomic symlink and rollback can follow.

#### 43. Trip history, explored map and Pac-Man saves are renamed into place without being flushed to disk

`src/drivesMain.ts:54` · reliability · small job

The owner parks and turns the key. The checkpoint of the trip under way, or the history just written, is still only in memory. The file can come back empty or stale and the drive is gone. At boot the recovered trip is written to the history unflushed and the checkpoint is deleted straight after. A short start-stop (move the car, stop for fuel) can therefore lose the trip or damage the whole history.

**Fix:** Use a shared writeDurable as proposed, and also make drives:load and exploration:load fall back to .previous when the main file is empty or does not parse.

#### 44. A damaged history or explore file is never recovered, and a new copy of it is made every 15 seconds

`src/drivesMain.ts:39` · bug · small job

After a power cut leaves <profile>.json empty or cut short, the Trips screen stays empty for good. Every later drive stays in memory only and is lost at ignition off, although a good .previous file may sit beside it. While the app runs it also writes a new `.damaged-<time>` file every 15 s. That is 240 an hour, so a 3 MB truncated map uses about 700 MB an hour until the disk is full. Nothing on screen tells the owner.

**Fix:** When parsing fails, rename the bad file aside once and load `.previous` if it parses. If neither parses, start empty with the damaged copy kept. Only retry on real I/O errors, not on parse errors. Show a notice such as 'Trip history was damaged; restored from an earlier copy'. Keep at most 2 or 3 damaged and before-shrink copies. Also fsync the temp file before the rename, as writeDurable in musicDownloadMain.ts does, since that removes the main cause.

### Medium

#### 2. "Calculating route..." sticks forever if the car leaves the route while a stop is being looked up

`src/App.tsx:946` · bug · small job

A passenger picks a stop. While that request is still loading, the driver misses a turn. The search panel closes as if it had worked, but no stop card appears and the "Calculating route..." banner never goes away, even after End route. While it is stuck, "Update route" in the stops list is disabled, the Home and favourite pins do nothing, and destinations sent from the phone are never offered. Only another completed search or a restart clears it.

**Fix:** Use a separate counter for reroutes. Also have handleOffRoute's finally, or handleEndNavigation, clear routeBusy and selectingBuilding when it superseded a preview. Make onSelect return a boolean and keep the search panel open on false.

#### 3. A stop you just added can silently drop out of the route

`src/App.tsx:1124` · bug · small job

There are two ways to hit this. (a) A reroute is still loading when the passenger taps Add stop: its late answer replaces the new route with one that skips the stop. (b) A "faster route" offer was showing before the stop was added: it comes back after Add stop and never expires, and tapping Switch loads a route straight to the destination. Either way the stop is still pinned and listed, but guidance drives past it.

**Fix:** In handleConfirmNav add routeRequest.current++, setFasterOffer(null) and setIsRerouting(false). In check(), replace the early return for stops with setFasterOffer(null); return. In handleSwitchFaster, reset trafficStale and trafficMisses.

#### 4. Adding a stop while moving uses a route from where the car was, with no heading

`src/App.tsx:917` · bug · small job · already in an earlier review

A passenger adds a fuel stop at 80 km/h and confirms 20 seconds later. The route starts hundreds of metres back and may set off in the opposite direction. If a turn was passed meanwhile, guidance shows the wrong instruction, then says "Rerouting" and starts again. The detour minutes on the card can also include a U-turn that is not needed.

**Fix:** Pass `speedMs` and `headingDeg` whenever `navActive`, as `applyStops` does, and in the faster-route check. On confirm, if the car has moved more than about 100 m since the preview, accept the stop but request a fresh route from the current position, keeping the old route until it arrives.

#### 5. Leaving the route with no signal repeats "Rerouting" and an error every 10 seconds or so

`src/hooks/useNavigation.ts:123` · ux · small job

The driver takes a different road where there is no coverage and offline routing is not installed. The car says "Rerouting", dips the music, fails, shows a red error, and does it all again after 8 seconds, for as long as there is no signal. Closing the error only hides it until the next attempt.

**Fix:** Speak "Rerouting" once per departure from the route, and reset that when the car is back on a route. After a failure, back off (8, 20, 40, then 60 s) and retry at once on the `online` event. Replace the repeated error with one quiet, lasting notice such as "No signal. The route will update when it is back." announce once per departure from the route, back off after failures, retry on the online event, and show one lasting quiet notice instead of a repeated error.

#### 6. Traffic stops updating after the first stop, and an offline route never becomes a live one

`src/App.tsx:774` · bug · medium job · already in an earlier review

On a trip with stops, once the first stop is reached the arrival time, delays and closures stay frozen for the rest of the drive with no warning. Separately, a trip started without signal on offline routing keeps that route after signal returns: no traffic, closures, speed limits or lane guidance unless the car goes off route or a clearly faster road is offered.

**Fix:** Refresh from the current position and heading with the remaining stops, and adopt the answer when `routeDifference` (lib/fasterRoute.ts) says it is the same road. If `activeRoute.offline` is set and Mapbox answers, switch to that route. Record when traffic last updated, and show "Traffic not updating" based on its age rather than only on failed requests.

#### 7. The detour shown when adding a stop is too small, often "No detour"

`src/App.tsx:1549` · bug · small job

You are near the end of a long highway stretch and add a stop that really costs 10 minutes. The card says "No detour". With 5 km left of a 60 km, 40-minute step, the current formula gives minus 25 minutes.

**Fix:** Compare against `remainingTrip(maneuvers, currentStep, distanceToNextM, timeToNextS)` from lib/tripMetrics.ts, which the trip card already uses correctly. Take that reading when the preview is requested, so both sides start from the same place.

#### 8. Turn distances run about two seconds behind the car

`src/hooks/useNavigation.ts:133` · bug · small job

The card still says about 28 m to the turn when the car is already at it at 50 km/h, or about 56 m at 100 km/h. The instruction changes roughly two seconds after the turn, so the second of two close turns appears late. Spoken prompts come late by the same amount.

**Fix:** Project the raw fix with locateOnRoute, already computed as `seen` at :109, and use that for progress. Smooth `along` with speed if needed, and drop the averaging and the map-match call.

#### 9. Retry after a failed route clears the error but does not retry

`src/components/DestinationSearch.tsx:355` · bug · small job · already in an earlier review

On weak signal you tap Home or a frequent place and the route request fails. You tap Retry: the error disappears and nothing happens. After a typed search, Retry runs the search again instead of requesting the route, so the place has to be found and tapped a second time.

**Fix:** Remember the failed item in a ref inside `select`. If the error came from `select`, Retry should call `select(failedItem)`; otherwise keep today's behaviour. Clear the ref when the query or category changes.

#### 10. Choosing a place waits for its opening hours before the route is even requested

`src/lib/locationSearch.ts:190` · performance · medium job

On a slow hotspot, tapping a business or a fuel stop can sit on "Calculating route..." for up to 8 extra seconds. Press-and-hold on the map is worse: nothing shows on screen while the lookups run, and further presses are ignored without a message. With no signal it can also wait for the offline search server to start.

**Fix:** Return the coordinates and basic details at once, request the route, and add hours and photo to `pendingDest.details` when they arrive. In `pickLocation`, drop the pin and show "Finding this place..." on the press itself, run the name lookup alongside the route request, and let a new press replace the old one.

#### 15. Closing the "…" options while Add stop is open hides the search but leaves it running: keyboard stuck, closure and faster-route banners off for the rest of the trip

`src/App.tsx:1573` · bug · small job · **seen live**: the hidden search box is still open after the options are closed

While navigating, the owner or passenger taps "…" then Add stop (or the fuel icon), then taps "…" again to put it away. The search sheet vanishes. If the keyboard was up, it stays over the music and dock and types into an invisible box. If it was a fuel or food search, nothing looks wrong, but from then on no road-closed, incident, camera or faster-route banner appears until the options are opened and the search closed properly.

**Fix:** When toggling the tools shut, also close the panel and keyboard: if navToolsOpen is true, call menuRef.current.close(), otherwise setNavToolsOpen(true). Separately, let error-severity alerts show whatever openPanel is.

#### 17. Wi-Fi passwords containing symbols or an underscore cannot be typed on the car, and the password box opens out of sight

`src/components/InAppKeyboard.tsx:6` · bug · medium job

The owner parks at home and wants the car on home Wi-Fi (needed for the offline maps download). The on-screen keyboard has no ! @ # $ % & _ + = ? ' or any symbol page, and the kiosk has no other keyboard, so a password with any of these cannot be entered. Before that, tapping Connect on a network appears to do nothing: the password field is added at the very bottom of the panel, under every network and the Bluetooth tethering section, with no scroll to it. The field is also masked with no way to check what was typed.

**Fix:** Add a "?123" key that swaps the letter rows for symbols, including ' for names. In WifiPanel, render the password form directly under the chosen network's row, focus it, and add a Show button.

#### 18. Opening Notifications while navigating covers the ETA, End, mute and lane arrows; with a side dock its Close button is under the dock

`src/components/PhoneNotifications.tsx:197` · ux · medium job · **seen live**: the list covers the arrival time, mute and End

During guidance the only phone button is the one in the status bar. Tapping it drops a near full-width list over the trip card (arrival time, mute, recentre, End) and over the lower part of the turn card, where the second line of the road name and the lane arrows are. It stays until closed. With the dock on the right edge, the dock covers the list's right 100 px, including Close and part of Dismiss. With it on the left, it covers the avatars and the start of each row.

**Fix:** Render the list in the overlay's own flow after the trip card, or position it at the measured bottom of [data-top-overlay], and use App's insetLeft/insetRight instead of 24 px.

#### 19. "Could not update the route" stays on screen after the reroute has succeeded

`src/App.tsx:656` · bug · small job

The car leaves the route in a patch with no signal and the first reroute fails, so a red banner appears. About 8 seconds later the retry works and new guidance starts, but the banner still says "Could not update the route. Keeping your current route." It stays through the rest of the drive, past arrival, until someone hits its small close cross (44 px, 8 mm).

**Fix:** Call setRouteError(null) in handleOffRoute's success path and in handleEndNavigation and handleSwitchFaster.

#### 21. Dismissing a route warning only lasts until the next turn

`src/components/RouteAlerts.tsx:19` · bug · small job

Roadworks 12 km ahead put up a banner. The driver dismisses it with the cross. It returns after the next turn, and the one after that, all the way across town, so the driver keeps reaching for a small button while moving. It also returns after any camera warning comes and goes.

**Fix:** Keep a Set of dismissed alert ids in App, cleared when navigation ends as dismissedFaster already is. Filter routeAlerts by it before slice(0, 1), so the next warning shows instead. Make the cross 76 px or larger.

#### 22. A second message replaces the card while you are choosing a reply, so the tap lands on something else

`src/hooks/usePhoneLink.ts:105` · bug · small job

A message from one person is on the card and the driver has tapped Reply, showing the ready-made answers. A message from someone else arrives. The card switches to the new person, the answers are replaced by Read aloud and Reply in the same place, and the finger already on its way down hits those. The first reply is not sent and that chat is only in the list.

**Fix:** Keep `replyingTo` in the shared store, set by Reply and cleared on Cancel, close or finish. Skip the swap while it is set.

#### 23. Mute, recentre and End jump up and down as the turn card above them changes height

`src/components/NavigationCard.tsx:230` · ux · medium job

Driving with guidance, the driver reaches for mute or recentre just as lane arrows appear or a longer road name comes up. The whole row moves by 46 to 118 px, more than a button's height, so the tap lands on the stop card, the map or the wrong row. It moves again after the turn. A junction picture moves it by up to 240 px.

**Fix:** Reserve a constant height for the turn card during guidance: put lane arrows in a slot beside the distance figure, and overlay the junction image instead of stacking it. Alternatively, move the trip card's buttons to a fixed anchor just above the music card, which is also easier to reach.

#### 24. Green, amber and red text is hard to read in the day theme, including the live driving score and the playing song

`src/theme.ts:40` · visual · small job

On a bright day the driver cannot read the score and its 17 px "Over the limit" / "Hard brake" line (3 mm tall at 70 cm), "GPS lost" or "No fix" in the status bar, or whether a stop is open or closing soon. In the music library the playing song's title turns Spotify green and nearly vanishes, and rows give no pressed feedback.

**Fix:** Darken the day palette: success about #0F6B34 (5.3:1), warning about #7A4F0B (5.7:1), error about #B3261E (5.3:1). Use success.main instead of SPOTIFY_GREEN for text, and action.hover/action.selected instead of white alphas. Raise the HUD's second line to at least 22 px, and extend scripts/test-dashboard.mjs to these colours. but check filled error and success buttons and alert tints too, since the same palette entries are used as backgrounds with contrast text.

#### 28. A power cut during a download can leave empty song files that count as downloaded forever and stop playback

`src/musicDownloadDriver.py:177` · reliability · small job

The ignition goes off while a playlist is downloading. Songs saved in the last 30 seconds or so can come back as 0-byte files. On the next start they are counted as saved, the part finishes as complete, and later downloads hard-link the empty file into other playlists. When the car reaches one it shows 'This audio file could not be played' and the music stops, because playback does not move to the next song.

**Fix:** fsync the audio file, and its folder, before os.replace. Require st_size > 0 (better, a small minimum size) in the `already` and `reuse` checks and in songsOnCar/partSongs. In useLocalMusic, skip to the next queued song when one cannot be read or decoded, with a cap of about 3 failures in a row.

#### 29. 'Update' never retries songs that failed once: it finds the old part-done marker and skips the download

`src/musicDownloadMain.ts:303` · bug · small job

A playlist downloads as partial, say 45 of 50 songs. The owner taps Update, the 5 missing songs fail again because of a poor signal or YouTube refusing, and later taps Update on good Wi-Fi. It finishes at once with '5 of 50 songs could not be saved' and never tries to download them. Only removing the whole playlist or changing its songs gets out of this.

**Fix:** In updateInPlace, before runParts, remove part-done files that do not contain '0' when this is a new update rather than one resumed from update.json.

#### 30. A download gives up in a mobile dead spot because the hotspot's Wi-Fi link still counts as 'online'

`src/musicDownloadMain.ts:257` · reliability · small job

The car is downloading over the phone's hotspot and drives through an area with no mobile signal. The Wi-Fi link to the phone stays up, so every lookup fails, the part of 50 songs is marked finished, and the next parts fail the same way. After three empty parts the download ends as partial, or as failed if nothing was saved. The documented 'waits for the network to come back' never happens.

**Fix:** After a non-zero exit, probe a real address with a short timeout, and use the same probe in the wait loop. Do not write part-done when the probe fails.

#### 31. 'Music on start: Resume' can fire long after start and take over from music already playing on the car

`src/hooks/useSpotify.ts:815` · bug · small job

Resume is switched on and the owner sets off with no signal, so they start a downloaded playlist. Ten minutes later the hotspot gets data, the in-app Spotify player registers, and 3 seconds later the last Spotify song starts and the car's own music is paused. If they had chosen silence, music starts by itself mid-drive.

**Fix:** Resume only within a minute or two of launch. Mark resumedThisLaunch as soon as the user plays, pauses or picks anything from either source, for example by having useMusic call a cancelResume().

#### 32. One failed Spotify token renewal is not retried, leading to a false 'Tap Reconnect' or the player being torn down

`src/hooks/useSpotify.ts:353` · reliability · small job

About once an hour the token is renewed two minutes before it expires. If that moment falls in a dead spot, nothing tries again. The in-app player then keeps being given the expired token and shows 'Spotify needs new permissions. Tap Reconnect.', although the sign-in is fine. If the next renewal gets a server error or drops, the app treats Spotify as signed out and disconnects the player, so the music stops.

**Fix:** Use the same backoff retry in the token-present branch. In getOAuthToken, check EXPIRY_KEY and renew first when it has passed. In spotifyFetch, on a 401 with renewalRetryable true, throw a 'no connection' error and keep the token and player.

#### 33. A brief connection drop leaves 'Failed to fetch' on the music player for the rest of the drive

`src/hooks/useSpotify.ts:462` · ux · small job

The signal drops for a few seconds while the app loads the liked state, the queue or a playlist. The player then shows a warning line reading 'Failed to fetch' or 'Spotify is busy', with a Reconnect button when parked, while music plays normally. It stays there through later successful requests, and the library notice for it has no close button.

**Fix:** Clear network-type errors on any successful response. Do not raise visible errors for background GETs.

#### 34. Spotify is polled every second with no 429 backoff, and one failed poll blanks what is playing

`src/hooks/useSpotify.ts:689` · reliability · medium job

Whenever the in-app player is not the active one (idle after start, playing the car's own music, or following a phone), the app calls Spotify once a second all drive. That uses hotspot data and invites rate limiting. If Spotify answers 'busy' or one request fails, the song disappears from the card, previous and next are disabled, and it returns a moment later. Continuing to poll through a 429 can prolong the limit for search and playback too.

**Fix:** Use a self-rescheduling timer: 1 s while the in-app SDK player is active, about 3-5 s when remote, 15-30 s when idle or when local music is playing. Honour Retry-After for all requests. Tell a failed poll apart from a real 204, and keep the last track on failure.

#### 36. 'Add to queue' on a Spotify song while the car's own music plays cuts that music off, or appears to do nothing

`src/hooks/useMusic.ts:73` · bug · small job

A downloaded playlist is playing. A passenger searches and taps 'Add to queue' on a Spotify song. If Spotify is not active, the song starts at once and the car's playlist is paused. If Spotify is only paused, the button shows a tick but the song goes into Spotify's queue, which is not the queue being played or shown.

**Fix:** Wrap addToQueue in useMusic. When source is local, enqueue the on-car copy if there is one, otherwise throw the same message Passenger DJ uses.

#### 37. Switching driver keeps the previous driver's EQ, balance, voice and ducking levels until Settings > Sound is opened

`src/hooks/useMasterVolume.ts:24` · bug · small job

Two drivers have different bass, guidance volume or 'music while speaking' settings. After switching profile the sound does not change. It only changes when someone opens Settings > Sound, or after a restart, so guidance can be muted or loud for the wrong driver.

**Fix:** Call the three reload() methods in one effect keyed on the active profile id. Reload before any setter can run, because setWiring and setPosition write the whole old state into the new profile's keys.

#### 38. Stopping or setting off reloads the open library tab, blanking the list and losing your place

`src/components/MusicLibrary.tsx:478` · ux · small job

A passenger is scrolling playlists or albums. When the car changes between moving and stopped, the tab is fetched again. Albums, podcasts and audiobooks are replaced by a spinner, and playlists shrink back to the first 18, so the scroll position is lost. On a slow hotspot this can happen in every bit of stop-start traffic. The hourly token renewal does the same and also reloads an open playlist's songs.

**Fix:** Remove isDriving from the dependencies. Show the spinner only when the list is empty. Read the token through a ref in spotifyFetch so the callbacks stay stable across renewals.

#### 45. The profile list, Home/Work and favourites exist only in localStorage, and losing it orphans every trip and map file

`src/lib/profiles.ts:52` · reliability · medium job · **not fully proven**

If a power cut damages Chromium's localStorage database, the app starts with one new 'Driver' profile. Home, Work, favourites, the soundtrack, layouts and every other profile are gone. Trip history, explored map and Pac-Man progress look erased too, although their files are intact, because they are named after the old random profile id. A favourite or profile added shortly before switching off can be lost the same way.

**Fix:** Start with the cheap half: an fsynced mirror of brava-profiles, saved places and favourites, restored when brava-profiles is missing. Adopt an existing drives/*.json id before creating a new one.

#### 47. The updater's restart step does not know about the kiosk and fights its relaunch loop

`deploy/updater/update.sh:54` · bug · small job

On a car booted into the kiosk, a successful update leaves the old app running for about 10 s and then hard-kills it. The kiosk loop starts the new one a second later, and the script may kill that again, up to 11 times. It then launches a second copy itself. That copy either dies for lack of a display while the log says 'now running', or, if it can reach the display, runs beside the first with the same data folder.

**Fix:** In kiosk mode, send one SIGTERM and let the wrapper relaunch the app, skipping systemd-run. Add a single-instance lock.

#### 48. A renderer crash or React error leaves a dead screen until the ignition is cycled

`src/index.ts:93` · reliability · small job

Mid-drive the page process runs out of memory or crashes (mapbox, three.js, the voice model and Spotify share one renderer on a 7.6 GB machine), or a component throws while rendering. The panel goes blank with no controls. The kiosk loop does not help, because the main process is still alive and the loop only restarts the app when it exits.

**Fix:** In createWindow, handle webContents 'render-process-gone' (reason other than clean-exit) by reloading. After three crashes in a minute, call app.relaunch() and app.exit(). Append the reason to a small capped log file. Add a top-level error boundary with a large 'Restart screen' button that reloads itself after a few seconds. The saved trip (savedTrip.ts) and the .open.json checkpoint then let guidance and recording carry on.

#### 49. Tapping the Mapbox logo or credits opens a website window that cannot be closed

`src/hooks/useMapbox.ts:32` · bug · small job · **not fully proven**

In Clear view the bottom edge of the map is uncovered. A tap at the bottom right lands on '© Mapbox © OpenStreetMap Improve this map' and Electron opens the site in a second window. The kiosk has no title bar, no close button and no keyboard, and sway tiles the new window beside the app. The dashboard is squeezed to half the screen until the app or the car is restarted.

**Fix:** In createWindow call `mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))`, and block will-navigate to anything other than MAIN_WINDOW_WEBPACK_ENTRY. Set `pointer-events: none` on .mapboxgl-ctrl-logo and .mapboxgl-ctrl-attrib a in index.css, so the credits stay visible but cannot be tapped.

#### 51. Switching profile deletes the current driver's settings when storage is full

`src/lib/profiles.ts:81` · bug · small job

After months of exploring, stored suburb outlines, downloads and the soundtrack bring localStorage near its limit of about 5 million characters. The owner switches to a second driver and back, and Home, Work, favourites and every other setting are blank. There was no warning.

**Fix:** If stash returns false, return the state unchanged and show 'Not enough storage to switch'. Remove DATA_PREFIX+toId once its values are loaded, so settings are not held twice. Add brava-suburb-outlines, brava-suburb-misses and brava-trip-names to SHARED_KEYS, or better, move the outlines to a file like the explored map.

#### 74. Exploring new roads recounts every suburb's cells every 2 seconds on the interface thread

`src/hooks/useExploration.ts:113` · performance · medium job

On a road trip through new areas, the more the owner has explored the worse the map stutters, with a hitch about every 2 s while new ground is being uncovered.

**Fix:** Keep a per-suburb explored count updated from result.added, or recount only the suburb the car is in and refresh the full table when the Fog panel opens.

### Low

#### 11. Resuming a trip without signal retries forever, with no explanation and no way to cancel

`src/App.tsx:1115` · ux · small job

You start the car somewhere with no signal after stopping mid-trip. "Calculating route..." keeps flashing on and off without saying which trip it is or why. There is no cancel. During each attempt, taps on Home and favourite pins are ignored. If the place has no drivable route, it repeats until another destination is chosen or the app restarts.

**Fix:** Show a small card, "Carry on to X. Waiting for signal", with a Cancel button that calls `forgetTrip()`. Retry quietly without setting `routeBusy`, retry at once on the `online` event, and stop with a message when the error is "No drivable route" (`worthTryingOffline` already tells these apart). a cancellable 'Waiting for signal' card, retry on the online event, and stop on 'No drivable route'.

#### 20. Volume, Play/pause and Next tiles added to the dock can never be used: the hazard tape covers them too

`src/components/CarControls.tsx:355` · bug · small job

Customise dock offers Volume, Play / pause and Next track, which all work today. The owner adds them, taps Done, and the "under construction" cover drops over the whole dock and swallows every tap on them. Even a dock holding only working music tiles plus the hazard button is covered.

**Fix:** Cover only the cells of VEHICLE_TILES: draw the tape inside each such tile, or once per run of adjacent ones, and leave the music tiles live. That makes the dock useful now, with volume and next track in reach at the bottom.

#### 25. The last four or five Settings sections are below the edge with no sign that the list scrolls

`src/components/MapControls.tsx:331` · ux · small job · **seen live**: Bluetooth, Wi-Fi, Phone and System are below the edge

The owner opens Settings to join Wi-Fi, set up the phone or finish offline maps. The left list shows Display to Service and the top of GPS. Bluetooth, Wi-Fi, Phone and System are out of view and there is no scrollbar, while about 700 px of map below the sheet sits unused. Each section also has to be scrolled inside the same short window; System puts offline maps, downloads, routing, storage and power in one pane.

**Fix:** Use the 62vh height from DestinationSearch.tsx:243 when no keyboard is shown, and add a fade at the bottom edge.

#### 50. Spotify's remote script runs with full access to the car computer

`src/hooks/useSpotify.ts:770` · security · medium job

Each time the in-app player starts, a script is downloaded from sdk.scdn.co and run in the main window. That window has Node, so whatever the server or a compromised CDN returns can run commands, read the pairing code and Spotify token, and read all trip files. This is the one path found where outside content gets that power. Notifications, relay data, guest requests, search results and file tags are drawn as React text, and shell calls use execFile or spawn argument lists.

**Fix:** Load the SDK in a separate sandboxed window without Node and talk to it over IPC. A CSP meta tag is worth adding but would not stop this allowed host.

#### 52. Checking for updates with no signal says 'Up to date' and hides a waiting update

`deploy/updater/update.sh:23` · bug · small job

The owner taps 'Check for updates' out of range and is told 'Up to date'. If the Update button was already showing, one background check during a dropout makes it disappear until the next check that gets through.

**Fix:** Exit with code 2 when the fetch fails in --check. The app already maps an error to 'failed' and leaves the current state alone. Also delete the /tmp/brava-update.* copy with a trap on exit, since every 5-minute check leaves one behind.

#### 63. A destination is offered again on the next start if its removal did not reach the relay

`src/hooks/useRemoteDestination.ts:40` · bug · small job

The car shows a destination sent from the phone, but the signal drops just as it tells the relay. The phone says 'Waiting for the car' from then on, although the car has it. The next time the car starts, the same old destination pops up again, and this can repeat for up to seven days.

**Fix:** When a fetched destination's id is already in `handled`, call bridge.done(found.id) again instead of only returning. Keep the last handled id in localStorage so a restart does not offer it again.

#### 71. Ghost Race picks the shortest trip that shares the first 500 m, loses it, and never finds another ghost

`src/lib/raceGhost.ts:137` · bug · small job

The owner sometimes drives to the shop down the road and usually drives to work, both from home. On the way to work with no destination set, the ghost is the shop trip. When the car passes the shop turn the ghost disappears, and there is no race for the rest of the commute despite many earlier runs of it.

**Fix:** Keep the matcher alive and re-pick from the remaining candidates when the ghost is lost or finished. Prefer the route group driven most often.

#### 72. One GPS jump of up to 2 km permanently draws explored roads that were never driven

`src/lib/exploration.ts:211` · bug · small job

Leaving a car park building or tunnel, the receiver gives one position a kilometre or so away and then corrects. Fog of War clears a straight strip there and back across blocks never driven, and explored distance, suburb percentages and the heat map keep it for good. The only cure is resetting the whole map.

**Fix:** In addFix, hold back a step whose distance over elapsed time is above 70 m/s, and accept the new place only when the next fix agrees with it, starting a new line there instead of joining. Reuse the limit from drives.ts.

#### 73. The dock and music player redraw on every GPS fix because the message card defeats their memo

`src/App.tsx:1611` · performance · small job

While driving, the whole dock, including the player, is rendered again about once a second or more for no visible change, taking time from the map on the throttled 2-core computer.

**Fix:** Memoise the element, and also skip setTrack when nothing but the progress has changed, or move the progress into a small child, otherwise the dock still redraws every second during playback.

#### 75. The whole explored map is serialised every 30 s, parsed twice more by the main process, and rebuilt again for the phone

`src/hooks/useExploration.ts:234` · performance · large job

As the explored map grows over months, every half minute of driving on new roads costs a longer freeze, and a paired phone adds another rebuild about once a minute.

**Fix:** Skip the parsing: send the cell count with the save and remember the last count per file. Drop heatTotal from fogVersion, or round it coarsely. The journal and worker are not worth building yet.

#### 76. Offline, one missing Pac-Man tile stops the saved ones around it from loading

`src/hooks/usePacman.ts:199` · bug · small job

With no signal near the edge of an area driven before, the first tile that is not saved stops the load, so roads whose dots are already on disk stay empty. It retries 30 s later and stops at the same tile. On a slow connection each miss can also wait through several long timeouts first.

**Fix:** Remember failures per tile and `continue` to the next one instead of `break`. Load all tiles from disk before fetching any. Return before refreshStats when nothing is missing.


## Phone app and relay

### High

#### 55. One tap on Unpair in the car permanently deletes the whole logbook

`src/components/RemotePairing.tsx:54` · reliability · medium job

The owner loses a phone, or wants a fresh code, and taps Unpair on the car (or brushes it while in Settings > Phone). Every fill-up, service record, odometer reading, WOF/rego/service reminder and Business/Personal trip tag is gone for good. There is no confirmation. The screen only says 'Unpairing removes the online copy. Your trips and game progress stay on the car.' Unpairing on the car is also the only way to cut off a lost phone, so revoking access always costs the records.

**Fix:** Do the confirmation step on the car now, naming fuel, service and reminder records. Before DELETE /car, have the main process GET /logbook, write it to userData with fsync, and PUT it back under the next code created. That needs no new relay route.

#### 56. Opened with no signal, the phone app never shows where the car is parked

`webapp/app.ts:82` · bug · small job · **seen live**: the saved location was on the phone and the screen still said "Looking for it…"

The owner opens the app in a basement car park or a no-coverage area to find the car. The home screen stays on 'Looking for it…', with no 'Walk to car' button and 'Show on map' disabled. The last position is saved on the phone for exactly this case. The same happens if /config fails once while online, because nothing retries it until an 'online' event or a reload.

**Fix:** Split the position polling and its text and Walk link out of followCar and start it from start(), leaving only the shuttle layer and fly-to tied to the map. Keep the last Mapbox token in localStorage as a fallback, and retry loadMap on a timer.

### Medium

#### 35. The phone's 'Music for the car' list only has the first 18 playlists, and none if the first load failed

`src/hooks/usePhoneMusic.ts:34` · bug · small job

The owner opens the phone app to queue a playlist for download and it is not listed, because only the first 18 are sent unless someone scrolled the playlists in the car that session. If the car had no internet when it first tried, the phone gets just 'Liked songs' until the library is opened in the car.

**Fix:** Page through all playlists here (limit=50 until `next` is empty, up to the relay's 200 items) with a separate read that does not disturb the library's paging. Set `fetched` only after success, and do not send a list until the first load has worked.

#### 59. A place shared from Google Maps is lost offline, and waits for the whole map on slow data

`webapp/app.ts:90` · bug · small job

On Android the owner shares a place from Maps to Brava. With no signal, the browser's own offline page opens instead of the app, although the app can queue a destination for later. On a weak connection the app opens on the home screen and the shared place does not appear until every map tile has loaded, or never if the map fails. When it does appear, the first GPS fix can move the map away from it to the phone's own position.

**Fix:** Call receiveShared() from start(), since showPlace already copes without a map. In sw.js, answer navigations to `/` with a query from the cached `/` when the network fails, without storing the query. Skip locate.trigger() when a place is already chosen.

#### 60. A logbook entry typed without signal cannot be saved when signal returns

`webapp/logbook.ts:35` · bug · small job

At a petrol station with poor reception the owner opens the Car tab, opens 'Add a fill-up', types the odometer, litres and cost, and taps Save. It says they are offline. Signal comes back, but Save keeps saying 'You're offline' for as long as the form is open. Closing the form lets the next refresh redraw the card and wipe what was typed.

**Fix:** In save(), when `kept` is true, call read() again first. If the reply is live, apply the change to that fresh copy and save it. Only show the offline message if that read also fails.

#### 61. Saving the logbook from one phone overwrites entries added on another

`webapp/logbook.ts:79` · bug · small job

Two phones are paired (the relay allows five). One person adds a fill-up. The other has the Car tab open with a form already expanded, or comes back to an app left in the background, and saves a service entry. The first person's fill-up disappears with no warning.

**Fix:** Make save() take a function that is applied to a freshly read book. For full safety, have the relay reject a PUT whose `updated` value is stale.

#### 64. 'This tax year' and 'Everything' exports silently stop at 500 trips, or 20

`webapp/app.ts:460` · bug · small job

The owner exports the tax year for a business mileage claim. At five trips a day, 500 trips is about 100 days, so the earlier months are missing with nothing said except '500 trips.' If the older trips could not be loaded, or Export is tapped before they arrive, the file holds only the latest 20 trips and is still named as the full log.

**Fix:** Send all 1000 kept trips, using shorter keys or a higher size limit than 150,000 characters. Have the car include the date of its oldest trip, and show 'Only goes back to <date>' when the chosen range starts earlier. Disable Export until the history has loaded, and show an error if it fails. The smallest useful step is to disable Export until loadHistory succeeds and to warn when the oldest trip held is later than the start of the range.

#### 65. A dead zone mid-drive announces the trip as finished, and the real summary is never sent

`relay/notices.mjs:70` · bug · small job

On a long drive the car has no coverage for more than ten minutes. The phone gets a 'Trip finished' notification with only the distance so far. When the drive really ends, no summary comes. After a gap of 20 minutes or more it also says 'Your car is on', which looks like someone starting the car.

**Fix:** Store the end time and distance with each announced start. Announce again, with the same `trip` tag so it replaces the first, if the trip later finishes noticeably longer. Wait about 30 minutes before announcing an open trip. Skip 'Your car is on' when the last known trip was still open.

#### 67. On weak signal the app can sit on a blank screen, and old versions pile up on the phone

`webapp/static/sw.js:18` · performance · small job

With one bar of signal the owner opens the app and gets a blank screen until the network answers or gives up, although a full copy is on the phone. After the very first visit nothing has been saved yet, so opening it offline the second time fails. Each update also leaves another 2.7 MB script stored on the phone for good.

**Fix:** Serve hashed app.*.js files from the cache first. For `/`, race the network against a timeout of about 3 s and fall back to the cache. Store the page and its script at install. After a new index.html is saved, delete cached app.*.js files it does not name. Put cache.put in its own try. cache-first for hashed files, a network timeout for '/', precache at install, prune old scripts, and put cache.put in its own try.

#### 70. Logbook odometer and service reminders stall or go backwards when old trips are trimmed or deleted

`src/lib/logbook.ts:13` · bug · medium job

The owner enters the odometer once and relies on it for service, WoF and RUC distances. After a profile reaches 1,000 trips, each new trip drops an old one, so the estimated odometer barely moves. Clearing trip history or deleting a profile makes it drop, or freeze at the last reading. Distance-based reminders then arrive late or never.

**Fix:** Keep one car-wide distance total that only goes up, increased when a trip is filed and stored apart from the profiles, and send that as carDistanceM. Also carry the totals of trimmed trips forward in the drives file so all-time distance and hours in Trips stay right. On first run, seed it from the current sum.

### Low

#### 53. The pairing code and offline map marker can come back empty after a power cut

`src/remoteDestinationMain.ts:26` · reliability · small job

The owner pairs the phone, sees it work, and turns the car off. The pairing code file comes back empty, so the car says it is not paired and no longer collects destinations, while the phone still holds the old code and keeps sending. In the same way, offline maps that took half an hour to build can show as not downloaded and routing does not start, because its small marker file is empty.

**Fix:** Use one shared durable write helper for these files, and rebuild the marker from the data files present when it is missing.

#### 58. Two minutes without signal ends Passenger DJ for every passenger

`relay/guests.mjs:96` · bug · small job

The car passes through a dead spot longer than two minutes. Every passenger's page changes to 'This session has ended', hides the search box and stops checking. The car still has the session running and carries on when signal returns, but passengers must reload or scan again. A song asked for just before the gap says 'The car did not answer. Try again' after 30 s, yet the car still adds it later, so a retry queues it twice.

**Fix:** Return 503 for a stale row and 410 only when the row is missing. Keep the row longer than 5 minutes in clearGuests, and drop old requests in host().

#### 62. After the car unpairs, the phone keeps acting as if it is still paired

`relay/worker.mjs:101` · ux · small job

The owner unpairs on the car and creates a new code. A phone still on the old code shows no error: only 'No location from the car yet' and 'Nothing from the car yet. It arrives within a minute or so'. A destination sent from it says 'Waiting for the car' for a week. If one was already waiting at the time, the phone reports 'The car has it' because the row vanished.

**Fix:** On DELETE /car, leave a small tombstone row for that hash and answer 410 to later requests with it. In the phone app, turn a 410 into a 'The car ended this pairing. Scan the new code' screen. The tombstone also stops a late upload from the car recreating a location row.

#### 66. Sharing the live drive with a second person kills the first person's link

`webapp/journey.ts:68` · ux · small job

The owner shares the live drive with one person, then taps 'Share live drive' again to send it to another. The first person's page changes to 'This link has ended' with no warning to anyone. If the share sheet fails to open, for example because the request was slow and the phone's tap allowance ran out, the link is live but the owner never sees or copies it.

**Fix:** Keep the one-link rule. Store the token and expiry on the phone, share the same link again while it is live, and show Copy link when share() fails with anything but AbortError.


## Feature ideas

These build on code that already exists. They were not checked by the second group of reviewers.

#### 13. Save the route itself, so guidance carries on after a stop with no signal

Car · medium job

You stop for a break in the mountains with no coverage and turn the ignition off. On restart the car knows the destination but must fetch the route again, so there is no guidance until signal returns unless offline routing has been installed.

**How:** When a route is applied, write it to a file with the same write, sync and rename steps as `lastPositionMain.ts`. On resume, if the first fix is within 50 m of the saved line, load it through `applyRoute` and use `locateOnRoute` to find the place on it, starting the hint from the last saved position. Ask for a fresh route in the background when there is signal. Delete the file in `forgetTrip`.

#### 14. One-tap "Skip stop" after driving past a stop

Car · small job

The cafe is shut, so you drive on. Guidance keeps rerouting back to it until someone opens the stops list, removes it and taps Update route: three separate taps while moving.

**How:** When a reroute happens after the car came within about 300 m of the next stop and is now moving away, show a large "Skip [name]" button on `NextStopCard`. Reuse `applyStops` by letting it take a list of places instead of only `stopDraft`, passing the remaining stops and the destination. It already handles the route request, the saved trip and a failure that keeps the current route.

#### 26. Show "then …" on the turn card when the next turn follows straight after

Car · small job

At a roundabout followed at once by a left, or a right then an immediate left, the card shows only the first manoeuvre. The voice says "Then, turn left", but with guidance muted or missed, the driver learns of the second turn only after finishing the first. The upcoming list is behind a tap and closes itself after 5.5 s while driving.

**How:** When maneuvers[currentStep + 1].length * 1000 <= THEN_WITHIN_M and thenPhrase() for the following step is not null, show a small "Then" chip with that step's arrow at the right of the distance line, so the card does not get taller. Reuses getManeuverIcon, THEN_WITHIN_M and thenPhrase.

#### 27. Screen brightness and automatic night dimming

Car · medium job

At night on an unlit road, a 15.6 inch panel beside the driver runs at the same backlight level as in daylight. The only way to dim it is the monitor's own buttons. The theme switches to dark, but white elements stay full white (speed signs, map pins, QR codes).

**How:** Add a Brightness section in Settings, Display with Day and Night levels, reusing the Slider style from VoiceVolumes and usePersistentState per profile. Apply it from the main process beside systemMain.ts through ddcutil if the monitor supports it, otherwise through the compositor's gamma, not a dark overlay that would cost map frames. Switch level on useThemeMode().period, which already follows the sun and weather.

#### 39. Resume the car's own music after the ignition has been off

Car · medium job

The owner is listening to a downloaded playlist, stops for fuel and starts the car again. The queue, song and position are gone, and shuffle and repeat are reset. With 'Resume' switched on the app only ever starts Spotify, which may be neither what was playing nor reachable.

**How:** Save the last source, playlist key, song path, position (every 10-15 s and on each song change), shuffle and repeat, using a main-process write that is flushed like writeDurable. At start, show the song as paused, and if RESUME_KEY is on and the last source was local, start it straight away since it needs no network. This reuses playList, seek, playlistKey and the existing 'Music on start' setting.

#### 40. Offer the downloaded copy when the hotspot is connected but has no internet

Car · medium job

On a rural road the phone loses signal but its hotspot stays connected. Spotify runs out of buffer and goes quiet. The 'You're offline. Play the downloaded copy?' offer never appears, even though the same songs are on the car, and the library still behaves as online.

**How:** Move the reachability check into one small shared store that combines navigator.onLine with a real probe, run while Spotify is playing or after a request fails. Use it in useOnline, so the offer, the library's offline mode and the map agree. The existing offer and song matching then work unchanged.

#### 54. Back up trips, explored map and settings off the car, with a restore

Car and phone · large job

Months of trips, the explored map, Pac-Man progress, saved places and all profiles exist once, on one drive in a car whose power is cut every day. If that drive fails or the computer is replaced, they are gone, and there is no way to move them to a new one.

**How:** Add 'Back up' and 'Restore' in Settings > System. Bundle those folders and the settings mirror into one gzipped file, encrypted with a key shown only to the owner. Save it to a USB stick or send it to the paired phone over the existing relay connection, weekly, and only on the chosen home Wi-Fi (reuse MUSIC_NETWORK_KEY). Show the date of the last backup. On restore, check the file, keep the current data aside, and write durably.

#### 57. A destination sent while the car is navigating is silently held until the route ends

Car and phone · medium job

A passenger sends a cafe from the phone during a drive. The car shows nothing. The phone says 'Waiting for the car. It collects it when it is running with internet', although the car is running and online. The place then pops up after arrival, when it is no longer wanted. PREVIEW_QA_2026-12-17 suggests a similar passenger handoff.

**How:** Fetch during navigation too, and show a small card: 'From your phone: <name>' with Add stop, Later and Dismiss. Add stop calls the existing handleSearchSelect path, so the driver confirms once. Until then, change the phone's waiting text to say the car offers it once the current trip ends.

#### 68. Paste a Google Maps link into the phone's search box

Phone · small job

iPhones have no share target for web apps, so an iPhone user cannot send a place from Google Maps to Brava. Pasting the link into 'Where should the car go?' only searches for the web address as text.

**How:** Move the link handling out of receiveShared() into a function that takes text. Call it from the search submit and the paste event when the text contains http(s):// or geo:, and fall back to a normal search otherwise. Add 'or paste a Maps link' to the placeholder on iPhones.

#### 79. Weather where you are going, and rain on the way

Car and phone · medium job

The weather chip only knows the weather at the car. On a longer drive the owner and passengers would like to know whether it will be raining on arrival and roughly where rain starts.

**How:** When a route is confirmed, ask Open-Meteo for the hourly forecast at a few points along it, matched to the time the car should reach each. Show '14°, rain on arrival' beside the ETA and announce rain ahead once. Keep the last answer so it survives losing signal. While in ClockWeatherChip, map codes 85/86 to snow: they currently show as Storm.

#### 80. Offer the usual destination when the car starts

Car · medium job

On a weekday morning at home the owner nearly always drives to the same place, but still opens the search or a shortcut to get an ETA and traffic. One 'Work, 24 min' button at start-up would do it.

**How:** Score past trips that started near here at a similar time and day type. When one destination clearly leads, for example three or more trips and over half of them, show a single dismissible card while parked that opens the normal route preview. Hide it once a route is set or the car moves off.

#### 81. Suggest a scenic loop over roads not driven yet

Car · medium job

Fog of War shows what is left to explore but gives no help getting there. On a free afternoon the owner has to pick streets by eye. A 'Show me somewhere new, 30 min' button would turn the game into an actual drive.

**How:** In the Fog panel while parked, offer 30, 60 and 90 minutes. Try a few loops through the least-explored nearby areas using the existing multi-stop routing, score each by unexplored cells along it, and show the best in the normal route preview.

#### 82. Show trip names in the car, with a recap of longer drives

Car · small job

The phone lists trips as 'Home to shops', but the car's own Trips page shows them only by date, so finding a particular drive means opening rows. After a day out there is nothing for passengers to look back on together.

**How:** Pass tripName into the Trips panel and move tripTitle into src/lib so both use it. For trips over about an hour, add a recap card on arrival, while parked, with the route line, distance, new roads explored, dots eaten and the songs played along the way.

## Not checked

- The car itself: it was offline, so GPS, Bluetooth, audio, touch, the kiosk and the updater were only read in code.
- Spotify playback. The test copy was not signed in.
- A real phone. The phone app was run in a phone-sized Chrome window, not on iOS or Android.
- The Android notification app, which is not in this repo.
