import React, { useCallback, useEffect, useState } from "react";
import { Box, CircularProgress, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import { NEEDED_BYTES, PARTS, formatBytes, type OfflineMapsStatus, type OfflinePart } from "../lib/offlineMaps";
import { MAP_SOURCE_EVENT, offlineMapShown, readMapSourceSetting, writeMapSourceSetting, type MapSourceSetting } from "../lib/mapSource";

interface Bridge { status(): Promise<OfflineMapsStatus>; install(parts?: OfflinePart[]): Promise<void>; cancel(): Promise<void>; remove(): Promise<boolean> }
const bridge = (): Bridge | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { electronOfflineMaps?: Bridge }).electronOfflineMaps);

const NAMES: Record<OfflinePart, string> = { routing: "Directions", map: "Map", search: "Place search" };
const WHAT: Record<OfflinePart, string> = {
	routing: "Turn-by-turn routes with no signal.",
	map: "The map of New Zealand, shown when there is no signal.",
	search: "Addresses and places.",
};
const dated = (time?: number) => time ? new Date(time).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" }) : "";

/** Settings: downloads New Zealand for driving without signal, and shows what is ready. */
export default function OfflineMapsSettings({ isDriving }: { isDriving: boolean }) {
	const [status, setStatus] = useState<OfflineMapsStatus | null>(null);
	const [confirmRemove, setConfirmRemove] = useState(false);
	const [source, setSource] = useState<MapSourceSetting>(readMapSourceSetting);
	const [showingOffline, setShowingOffline] = useState(offlineMapShown);
	useEffect(() => {
		const update = () => { setSource(readMapSourceSetting()); setShowingOffline(offlineMapShown()); };
		window.addEventListener(MAP_SOURCE_EVENT, update);
		return () => window.removeEventListener(MAP_SOURCE_EVENT, update);
	}, []);
	const refresh = useCallback(async () => { try { const next = await bridge()?.status(); if (next) setStatus(next); } catch { /* Asked again on the next check. */ } }, []);
	useEffect(() => { void refresh(); }, [refresh]);
	const installing = !!status?.installing;
	useEffect(() => {
		if (!installing) return;
		const timer = window.setInterval((): void => { void refresh(); }, 1500);
		return () => window.clearInterval(timer);
	}, [installing, refresh]);
	if (!bridge()) return null;
	if (status && !status.supported) return null;

	const ready = status ? PARTS.filter(part => status.parts[part].ready) : [];
	const missing = status ? PARTS.filter(part => !status.parts[part].ready) : [];
	const used = status ? ready.reduce((sum, part) => sum + (status.parts[part].bytes ?? 0), 0) : 0;
	const lowSpace = status?.freeBytes !== undefined && status.freeBytes < NEEDED_BYTES;
	const act = async (action: () => Promise<unknown> | undefined) => { setConfirmRemove(false); await action(); await refresh(); };

	return <Box sx={{ display: "grid", gap: 1.25 }}>
		<Box>
			<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Offline maps</Typography>
			<Typography role="status" sx={{ fontSize: 20, color: "text.secondary" }}>
				{!status ? "Checking…"
					: installing ? `Setting up ${status.part ? NAMES[status.part].toLowerCase() : ""}. This takes about 25 minutes; you can close Settings and keep using the car.`
						: !ready.length ? "Not downloaded. Download New Zealand to get directions and search with no signal."
							: missing.length ? `Partly ready (${formatBytes(used)}).`
								: `Ready for all of New Zealand (${formatBytes(used)}).`}
			</Typography>
			{installing && <Typography noWrap sx={{ fontSize: 18, color: "text.secondary" }}>{status?.step}</Typography>}
			{!installing && status?.error && <Typography role="alert" sx={{ fontSize: 20, color: "warning.main" }}>{status.error}</Typography>}
		</Box>
		{status && <Box sx={{ display: "grid", gap: 0.5 }}>
			{PARTS.map(part => {
				const info = status.parts[part];
				const busy = installing && status.part === part;
				return <Box key={part} sx={{ display: "flex", gap: 1.5, alignItems: "baseline" }}>
					<Typography sx={{ fontSize: 20, fontWeight: 600, minWidth: 150 }}>{NAMES[part]}</Typography>
					<Typography sx={{ fontSize: 18, color: info.ready ? "text.secondary" : "text.disabled" }}>
						{busy ? "Setting up…" : info.ready ? `Ready, from ${dated(info.updated)}${part === "routing" && !status.routingRunning ? " (not running)" : ""}` : WHAT[part]}
					</Typography>
				</Box>;
			})}
		</Box>}
		{status?.parts.map.ready && <Box sx={{ display: "grid", gap: 0.75 }}>
			<Typography sx={{ fontSize: 20, fontWeight: 600 }}>Show the offline map</Typography>
			<Box role="radiogroup" aria-label="Show the offline map" sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
				{([["auto", "When there's no signal"], ["offline", "Always"]] as const).map(([value, label]) =>
					<DriveButton key={value} className="settings-option" role="radio" aria-checked={source === value} variant={source === value ? "contained" : "outlined"} onClick={() => writeMapSourceSetting(value)}>{label}</DriveButton>)}
			</Box>
			<Typography sx={{ fontSize: 18, color: "text.secondary" }}>
				{showingOffline ? "Showing the offline map now. Live traffic and 3D buildings come back with signal; places you discover are looked up then too." : "Showing the online map now."}
			</Typography>
		</Box>}
		{installing
			? <DriveButton className="settings-option" variant="outlined" onClick={() => void act(() => bridge()?.cancel())} startIcon={<CircularProgress size={28} />}>Stop setting up</DriveButton>
			: <DriveButton className="settings-option" variant={missing.length ? "contained" : "outlined"} disabled={!status || isDriving || lowSpace} onClick={() => void act(() => bridge()?.install(missing.length ? undefined : [...PARTS]))}>
				{!ready.length ? "Download New Zealand" : missing.length ? "Finish downloading" : "Update to the latest maps"}
			</DriveButton>}
		<Typography sx={{ fontSize: 18, color: "text.secondary" }}>
			{isDriving ? "Download when parked."
				: lowSpace ? `Needs about ${formatBytes(NEEDED_BYTES)} free while it sets up; ${formatBytes(status?.freeBytes ?? 0)} is free.`
					: "Use home Wi-Fi: downloads about 1 GB and keeps about 1.4 GB. Mapbox is still used whenever there is signal, for live traffic."}
		</Typography>
		{!installing && ready.length > 0 && (confirmRemove
			? <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
				<DriveButton className="settings-option" variant="contained" color="warning" onClick={() => void act(() => bridge()?.remove())}>Delete offline maps</DriveButton>
				<DriveButton className="settings-option" variant="outlined" onClick={() => setConfirmRemove(false)}>Keep them</DriveButton>
			</Box>
			: <DriveButton className="settings-option" variant="outlined" onClick={() => setConfirmRemove(true)}>Delete offline maps…</DriveButton>)}
	</Box>;
}
