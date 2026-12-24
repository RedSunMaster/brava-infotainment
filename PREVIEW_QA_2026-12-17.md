# Brava preview QA, 17 December 2026

Tested revision `0232229` on Windows, Electron debug preview, portrait 1080 × 1920, Driver profile. No application code changed. The most important fixes are keeping a moving route current and making routing failures recoverable.

## Reproduced defects

### 1. Confirming a stop rewinds the simulated drive

**High for simulation. Real GPS impact needs a separate test.** Start a drive, open navigation options, select Food, pick a stop and wait six seconds before pressing Add stop. On the approach to Hussey Road the distance fell from 411 m to 359 m while the preview was open. Confirming took it back to 417 m and slowed the simulated car from 36 to 7 km/h. A fuel stop also moved the next turn from 36 m back to 94 m.

The normal-timing Food run reproduced the earlier result after the traffic overrides were disabled. In `src/App.tsx` around 1083–1115, confirmation applies the original preview route, resets progress and restarts simulation. In `src/hooks/useSimulation.ts`, travel starts at zero. Recalculate from the current fix when the car has moved, preserve speed and reject obsolete results. Test confirming after passing the proposed first turn as well as before it.

### 2. Retry clears a routing error without retrying the route

**High.** Open Navigate, choose a frequent destination with an empty search field and fail the directions response once. The partial offline installation couldn't supply a route. Restore normal responses and tap Retry. The error disappears and the list stays open. Reproduced twice. On the instrumented repeat there was one directions response before and after Retry. Selecting the same destination again produced response two and a valid two-route preview.

In `src/components/DestinationSearch.tsx` around 136–180 and 355, Retry reruns the search effect, which exits on an empty query. Preserve the failed selection and retry that operation. Test a saved place, a typed result and a stop independently.

### 3. A fresh faster route inherits an old traffic warning

**Medium.** Fail two traffic refreshes, return a successful faster alternative and press Switch. The route changed from 9.5 km and 17 minutes to 9.4 km and 6 minutes. The new route immediately showed “Traffic not updating” and “showing earlier conditions”. The faster offer had temporarily occupied the warning's space.

`handleSwitchFaster` in `src/App.tsx` around 821 changes the route without resetting the previous route's traffic failure count and stale flag. Scope freshness to the route and the timestamp of its last usable traffic data. Also test repeated successful responses with no matching geometry. Line 737 returns early in that case, so traffic can age without a warning. That last case is a code-review risk, not a separately reproduced failure.

### 4. Simulated and abandoned trips change the profile

**Medium.** Start a destination, add a stop, remove it, then end navigation before arrival. The airport and removed fuel stop each appeared as “1 trip”. The cafe showed two trips after one interrupted drive and one completed arrival. The preview also awarded exploration milestones for 1 km² and 10 km of roads. Simulated drives are explicitly excluded from the trip recorder but still feed exploration and frequent places. See `src/App.tsx` around 845 and 1087.

Use a disposable preview profile with a reset button. For everyday use, count confirmed visits on arrival or label route starts accurately. This run changed search history, frequent places and exploration progress. No pre-run backup was available to separate all test progress from prior data. No history was erased.

### 5. Two route tests fail in the normal Node environment

**Test infrastructure.** Node 24.20.0 ran all 59 test files. 475 of 477 passed, with no skips. Both failures in `scripts/test-route-progress.mjs` raised `ReferenceError: window is not defined` during map listener registration in `src/hooks/useRoute.ts`. They cover restoring traffic and alternative routes after delayed style loading. The route file passed all 13 tests with an EventTarget supplied. Add a scoped window fixture with cleanup and exercise the look-change event. The unmodified suite still fails.

PowerShell reproduction

```powershell
node --test --test-concurrency=4 (Get-ChildItem scripts/test-*).FullName
node --input-type=module -e "globalThis.window=new EventTarget();await import('./scripts/test-route-progress.mjs')"
```

## Interaction decisions

- At 44 km/h simulated, the stop keyboard accepted text. Music search opened at 47 km/h. Settings disappeared from the moving navigation menu and Spotify account switching was disabled. The source explicitly permits passenger destination entry. There was no passenger confirmation. Consider a lightweight passenger mode or phone handoff for typing.
- The music keyboard occupied the hazard and warmth positions. The vehicle strip already has a construction overlay that intercepted a direct hazard tap even with the keyboard closed. Invoking the component handlers changed preview fan, warmth, airflow, recirculation, demist, AC and hazard state. This does not establish working touch or vehicle control. Keep essential controls accessible during keyboard use before enabling the hardware.
- The offline map and place search reported ready, but directions had no explicit ready status. “Partly ready” and “Finish downloading” leave the driver to infer what works. Show a separate readiness result for routing and offer a short offline route check.

## Coverage and evidence

| Area | Live exercise and result |
| --- | --- |
| Search and guidance | Typed airport using on-screen keys, received eight results, selected both route choices and drove the slower 9.5 km option. Checked upcoming turns, overview, recentering, north/heading up, clear view, speed and limit changes, Keep route, End route and Cancel. |
| Traffic | Injected severe congestion, a stalled vehicle and 600 extra seconds into directions data. The incident appeared and ETA increased from 17 to 27 minutes. A normal refresh returned it to 17. Two failed updates produced the stale warning. A faster response offered a ten-minute saving and Switch changed the route. Refresh callbacks were invoked directly to shorten the wait. Real traffic accuracy and timer cadence remain unverified. |
| Stops and arrival | Fuel and Food returned eight results each with detour estimates. Checked opening hours, adding, moving a stop in both directions, removal and Update route. A separate 942 m drive with accelerated simulator frames reached “You have arrived”. Route layers cleared and the traffic layer remained. |
| Map | Primary, alternate, casing and traffic layers were present before and after the look-change event. Switched offline map on and back to automatic. This event check did not force an actual delayed terrain reload. |
| Settings | Opened Display, Sound, Driving, Places, Games, Trips, Service, GPS, Bluetooth, Wi-Fi, Phone and System. Exercised all time-of-day and weather choices, three dock positions, toll/ferry/unpaved preferences, and the plain, fog, dot game and ghost modes. Verified selections, not every rendered effect or game outcome. Restored the changed options. |
| Music | Browsed playlists, albums, podcasts, audiobook empty state, queue, search and downloads. Opened a five-track local playlist, played, advanced, checked queue order, went back, paused, toggled shuffle and cycled repeat. Volume stayed at zero. Sound quality and live streaming were not verified. |
| Profiles and devices | Inspected profile chooser, disconnected phone notifications, service screen, GPS diagnostics and device availability. GPS daemon was unreachable. Bluetooth and Wi-Fi controls reported car-computer-only support. |
| Automated coverage | Includes off-route deviation and cooldown, speed profiles, route progress, alerts, voice timing, games, saved trips, offline maps, media, phone, relay, service mode and display logic. These are isolated tests. |

The test used the running Electron renderer via DevTools, a mix of pointer input and programmatic control activation, real route/search responses and temporary in-memory overrides. No uncaught renderer errors were captured during the instrumented run. Reload removed the overrides. The dashboard was visible with no route or playback active.

## Remaining verification

1. Replay a moving GPS trace that misses a turn, enters a tunnel, recovers and passes a waypoint during confirmation. Verify current position, announcements, lane guidance, route line and ETA together. Off-route behavior was covered only by automated tests here.
2. Use an isolated profile with a complete offline installation. Disconnect networking, search, calculate a route, miss a turn, reconnect and verify fresh traffic. Exercise interrupted downloads and restart recovery.
3. On the car computer, verify GPS, Bluetooth, Wi-Fi, phone notifications, remote destination and passenger DJ, sound routing, audible instructions, real touch input and vehicle controls. Use test accounts for pairing, live playback and permission changes.
4. Use disposable data for profile edits, service PIN lock/unlock, resets, downloads, imports, deletion, application updates and power actions. These operations were not run on the existing installation.

## Suggested additions

1. A route replay tool with pause, speed controls, missed turns, injected incidents, GPS loss and a disposable profile. Save failing scenarios as repeatable regression tests.
2. A departure check showing offline routing availability, map age, GPS fix and traffic freshness. Explain what will work before leaving coverage.
3. A passenger handoff that sends a proposed stop from the phone, showing extra minutes, opening hours and a single confirmation on the dashboard.
