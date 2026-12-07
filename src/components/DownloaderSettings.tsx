import React, { useCallback, useEffect, useState } from "react";
import { Box, CircularProgress, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import type { DownloaderStatus } from "../downloaderSetupMain";

interface Bridge { status(): Promise<DownloaderStatus>; install(): Promise<void> }
const bridge = (): Bridge | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { electronDownloader?: Bridge }).electronDownloader);

/** Settings: installs what downloading Spotify music needs, and says what is missing. */
export default function DownloaderSettings({ isDriving }: { isDriving: boolean }) {
	const [status, setStatus] = useState<DownloaderStatus | null>(null);
	const refresh = useCallback(async () => { try { const next = await bridge()?.status(); if (next) setStatus(next); } catch { /* Asked again on the next check. */ } }, []);
	useEffect(() => { void refresh(); }, [refresh]);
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
	</Box>;
}
