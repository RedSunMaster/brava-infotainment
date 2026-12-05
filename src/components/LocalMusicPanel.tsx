import React, { useEffect, useState } from "react";
import { Box, Slider, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import MasterVolume from "./MasterVolume";
import type { LocalMusic, LocalPlaylist, LocalTrack } from "../hooks/useLocalMusic";

interface Props { music: LocalMusic; isDriving: boolean; onSpotify: () => void; onClose: () => void; beforePlay: () => Promise<void>; canResync: boolean; onResync: (playlist: LocalPlaylist) => Promise<void> }

const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const size = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
const row = { display: "flex", alignItems: "center", gap: 1 } as const;
const wide = { flex: 1, minWidth: 0, justifyContent: "flex-start", textAlign: "left" } as const;
const REPEAT_LABEL = { off: "Repeat off", all: "Repeat all", one: "Repeat one" } as const;

export default function LocalMusicPanel({ music, isDriving, onSpotify, onClose, beforePlay, canResync, onResync }: Props) {
	const [selected, setSelected] = useState<number | null>(null);
	const [showQueue, setShowQueue] = useState(false);
	const [confirmClear, setConfirmClear] = useState(false);
	const [syncing, setSyncing] = useState(false);
	const playlist = selected === null ? null : music.playlists[selected] ?? null;
	const { loadTags, queue, current } = music;
	// Names are read from the files only for the list on screen.
	useEffect(() => { void loadTags(showQueue ? queue : playlist?.tracks ?? []); }, [loadTags, showQueue, queue, playlist]);
	const title = (t: LocalTrack) => music.tags[t.path]?.title || t.name;
	const byline = (t: LocalTrack) => [music.tags[t.path]?.artist, music.tags[t.path]?.album].filter(Boolean).join(" · ");
	const label = (t: LocalTrack) => <Box sx={{ minWidth: 0 }}>
		<Typography noWrap sx={{ fontSize: 22 }}>{title(t)}</Typography>
		{music.tags[t.path]?.artist && <Typography noWrap sx={{ fontSize: 18, color: "text.secondary" }}>{music.tags[t.path]?.artist}</Typography>}
	</Box>;
	const prepare = async () => { try { await beforePlay(); return true; } catch { music.setError("Could not pause Spotify. Try again before playing offline music."); return false; } };
	const withSpotifyPaused = (action: () => Promise<void>): void => { void prepare().then(ok => ok ? action() : undefined); };
	const play = (index: number) => { if (playlist) withSpotifyPaused(() => music.playList(playlist.tracks, index)); };
	const total = Object.values(music.storage).reduce((sum, bytes) => sum + bytes, 0);
	const resync = async () => { if (!playlist) return; setSyncing(true); try { await onResync(playlist); } finally { setSyncing(false); } };

	return <Box sx={{ display: "grid", gap: 1 }}>
		<Box sx={{ ...row, flexWrap: "wrap" }}>
			<Typography sx={{ flex: 1, fontSize: 28, fontWeight: 800 }}>Offline music</Typography>
			<DriveButton onClick={onSpotify}>Spotify</DriveButton>
			<DriveButton onClick={onClose} aria-label="Close music player">Close</DriveButton>
		</Box>
		{music.download && <Box sx={row}>
			<Typography role="status" sx={{ flex: 1, fontSize: 20 }}>{music.download.name}: {music.download.message}</Typography>
			{music.download.state === "running"
				? <DriveButton onClick={() => void music.cancelDownload()}>Cancel download</DriveButton>
				: <DriveButton onClick={() => void music.dismissDownload()} aria-label="Dismiss download message">Dismiss</DriveButton>}
		</Box>}
		{music.error && <Typography role="alert" color="warning.main">{music.error}</Typography>}
		<Box sx={{ ...row, gap: 2, minWidth: 0 }}>
			{music.artUrl && <Box component="img" src={music.artUrl} alt="" sx={{ width: 80, height: 80, objectFit: "cover", borderRadius: 2, flexShrink: 0 }} />}
			<Box sx={{ minWidth: 0 }}>
				<Typography noWrap sx={{ fontSize: 26, fontWeight: 800 }}>{current ? title(current) : "Choose music to play"}</Typography>
				{current && byline(current) && <Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>{byline(current)}</Typography>}
			</Box>
		</Box>
		{current && <Box sx={{ ...row, gap: 2, px: 1 }}>
			<Typography sx={{ fontSize: 20 }}>{time(music.progress)}</Typography>
			<Slider aria-label="Seek" min={0} max={music.duration || 1} step={1} value={Math.min(music.progress, music.duration || 0)} disabled={!music.duration} onChange={(_event, value) => music.seek(value as number)} sx={{ flex: 1, height: 10, "& .MuiSlider-thumb": { width: 32, height: 32 } }} />
			<Typography sx={{ fontSize: 20 }}>{time(music.duration)}</Typography>
		</Box>}
		<Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
			<DriveButton disabled={!current} onClick={() => withSpotifyPaused(music.previous)}>Previous</DriveButton>
			<DriveButton variant="contained" disabled={!current} onClick={() => { if (music.playing) void music.pause(); else withSpotifyPaused(music.play); }}>{music.playing ? "Pause" : "Play"}</DriveButton>
			<DriveButton disabled={!queue.length && !(music.repeat === "all" && current)} onClick={() => withSpotifyPaused(music.next)}>Next</DriveButton>
			<DriveButton variant={music.shuffle ? "contained" : "outlined"} aria-pressed={music.shuffle} onClick={music.toggleShuffle}>Shuffle</DriveButton>
			<DriveButton variant={music.repeat === "off" ? "outlined" : "contained"} onClick={music.cycleRepeat}>{REPEAT_LABEL[music.repeat]}</DriveButton>
			<DriveButton onClick={() => { setShowQueue(!showQueue); setSelected(null); }}>Queue ({queue.length})</DriveButton>
			<MasterVolume variant="inline" />
		</Box>
		{showQueue ? <>
			<DriveButton onClick={() => setShowQueue(false)}>Back to library</DriveButton>
			{queue.map((t, i) => <Box key={`${t.path}-${i}`} sx={row}><Box sx={{ flex: 1, minWidth: 0 }}>{label(t)}</Box><DriveButton onClick={() => music.removeQueue(i)} aria-label={`Remove ${title(t)} from queue`}>Remove</DriveButton></Box>)}
		</> : playlist ? <>
			<Box sx={row}>
				<DriveButton onClick={() => setSelected(null)}>Back</DriveButton>
				<Typography noWrap sx={{ flex: 1, fontSize: 24 }}>{playlist.name}</Typography>
				{playlist.source && <DriveButton disabled={!canResync || syncing} onClick={() => void resync()}>{syncing ? "Preparing…" : "Re-sync"}</DriveButton>}
				<DriveButton onClick={() => play(0)}>Play playlist</DriveButton>
			</Box>
			{playlist.tracks.map((t, i) => <Box key={`${t.path}-${i}`} sx={row}><DriveButton onClick={() => play(i)} sx={wide}>{label(t)}</DriveButton><DriveButton onClick={() => music.enqueue(t)} aria-label={`Add ${title(t)} to queue`}>+ Queue</DriveButton></Box>)}
		</> : <>
			<Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
				<DriveButton disabled={isDriving} onClick={() => void music.importFiles()}>Import music files</DriveButton>
				<DriveButton disabled={isDriving} onClick={() => void music.importPlaylist()}>Import M3U playlist</DriveButton>
			</Box>
			{!music.playlists.length && <Typography>Import MP3s or an M3U playlist while parked.</Typography>}
			{music.playlists.map((p, i) => <Box key={p.downloadId ?? `${p.name}-${i}`} sx={row}>
				<DriveButton onClick={() => setSelected(i)} sx={wide}>{p.name} ({p.tracks.length}){p.downloadId && music.storage[p.downloadId] ? ` · ${size(music.storage[p.downloadId])}` : ""}</DriveButton>
				<DriveButton disabled={isDriving} onClick={() => music.removePlaylist(i)} aria-label={`Remove ${p.name} from library`}>Remove</DriveButton>
			</Box>)}
			{total > 0 && <Box sx={row}>
				<Typography sx={{ flex: 1, fontSize: 20 }}>Downloads use {size(total)}</Typography>
				{confirmClear ? <>
					<DriveButton color="error" disabled={isDriving} onClick={() => { setConfirmClear(false); void music.clearDownloads(); }}>Delete all downloads</DriveButton>
					<DriveButton onClick={() => setConfirmClear(false)}>Keep</DriveButton>
				</> : <DriveButton disabled={isDriving || music.download?.state === "running"} onClick={() => setConfirmClear(true)}>Clear downloads</DriveButton>}
			</Box>}
		</>}
	</Box>;
}
