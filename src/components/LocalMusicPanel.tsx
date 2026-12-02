import React, { useState } from "react";
import { Box, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import MasterVolume from "./MasterVolume";
import type { LocalMusic } from "../hooks/useLocalMusic";

export default function LocalMusicPanel({ music, isDriving, onSpotify, onClose, beforePlay }: { music: LocalMusic; isDriving: boolean; onSpotify: () => void; onClose: () => void; beforePlay: () => Promise<void> }) {
 const [selected, setSelected] = useState<number | null>(null);
 const [showQueue, setShowQueue] = useState(false);
 const playlist = selected === null ? null : music.playlists[selected];
 const prepare = async () => { try { await beforePlay(); return true; } catch { music.setError("Could not pause Spotify. Try again before playing offline music."); return false; } };
 const play = async (index: number) => { if (!playlist || !await prepare()) return; await music.playList(playlist.tracks, index); };
 return <Box sx={{ display: "grid", gap: 1 }}>
  <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
   <Typography sx={{ flex: 1, fontSize: 28, fontWeight: 800 }}>Offline music</Typography>
   <DriveButton onClick={onSpotify}>Spotify</DriveButton><DriveButton onClick={onClose} aria-label="Close music player">Close</DriveButton>
  </Box>
  {music.download && <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}><Typography role="status" sx={{ flex: 1, fontSize: 20 }}>{music.download.name}: {music.download.message}</Typography>{music.download.state === "running" ? <DriveButton onClick={() => void music.cancelDownload()}>Cancel download</DriveButton> : <DriveButton onClick={() => void music.dismissDownload()} aria-label="Dismiss download message">Dismiss</DriveButton>}</Box>}
  {music.error && <Typography role="alert" color="warning.main">{music.error}</Typography>}
  <Typography sx={{ fontSize: 23 }}>{music.current?.name || "Choose music to play"}{music.current && ` · ${Math.floor(music.progress / 60)}:${String(Math.floor(music.progress % 60)).padStart(2, "0")}`}</Typography>
  <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
   <DriveButton variant={music.shuffle ? "contained" : "outlined"} aria-pressed={music.shuffle} onClick={music.toggleShuffle}>Shuffle</DriveButton>
   <DriveButton variant="contained" disabled={!music.current} onClick={() => void (music.playing ? music.pause() : prepare().then(ok => ok ? music.play() : undefined))}>{music.playing ? "Pause" : "Play"}</DriveButton>
   <DriveButton disabled={!music.queue.length} onClick={() => void prepare().then(ok => ok ? music.next() : undefined)}>Next</DriveButton>
   <DriveButton onClick={() => { setShowQueue(!showQueue); setSelected(null); }}>Queue ({music.queue.length})</DriveButton>
   <MasterVolume variant="inline" />
  </Box>
  {showQueue ? <><DriveButton onClick={() => setShowQueue(false)}>Back to library</DriveButton>{music.queue.map((t, i) => <Box key={`${t.path}-${i}`} sx={{ display: "flex", alignItems: "center" }}><Typography sx={{ flex: 1 }}>{t.name}</Typography><DriveButton onClick={() => music.removeQueue(i)} aria-label={`Remove ${t.name} from queue`}>Remove</DriveButton></Box>)}</> : playlist ? <>
   <Box sx={{ display: "flex", gap: 1 }}><DriveButton onClick={() => setSelected(null)}>Back</DriveButton><Typography sx={{ flex: 1, fontSize: 24 }}>{playlist.name}</Typography><DriveButton onClick={() => void play(0)}>Play playlist</DriveButton></Box>
   {playlist.tracks.map((t, i) => <Box key={`${t.path}-${i}`} sx={{ display: "flex", alignItems: "center" }}><DriveButton onClick={() => void play(i)} sx={{ flex: 1, justifyContent: "flex-start", textAlign: "left" }}>{t.name}</DriveButton><DriveButton onClick={() => music.enqueue(t)} aria-label={`Add ${t.name} to queue`}>+ Queue</DriveButton></Box>)}
  </> : <>
   <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}><DriveButton disabled={isDriving} onClick={() => void music.importFiles()}>Import music files</DriveButton><DriveButton disabled={isDriving} onClick={() => void music.importPlaylist()}>Import M3U playlist</DriveButton></Box>
   {!music.playlists.length && <Typography>Import MP3s or an M3U playlist while parked.</Typography>}
   {music.playlists.map((p, i) => <Box key={`${p.name}-${i}`} sx={{ display: "flex", alignItems: "center" }}><DriveButton onClick={() => setSelected(i)} sx={{ flex: 1, justifyContent: "flex-start" }}>{p.name} ({p.tracks.length})</DriveButton><DriveButton disabled={isDriving} onClick={() => music.removePlaylist(i)} aria-label={`Remove ${p.name} from library`}>Remove</DriveButton></Box>)}
  </>}
 </Box>;
}
