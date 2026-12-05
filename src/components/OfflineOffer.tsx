import React, { useEffect, useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import type { LocalMusic, LocalTrack } from "../hooks/useLocalMusic";
import { matchesContext } from "../lib/offlineLibrary";

interface Props { local: LocalMusic; localMode: boolean; contextUri?: string | null; trackName?: string; onAccept: (tracks: LocalTrack[], index: number) => Promise<void> }

/** When the connection drops, offers the downloaded copy of what Spotify was playing. Never switches by itself. */
export default function OfflineOffer({ local, localMode, contextUri, trackName, onAccept }: Props) {
	const [online, setOnline] = useState(() => navigator.onLine);
	const [dismissed, setDismissed] = useState(false);
	useEffect(() => {
		const update = () => { setOnline(navigator.onLine); if (navigator.onLine) setDismissed(false); };
		window.addEventListener("online", update);
		window.addEventListener("offline", update);
		return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
	}, []);
	// Spotify forgets the track once its requests start failing, so keep the last one seen.
	const last = useRef<{ contextUri: string; trackName?: string } | null>(null);
	if (contextUri) last.current = { contextUri, trackName };
	const match = local.playlists.find(p => matchesContext(p.source, last.current?.contextUri));
	if (online || dismissed || localMode || !match) return null;
	const accept = () => {
		const wanted = last.current?.trackName?.toLowerCase();
		const index = wanted ? match.tracks.findIndex(t => t.name.toLowerCase().includes(wanted)) : -1;
		setDismissed(true);
		void onAccept(match.tracks, Math.max(0, index));
	};
	return <Box role="status" data-map-obstruction sx={{ mx: 2, mb: 1.5, p: 1.5, display: "flex", gap: 1.5, alignItems: "center", bgcolor: "background.paper", border: "1px solid", borderColor: "divider", borderRadius: 3, boxShadow: 6 }}>
		<Typography sx={{ flex: 1, fontSize: 24 }}>You&apos;re offline. Play the downloaded copy of {match.name}?</Typography>
		<DriveButton variant="contained" onClick={accept}>Play</DriveButton>
		<DriveButton onClick={() => setDismissed(true)}>Not now</DriveButton>
	</Box>;
}
