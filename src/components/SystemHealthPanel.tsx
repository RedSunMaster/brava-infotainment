import React, { useEffect, useState } from "react";
import { Box, LinearProgress, Typography } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";
import RestartAltRounded from "@mui/icons-material/RestartAltRounded";
import PowerSettingsNewRounded from "@mui/icons-material/PowerSettingsNewRounded";
import ExitToAppRounded from "@mui/icons-material/ExitToAppRounded";
import { ipcRenderer } from "electron";
import DriveButton from "./DriveButton";
import { formatBytes } from "../lib/offlineMaps";
import type { SystemHealth } from "../systemMain";

interface ElectronSystem {
	health(): Promise<SystemHealth>;
	power(action: "reboot" | "shutdown"): Promise<{ ok: boolean; error?: string }>;
}

const bridge = (): ElectronSystem | null =>
	typeof window === "undefined" ? null : ((window as unknown as { electronSystem?: ElectronSystem }).electronSystem ?? null);

function formatUptime(seconds: number): string {
	const mins = Math.floor(seconds / 60);
	if (mins < 60) return `${Math.max(1, mins)} min`;
	const hrs = Math.floor(mins / 60);
	if (hrs < 24) return `${hrs} h ${mins % 60} m`;
	const days = Math.floor(hrs / 24);
	return `${days} d ${hrs % 24} h`;
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: "warning" | "error" }) {
	return (
		<Box
			sx={{
				p: 1.5,
				borderRadius: 3,
				bgcolor: (t: Theme) => (tone ? alpha(t.palette[tone].main, 0.14) : alpha(t.palette.text.primary, 0.06)),
				border: "1px solid",
				borderColor: tone ? `${tone}.main` : "transparent",
				minWidth: 0,
			}}
		>
			<Typography
				noWrap
				sx={{
					fontSize: 26,
					fontWeight: 800,
					lineHeight: 1.15,
					fontVariantNumeric: "tabular-nums",
					color: tone ? `${tone}.main` : "text.primary",
				}}
			>
				{value}
			</Typography>
			<Typography noWrap sx={{ fontSize: 17, color: "text.secondary" }}>
				{label}
			</Typography>
		</Box>
	);
}

/** Settings → System: Car PC health (CPU temp, RAM, uptime), storage breakdown, and safe 2-tap power controls. */
export default function SystemHealthPanel({ isDriving }: { isDriving: boolean }) {
	const [health, setHealth] = useState<SystemHealth | null>(null);
	const [confirmPower, setConfirmPower] = useState<"reboot" | "shutdown" | null>(null);
	const [powerError, setPowerError] = useState<string | null>(null);

	useEffect(() => {
		const api = bridge();
		if (!api) return;
		let alive = true;
		const load = () => {
			void api.health().then((data) => { if (alive) setHealth(data); }).catch((): void => undefined);
		};
		load();
		const timer = window.setInterval(load, 10_000);
		return () => { alive = false; window.clearInterval(timer); };
	}, []);

	useEffect(() => {
		if (!confirmPower) return;
		const timer = window.setTimeout(() => setConfirmPower(null), 6000);
		return () => window.clearTimeout(timer);
	}, [confirmPower]);

	const triggerPower = async (action: "reboot" | "shutdown") => {
		if (confirmPower !== action) {
			setConfirmPower(action);
			setPowerError(null);
			return;
		}
		setConfirmPower(null);
		const res = await bridge()?.power(action);
		if (res && !res.ok) setPowerError(res.error ?? "Power action failed.");
	};

	const tempTone =
		health?.cpuTempC != null ? (health.cpuTempC >= 85 ? "error" : health.cpuTempC >= 75 ? "warning" : undefined) : undefined;
	const usedPct =
		health?.storage.freeBytes != null && health.storage.totalBytes
			? Math.min(100, Math.max(0, Math.round(((health.storage.totalBytes - health.storage.freeBytes) / health.storage.totalBytes) * 100)))
			: null;

	return (
		<>
			{health && (
				<Box sx={{ display: "grid", gap: 1.5 }}>
					<Box>
						<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Car computer</Typography>
						<Typography sx={{ fontSize: 20, color: "text.secondary" }}>
							Brava v{health.appVersion} · {health.platform === "linux" ? "Linux" : "Preview"}
						</Typography>
					</Box>
					<Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 1 }}>
						<Tile label="CPU temp" value={health.cpuTempC !== null ? `${health.cpuTempC}°C` : "—"} tone={tempTone} />
						<Tile
							label="Memory"
							value={`${(health.memoryUsedBytes / 1e9).toFixed(1)} / ${(health.memoryTotalBytes / 1e9).toFixed(0)} GB`}
						/>
						<Tile label="Uptime" value={formatUptime(health.uptimeSeconds)} />
					</Box>
				</Box>
			)}

			{health && (
				<Box sx={{ display: "grid", gap: 1.25 }}>
					<Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
						<Typography sx={{ fontSize: 25, fontWeight: 700, flex: 1 }}>Storage</Typography>
						{health.storage.freeBytes !== null && (
							<Typography sx={{ fontSize: 20, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
								{formatBytes(health.storage.freeBytes)} free
							</Typography>
						)}
					</Box>
					{usedPct !== null && (
						<LinearProgress
							variant="determinate"
							value={usedPct}
							color={usedPct >= 90 ? "error" : usedPct >= 75 ? "warning" : "primary"}
							sx={{ height: 12, borderRadius: 6 }}
						/>
					)}
					<Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 1 }}>
						<Tile label="Offline maps" value={health.storage.offlineMapsBytes > 0 ? formatBytes(health.storage.offlineMapsBytes) : "None"} />
						<Tile label="Offline music" value={health.storage.musicBytes > 0 ? formatBytes(health.storage.musicBytes) : "None"} />
						<Tile label="Free space" value={health.storage.freeBytes !== null ? formatBytes(health.storage.freeBytes) : "—"} />
					</Box>
				</Box>
			)}

			<Box sx={{ display: "grid", gap: 1.25 }}>
				<Box>
					<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Power & application</Typography>
					<Typography sx={{ fontSize: 20, color: "text.secondary" }}>
						{isDriving ? "Park the car to restart or shut down." : "Tap twice to confirm a restart or shut down."}
					</Typography>
				</Box>
				<Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
					<DriveButton
						className="settings-option"
						color={confirmPower === "reboot" ? "warning" : "inherit"}
						variant={confirmPower === "reboot" ? "contained" : "outlined"}
						disabled={isDriving || !health?.powerSupported}
						startIcon={<RestartAltRounded />}
						onClick={() => void triggerPower("reboot")}
					>
						{confirmPower === "reboot" ? "Confirm restart" : "Restart PC"}
					</DriveButton>
					<DriveButton
						className="settings-option"
						color="error"
						variant={confirmPower === "shutdown" ? "contained" : "outlined"}
						disabled={isDriving || !health?.powerSupported}
						startIcon={<PowerSettingsNewRounded />}
						onClick={() => void triggerPower("shutdown")}
					>
						{confirmPower === "shutdown" ? "Confirm shut down" : "Shut down"}
					</DriveButton>
					<DriveButton
						className="settings-option"
						color="error"
						variant="outlined"
						startIcon={<ExitToAppRounded />}
						onClick={() => ipcRenderer.send("app-quit")}
					>
						Exit app
					</DriveButton>
				</Box>
				{powerError && (
					<Typography role="alert" sx={{ fontSize: 19, color: "error.main" }}>
						{powerError}
					</Typography>
				)}
			</Box>
		</>
	);
}
