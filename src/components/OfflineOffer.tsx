import React, { useEffect, useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import { useOnline } from "../hooks/useOnline";
import type { LocalMusic, LocalTrack } from "../hooks/useLocalMusic";
import { matchesContext } from "../lib/offlineLibrary";
import { songKey } from "../lib/localLibrary";

interface Props { local: LocalMusic; localMode: boolean; contextUri?: string | null; trackName?: string; artists?: string; playing: boolean; onAccept: (tracks: LocalTrack[], index: number) => Promise<void> }

/** Finding out that there is no internet takes up to a minute and a half, and the player may have stopped by then. */
const RECENT_MS = 120_000;

/**
 * When the connection drops, offers the downloaded copy of what Spotify was playing; failing that, a download that has the
 * song that was playing, carrying on from it. Never switches by itself.
 */
export default function OfflineOffer({ local, localMode, contextUri, trackName, artists, playing, onAccept }: Props) {
	const online = useOnline();
	const [dismissed, setDismissed] = useState(false);
	useEffect(() => { if (online) setDismissed(false); }, [online]);
	// The track goes when Spotify signs out or says nothing is playing, so keep the last one seen.
	const last = useRef<{ contextUri?: string | null; trackName?: string; artists?: string } | null>(null);
	if (contextUri || trackName) last.current = { contextUri, trackName, artists };
	// Only when the music has just gone quiet for it. A song paused an hour ago is not missed in every valley without signal.
	const playedAt = useRef(-Infinity);
	useEffect(() => { if (!playing) return; playedAt.current = Infinity; return () => { playedAt.current = Date.now(); }; }, [playing]);
	const [missed, setMissed] = useState(false);
	useEffect(() => { setMissed(!online && Date.now() - playedAt.current < RECENT_MS); }, [online, playing]);
	const finished = local.playlists.filter(p => !p.downloading);
	// The downloaded file is named "Artist - Title", so the song is found by both; by title alone if Spotify gave no artist.
	const song = last.current?.trackName ? songKey(last.current.artists ? `${last.current.artists} - ${last.current.trackName}` : last.current.trackName) : "";
	const indexOf = (tracks: LocalTrack[]) => song ? tracks.findIndex(t => last.current?.artists ? songKey(t.name) === song : songKey(t.name).includes(song)) : -1;
	const match = finished.find(p => matchesContext(p.source, last.current?.contextUri)) ?? (song ? finished.find(p => indexOf(p.tracks) >= 0) : undefined);
	if (online || !missed || dismissed || localMode || !match) return null;
	const sameList = matchesContext(match.source, last.current?.contextUri);
	const accept = () => {
		setDismissed(true);
		void onAccept(match.tracks, Math.max(0, indexOf(match.tracks)));
	};
	return <Box role="status" data-map-obstruction sx={{ mx: 2, mb: 1.5, p: 1.5, display: "flex", gap: 1.5, alignItems: "center", bgcolor: "background.paper", border: "1px solid", borderColor: "divider", borderRadius: 3, boxShadow: 6 }}>
		<Typography sx={{ flex: 1, fontSize: 24 }}>{sameList ? <>You&apos;re offline. Play the downloaded copy of {match.name}?</> : <>You&apos;re offline. {last.current?.trackName} is on this car in {match.name}. Play from there?</>}</Typography>
		<DriveButton variant="contained" onClick={accept}>Play</DriveButton>
		<DriveButton onClick={() => setDismissed(true)}>Not now</DriveButton>
	</Box>;
}
