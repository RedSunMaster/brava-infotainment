import React, { useCallback, useEffect, useState } from "react";
import { Box, CircularProgress, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import type { DownloaderStatus } from "../downloaderSetupMain";

interface Bridge { status(): Promise<DownloaderStatus>; install(): Promise<void> }
const bridge = (): Bridge | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { electronDownloader?: Bridge }).electronDownloader);
type Quality = "normal" | "low";
interface QualityBridge { quality(): Promise<Quality>; setQuality(quality: Quality): Promise<void> }
const downloads = (): QualityBridge | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { electronMusicDownload?: QualityBridge }).electronMusicDownload);
const QUALITIES: [Quality, string][] = [["normal", "Normal"], ["low", "Data saver"]];

/** Settings: installs what downloading Spotify music needs, and says what is missing. */
export default function DownloaderSettings({ isDriving }: { isDriving: boolean }) {
	const [status, setStatus] = useState<DownloaderStatus | null>(null);
	const refresh = useCallback(async () => { try { const next = await bridge()?.status(); if (next) setStatus(next); } catch { /* Asked again on the next check. */ } }, []);
	useEffect(() => { void refresh(); }, [refresh]);
	const [quality, setQuality] = useState<Quality>("normal");
	useEffect(() => { void downloads()?.quality().then(setQuality).catch((): void => undefined); }, []);
	const chooseQuality = (next: Quality) => { setQuality(next); void downloads()?.setQuality(next).catch((): void => undefined); };
	const installing = !!status?.installing;
	useEffect(() => {
		if (!installing) return;
		const timer = window.setInterval((): void => { void refresh(); }, 1500);
		return () => window.clearInterval(timer);
	}, [installing, refresh]);
	if (!bridge()) return null;
	const missing = status ? [!status.csvmusic && "CSVMusic", !status.ffmpeg && "FFmpeg", !status.deno && "Deno"].filter(Boolean).join(", ") : "";
	const install = async () => { await bridge()?.install(); await refresh(); };
	return <Box sx={{ display: "grid", gap: 1.25 }}>
		<Box>
			<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Music downloads</Typography>
			<Typography role="status" sx={{ fontSize: 20, color: "text.secondary" }}>
				{!status ? "Checking…" : installing ? "Installing. This can take several minutes; you can close Settings." : missing ? `Not set up. Missing: ${missing}.` : "Ready to download."}
			</Typography>
			{installing && <Typography noWrap sx={{ fontSize: 18, color: "text.secondary" }}>{status?.step}</Typography>}
			{!installing && status?.error && <Typography role="alert" sx={{ fontSize: 20, color: "warning.main" }}>{status.error}</Typography>}
		</Box>
		<DriveButton className="settings-option" variant={missing ? "contained" : "outlined"} disabled={!status || installing || isDriving} onClick={() => void install()} startIcon={installing ? <CircularProgress size={28} /> : undefined}>
			{installing ? "Installing…" : status && !missing ? "Reinstall downloader" : "Install downloader"}
		</DriveButton>
		<Typography sx={{ fontSize: 18, color: "text.secondary" }}>{isDriving ? "Install when parked." : "Needs the internet. Python and everything else are downloaded for you."}</Typography>
		{downloads() && <>
			<Typography sx={{ fontSize: 21, fontWeight: 700, mt: 1 }}>Download quality</Typography>
			<Box role="group" aria-label="Download quality" sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
				{QUALITIES.map(([value, text]) => <DriveButton key={value} className="settings-option" variant={quality === value ? "contained" : "outlined"} aria-pressed={quality === value} onClick={() => chooseQuality(value)}>{text}</DriveButton>)}
			</Box>
			<Typography sx={{ fontSize: 18, color: "text.secondary" }}>{quality === "low" ? "About 1.3 MB a song (48 kbps). Downloads about 2.5 times faster on a slow phone hotspot; sounds duller on a good stereo." : "About 3.5 MB a song (130 kbps)."} Applies from the next 50 songs.</Typography>
		</>}
	</Box>;
}
