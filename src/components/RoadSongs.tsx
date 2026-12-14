import React from "react";
import { Box, Dialog, Typography } from "@mui/material";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import DriveButton from "./DriveButton";
import type { Heard } from "../lib/soundtrack";

/** Asks the music player to play these songs (see CarControls). */
export const PLAY_SONGS_EVENT = "brava-play-songs";

/** What has played along the road that was tapped on the heat map. */
export default function RoadSongs({ songs, onClose }: { songs: Heard[] | null; onClose: () => void }) {
	// Spotify songs and the car's own files cannot be in one queue: play whichever there are more of.
	const spotify = (songs ?? []).filter((song) => song.uri.startsWith("spotify:"));
	const local = (songs ?? []).filter((song) => song.uri && !song.uri.startsWith("spotify:"));
	const playable = spotify.length >= local.length ? spotify : local;
	const play = () => {
		window.dispatchEvent(new CustomEvent<Heard[]>(PLAY_SONGS_EVENT, { detail: playable }));
		onClose();
	};
	return <Dialog open={!!songs} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="road-songs-title" slotProps={{ paper: { sx: { borderRadius: 3, backgroundImage: "none" } } }}>
		<Box sx={{ p: 2.5, display: "grid", gap: 2 }}>
			<Typography id="road-songs-title" sx={{ fontSize: 30, fontWeight: 800 }}>Songs on this road</Typography>
			{songs?.length ? <Box sx={{ display: "grid", gap: 1, maxHeight: "50vh", overflowY: "auto" }}>
				{songs.slice(0, 30).map((song) => <Box key={`${song.title}\n${song.artists}`}>
					<Typography noWrap sx={{ fontSize: 24, fontWeight: 700 }}>{song.title}</Typography>
					<Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>{[song.artists, song.times > 1 ? `${song.times} times` : "", `last ${new Date(song.last).toLocaleDateString("en-NZ", { day: "numeric", month: "short" })}`].filter(Boolean).join(" · ")}</Typography>
				</Box>)}
			</Box> : <Typography sx={{ fontSize: 22, color: "text.secondary" }}>Nothing yet. Songs are noted as you drive with music on.</Typography>}
			<Box sx={{ display: "flex", gap: 1 }}>
				{playable.length > 0 && <DriveButton variant="contained" startIcon={<PlayArrowRounded />} onClick={play} sx={{ minHeight: 72, flex: 1 }}>Play these</DriveButton>}
				<DriveButton color="inherit" variant="outlined" onClick={onClose} sx={{ minHeight: 72, flex: 1 }}>Close</DriveButton>
			</Box>
		</Box>
	</Dialog>;
}
