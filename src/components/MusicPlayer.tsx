import React, { useEffect, useRef, useState } from "react";
import { useLibraryHeight } from "../hooks/useLibraryHeight";
import { Box, Slider, Typography } from "@mui/material";
import MusicNoteRounded from "@mui/icons-material/MusicNoteRounded";
import SkipPreviousRounded from "@mui/icons-material/SkipPreviousRounded";
import SkipNextRounded from "@mui/icons-material/SkipNextRounded";
import ReplayRounded from "@mui/icons-material/ReplayRounded";
import Forward30Rounded from "@mui/icons-material/Forward30Rounded";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import PauseRounded from "@mui/icons-material/PauseRounded";
import ShuffleRounded from "@mui/icons-material/ShuffleRounded";
import RepeatRounded from "@mui/icons-material/RepeatRounded";
import RepeatOneRounded from "@mui/icons-material/RepeatOneRounded";
import KeyboardArrowDownRounded from "@mui/icons-material/KeyboardArrowDownRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import LibraryMusicRounded from "@mui/icons-material/LibraryMusicRounded";
import FavoriteRounded from "@mui/icons-material/FavoriteRounded";
import FavoriteBorderRounded from "@mui/icons-material/FavoriteBorderRounded";
import type { Music } from "../hooks/useMusic";
import type { LocalMusic } from "../hooks/useLocalMusic";
import DriveButton from "./DriveButton";
import MusicLibrary from "./MusicLibrary";
import MasterVolume from "./MasterVolume";
import PassengerDjButton from "./PassengerDj";
import SpotifyAccountsButton from "./SpotifyAccountsButton";
import type { PassengerDj } from "../hooks/usePassengerDj";
import { useKeyboard } from "../contexts/KeyboardContext";
import { isPassing } from "../lib/spotifyRequests";

interface Props { music: Music; local: LocalMusic; isDriving: boolean; navigating?: boolean; onLibraryChange?: (open: boolean) => void; /** Closes the player; shown as an arrow in the header. */ onClose?: () => void; dj?: PassengerDj }
function formatTime(ms: number) {
 const seconds = Math.max(0, Math.floor(ms / 1000));
 return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
// The same filled, rounded look as the steppers in the dock below.
const STEP_BUTTON = { bgcolor: "surface.main", borderRadius: 3, "&:hover": { bgcolor: "surface.main" }, "& .MuiSvgIcon-root": { fontSize: 34 } } as const;
const TRANSPORT = { minHeight: 72, minWidth: 0, borderRadius: 3, "& .MuiSvgIcon-root": { fontSize: 44 } } as const;
/** The one music player: the same controls whether the song comes from Spotify or from the car. */
export default function MusicPlayer({ music, local, isDriving, navigating = false, onLibraryChange, onClose, dj }: Props) {
 const [libraryOpen, setLibraryOpen] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const [seekingMs, setSeekingMs] = useState<number | null>(null);
 const { hideKeyboard, isVisible: keyboard } = useKeyboard();
 const root = useRef<HTMLDivElement>(null);
 const library = useLibraryHeight(root, libraryOpen, navigating, keyboard);
 useEffect(() => { onLibraryChange?.(libraryOpen); return () => onLibraryChange?.(false); }, [libraryOpen]); // Not when the callback changes: that would report the library closed and open again.
 useEffect(() => () => hideKeyboard(), [hideKeyboard]);
 async function run(action: () => Promise<void>) {
  setError(null);
  try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Playback unavailable. Try again."); }
 }
 const { spotify, now: track } = music;
 const isLocal = music.source === "local";
 const problem = error || (isLocal ? local.error : spotify.error);
 const usable = isLocal || spotify.isConnected;
 return <Box ref={root} sx={{ display: "flex", flexDirection: "column", gap: 1.5, minHeight: 0 }}>
  {libraryOpen ? <Box sx={{ height: library.height - library.lift, mb: `${library.lift}px` }}><MusicLibrary music={music} local={local} isDriving={isDriving} onBack={() => { hideKeyboard(); setLibraryOpen(false); }} /></Box> : <>
   {/* Header: artwork, what is playing, the library, and the way out, all on one row. */}
   <Box sx={{ display: "flex", gap: 2, alignItems: "center", minWidth: 0 }}>
    <Box sx={{ width: 80, height: 80, borderRadius: 2, bgcolor: "action.hover", flexShrink: 0, overflow: "hidden", display: "grid", placeItems: "center" }}>
     {track?.art ? <Box component="img" src={track.art} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <MusicNoteRounded sx={{ fontSize: 56, color: "text.secondary" }} />}
    </Box>
    <Box sx={{ flex: 1, minWidth: 0 }}>
     <Typography noWrap sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.2 }}>{track?.title ?? "Your music"}</Typography>
     <Typography noWrap sx={{ fontSize: 24, color: "text.secondary" }}>{track ? [track.artists, track.album, isLocal ? "On this car" : ""].filter(Boolean).join(" · ") : spotify.isConnected ? "Nothing playing. Press play, or pick something in Library." : local.playlists.length ? "Pick something in Library, or connect Spotify while parked" : "Connect Spotify while parked"}</Typography>
    </Box>
    {!isLocal && spotify.isConnected && track && spotify.trackLiked !== null && <DriveButton color={spotify.trackLiked ? "primary" : "inherit"} aria-label={spotify.trackLiked ? "Remove from Liked Songs" : "Add to Liked Songs"} aria-pressed={spotify.trackLiked} onClick={() => void run(spotify.toggleLikeCurrent)} sx={{ ...STEP_BUTTON, flexShrink: 0, minHeight: 72, minWidth: 72 }}>{spotify.trackLiked ? <FavoriteRounded /> : <FavoriteBorderRounded />}</DriveButton>}
    <SpotifyAccountsButton disabled={isDriving} />
    {dj && spotify.isConnected && <PassengerDjButton dj={dj} />}
    {<DriveButton aria-label="Browse library" onClick={() => setLibraryOpen(true)} startIcon={<LibraryMusicRounded />} sx={{ ...STEP_BUTTON, flexShrink: 0, minHeight: 72, px: 2, fontSize: 22, fontWeight: 700 }}>Library</DriveButton>}
    {onClose && <DriveButton color="inherit" aria-label="Close music player" onClick={onClose} sx={{ ...STEP_BUTTON, flexShrink: 0, minHeight: 72, minWidth: 72 }}><KeyboardArrowDownRounded /></DriveButton>}
   </Box>
   {/* Problems are a quiet line under the header, with a way to fix them when parked. */}
   {problem && <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1, px: 1.5, py: 0.75, borderRadius: 2, bgcolor: "action.hover", border: "1px solid", borderColor: "warning.main" }}>
    <WarningAmberRounded aria-hidden sx={{ color: "warning.main", fontSize: 28, flexShrink: 0 }} />
    <Typography sx={{ flex: 1, minWidth: 0, fontSize: 22 }}>{problem}</Typography>
    {!isDriving && !isLocal && spotify.isConnected && !isPassing(problem) && <DriveButton variant="outlined" onClick={() => void run(spotify.connect)} sx={{ flexShrink: 0, minHeight: 56, px: 2 }}>Reconnect</DriveButton>}
   </Box>}
   {!usable ? <DriveButton variant="contained" disabled={isDriving || spotify.isLoading} onClick={() => void run(spotify.connect)}>{spotify.isLoading ? "Connecting…" : "Connect Spotify"}</DriveButton> : <>
    {track && <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
     <Typography sx={{ fontSize: 22, color: "text.secondary", minWidth: 56, fontVariantNumeric: "tabular-nums" }}>{formatTime(seekingMs ?? track.progressMs)}</Typography>
     <Slider aria-label="Seek" min={0} max={track.durationMs || 1} step={1000} value={Math.min(seekingMs ?? track.progressMs, track.durationMs || 1)} disabled={!track.durationMs}
      onChange={(_event, value) => {
       const ms = value as number;
       if (isLocal) local.seek(ms / 1000);
       else setSeekingMs(ms);
      }}
      onChangeCommitted={(_event, value) => {
       if (isLocal) return;
       const ms = value as number;
       setSeekingMs(null);
       void run(() => music.seek(ms));
      }}
      sx={{ flex: 1, height: 10, "& .MuiSlider-thumb": { width: 32, height: 32 }, "& .MuiSlider-rail": { width: "100%", opacity: 0.35 } }} />
     <Typography sx={{ fontSize: 22, color: "text.secondary", minWidth: 56, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{formatTime(track.durationMs)}</Typography>
    </Box>}
    {/* Transport: previous, play/pause and next are the big ones; podcasts/long audio (>=10 min) get -15s / +30s skip buttons. */}
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 1 }}>
     <DriveButton color={track?.shuffle ? "primary" : "inherit"} disabled={!track} aria-label="Shuffle" aria-pressed={track?.shuffle ?? false} onClick={() => void run(music.toggleShuffle)} sx={{ ...STEP_BUTTON, flex: "0 0 72px", minHeight: 64, minWidth: 0 }}><ShuffleRounded /></DriveButton>
     {track && track.durationMs >= 10 * 60 * 1000 && <DriveButton color="inherit" aria-label="Back 15 seconds" onClick={() => void run(() => music.skipBy(-15_000))} sx={{ ...STEP_BUTTON, minHeight: 72, minWidth: 0, flex: "0 0 84px", fontSize: 20, fontWeight: 800, gap: 0.25 }}><ReplayRounded sx={{ fontSize: 28 }} />15</DriveButton>}
     <DriveButton color="inherit" disabled={!track} aria-label="Previous track" onClick={() => void run(music.previous)} sx={{ ...STEP_BUTTON, ...TRANSPORT, flex: "0 0 112px" }}><SkipPreviousRounded /></DriveButton>
     <DriveButton variant="contained" aria-label={track?.playing ? "Pause music" : "Play music"} onClick={() => void run(track?.playing ? music.pause : music.play)} sx={{ ...TRANSPORT, flex: "0 0 150px" }}>{track?.playing ? <PauseRounded /> : <PlayArrowRounded />}</DriveButton>
     <DriveButton color="inherit" disabled={!music.canNext} aria-label="Next track" onClick={() => void run(music.next)} sx={{ ...STEP_BUTTON, ...TRANSPORT, flex: "0 0 112px" }}><SkipNextRounded /></DriveButton>
     {track && track.durationMs >= 10 * 60 * 1000 && <DriveButton color="inherit" aria-label="Forward 30 seconds" onClick={() => void run(() => music.skipBy(30_000))} sx={{ ...STEP_BUTTON, minHeight: 72, minWidth: 0, flex: "0 0 84px" }}><Forward30Rounded sx={{ fontSize: 38 }} /></DriveButton>}
     <DriveButton color={track?.repeat !== "off" && track ? "primary" : "inherit"} disabled={!track} aria-label={`Repeat ${track?.repeat ?? "off"}`} onClick={() => void run(music.cycleRepeat)} sx={{ ...STEP_BUTTON, flex: "0 0 72px", minHeight: 64, minWidth: 0 }}>{track?.repeat === "track" ? <RepeatOneRounded /> : <RepeatRounded />}</DriveButton>
    </Box>
    {/* The master volume: a wide slider with big buttons on its own row, so it can be set accurately. */}
    <MasterVolume variant="inline" />
   </>}
  </>}
 </Box>;
}
