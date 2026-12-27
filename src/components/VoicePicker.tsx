import React, { useSyncExternalStore } from "react";
import { Box, LinearProgress, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import { naturalVoice } from "../lib/naturalVoice";
import { VOICE_BYTES, VOICES, voiceTitle } from "../lib/voiceFiles";

/** One line on how the natural voice is doing. */
function line(status: typeof naturalVoice.status): string {
	if (status === "ready") return "Ready. Works with no signal.";
	if (status === "loading" || status === "idle") return "Getting ready…";
	if (status === "downloading") return `Downloading, ${naturalVoice.percent}%. It carries on after the car is switched off.`;
	if (status === "failed") return `It could not start. ${naturalVoice.error ?? ""}`.trim();
	return naturalVoice.error ?? `Not on the car yet. It is a one-time download of about ${Math.round(VOICE_BYTES / 1e7) * 10} MB, and starts by itself on the Wi-Fi chosen for the phone's music.`;
}

/** Settings → Sound: which natural voice speaks, and downloading it. Choosing one plays it. */
export default function VoicePicker({ onTest }: { onTest?: () => void }) {
	const status = useSyncExternalStore(naturalVoice.subscribe, () => naturalVoice.status);
	const voice = useSyncExternalStore(naturalVoice.subscribe, () => naturalVoice.voice);
	const percent = useSyncExternalStore(naturalVoice.subscribe, () => naturalVoice.percent);
	return <Box sx={{ display: "grid", gap: 1.25 }}>
		<Typography role="status" sx={{ fontSize: 20, color: status === "failed" || (status === "missing" && naturalVoice.error) ? "warning.main" : "text.secondary" }}>{line(status)}</Typography>
		{status === "downloading" && <LinearProgress variant="determinate" value={percent} sx={{ height: 12, borderRadius: 6 }} />}
		{status === "missing" && <DriveButton className="settings-option" variant="contained" onClick={() => naturalVoice.download()}>Download now</DriveButton>}
		{status === "failed" && <DriveButton className="settings-option" variant="contained" onClick={() => naturalVoice.load()}>Try again</DriveButton>}
		<Box role="group" aria-label="Voice" sx={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 1 }}>
			{VOICES.map((item) => <DriveButton key={item} className="settings-option" variant={item === voice ? "contained" : "outlined"} aria-pressed={item === voice} onClick={() => { naturalVoice.setVoice(item); if (status === "ready") onTest?.(); }} sx={{ px: "4px", minWidth: 0, whiteSpace: "nowrap" }}>{voiceTitle(item)}</DriveButton>)}
		</Box>
	</Box>;
}
