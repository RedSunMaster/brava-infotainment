import React, { useEffect, useState } from "react";
import { Box, Dialog, Typography } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";
import BackspaceOutlined from "@mui/icons-material/BackspaceOutlined";
import BuildRounded from "@mui/icons-material/BuildRounded";
import LockOpenRounded from "@mui/icons-material/LockOpenRounded";
import EventRounded from "@mui/icons-material/EventRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import VisibilityOffRounded from "@mui/icons-material/VisibilityOffRounded";
import LockRounded from "@mui/icons-material/LockRounded";
import SpeedRounded from "@mui/icons-material/SpeedRounded";
import DriveButton from "./DriveButton";
import { useProfiles } from "../contexts/ProfileContext";
import { distanceText, PIN_LENGTH, PIN_TRIES, PIN_WAIT_MS, type ServiceVisit } from "../lib/serviceMode";
import type { DueTone } from "../lib/logbook";
import type { ServiceReminders } from "../hooks/useService";

const day = (at: number) => new Date(at).toLocaleDateString("en-NZ", { day: "numeric", month: "short" });
const clockTime = (at: number) => new Date(at).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" });
const duration = (ms: number) => { const minutes = Math.max(0, Math.round(ms / 60000)); return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`; };
const TONE: Record<DueTone, "success" | "warning" | "error" | null> = { ok: "success", soon: "warning", overdue: "error", unset: null };
const TONE_LABEL: Record<DueTone, string> = { ok: "OK", soon: "Soon", overdue: "Overdue", unset: "" };

/** A round badge holding an icon, tinted with a palette colour. */
function Badge({ icon, color = "primary", size = 56 }: { icon: React.ReactNode; color?: "primary" | "warning" | "error" | "success"; size?: number }) {
	return <Box aria-hidden sx={{ width: size, height: size, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center", color: `${color}.main`, bgcolor: (theme: Theme) => alpha(theme.palette[color].main, 0.16), "& .MuiSvgIcon-root": { fontSize: size * 0.55 } }}>{icon}</Box>;
}

/** A floating card over the map, in the same look as the other notices. */
const floating = { display: "flex", alignItems: "center", gap: 2, px: 2, py: 1.25, borderRadius: 4, bgcolor: (theme: Theme) => alpha(theme.palette.background.paper, 0.96), border: "1px solid", borderColor: "divider", boxShadow: 8, width: "min(760px, 100%)", justifySelf: "center" } as const;

/** A phone-style keypad for a four-digit PIN. Calls `onComplete` once the last digit is in, and clears itself. */
function PinPad({ title, hint, error, disabled = false, onComplete }: { title: string; hint?: string; error?: string | null; disabled?: boolean; onComplete: (pin: string) => void }) {
	const [digits, setDigits] = useState("");
	const press = (digit: string) => {
		if (disabled) return;
		const next = (digits + digit).slice(0, PIN_LENGTH);
		if (next.length === PIN_LENGTH) { setDigits(""); onComplete(next); } else setDigits(next);
	};
	const key = { width: 96, height: 96, minWidth: 0, minHeight: 0, p: 0, borderRadius: "50%", fontSize: 38, fontWeight: 600, bgcolor: "action.hover", "&:hover": { bgcolor: "action.selected" } } as const;
	return (
		<Box sx={{ display: "grid", gap: 1.5, justifyItems: "center" }}>
			<Typography sx={{ fontSize: 30, fontWeight: 800, textAlign: "center" }}>{title}</Typography>
			<Typography sx={{ fontSize: 20, color: error ? "error.main" : "text.secondary", textAlign: "center", minHeight: 30, maxWidth: 420 }} role={error ? "alert" : undefined}>{error ?? hint ?? ""}</Typography>
			<Box aria-label={`${digits.length} of ${PIN_LENGTH} digits entered`} role="status" sx={{ display: "flex", gap: 2.5, py: 1.5 }}>
				{Array.from({ length: PIN_LENGTH }, (_, i) => <Box key={i} sx={{ width: 20, height: 20, borderRadius: "50%", transition: "background-color 120ms", bgcolor: i < digits.length ? (error ? "error.main" : "primary.main") : "action.selected" }} />)}
			</Box>
			<Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 96px)", gap: 2 }}>
				{["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit => <DriveButton key={digit} color="inherit" disabled={disabled} onClick={() => press(digit)} sx={key}>{digit}</DriveButton>)}
				<Box />
				<DriveButton color="inherit" disabled={disabled} onClick={() => press("0")} sx={key}>0</DriveButton>
				<DriveButton color="inherit" aria-label="Delete a digit" disabled={disabled || !digits} onClick={() => setDigits(digits.slice(0, -1))} sx={{ ...key, bgcolor: "transparent" }}><BackspaceOutlined sx={{ fontSize: 34 }} /></DriveButton>
			</Box>
		</Box>
	);
}

/** Distance, top speed and time for one visit, as three tiles. */
function VisitStats({ visit }: { visit: ServiceVisit }) {
	const top = Math.round(visit.maxSpeedMs * 3.6);
	return (
		<Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
			{([["Driven", distanceText(visit.distanceM)], ["Top speed", top > 0 ? `${top} km/h` : "—"], ["Away", duration(visit.endedAt - visit.startedAt)]] as const).map(([label, value]) => (
				<Box key={label} sx={{ p: 1.25, borderRadius: 3, bgcolor: "action.hover", minWidth: 0 }}>
					<Typography noWrap sx={{ fontSize: 28, fontWeight: 800, lineHeight: 1.2 }}>{value}</Typography>
					<Typography noWrap sx={{ fontSize: 17, color: "text.secondary" }}>{label}</Typography>
				</Box>
			))}
		</Box>
	);
}

/** Settings → Service: what is due from the phone's logbook, and the switch into service mode. */
export function ServicePanel({ reminders, isDriving, onStarted }: { reminders: ServiceReminders; isDriving: boolean; onStarted: () => void }) {
	const { startService, lastVisit } = useProfiles();
	const [choosing, setChoosing] = useState<null | { first: string | null }>(null);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => { if (isDriving) setChoosing(null); }, [isDriving]);
	const { tiles, odometerKm, paired, loaded } = reminders;
	const note = !paired ? "Pair your phone in Settings → Phone, then add the dates in its Logbook." : !loaded ? "Reading the Logbook on your phone…" : null;

	if (choosing) return (
		<Box sx={{ display: "grid", gap: 2, justifyItems: "center", py: 1 }}>
			<PinPad
				title={choosing.first ? "Enter it again" : "Choose a PIN"}
				hint={choosing.first ? "To make sure it is right." : "Four digits. You need it to leave service mode, so keep it to yourself."}
				error={error}
				onComplete={pin => {
					if (!choosing.first) { setError(null); setChoosing({ first: pin }); return; }
					if (pin !== choosing.first) { setError("Those did not match. Choose a PIN again."); setChoosing({ first: null }); return; }
					if (!startService(pin)) { setError("Could not save service mode. Check available storage and try again."); return; }
					setChoosing(null);
					setError(null);
					onStarted();
				}}
			/>
			<DriveButton color="inherit" onClick={() => { setChoosing(null); setError(null); }} sx={{ minHeight: 64, px: 5, fontSize: 22 }}>Cancel</DriveButton>
		</Box>
	);

	return (
		<>
			<Box sx={{ display: "grid", gap: 1.25 }}>
				<Box sx={{ display: "flex", alignItems: "flex-end", gap: 2 }}>
					<Box sx={{ flex: 1, minWidth: 0 }}>
						<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Coming up</Typography>
						<Typography sx={{ fontSize: 20, color: "text.secondary" }}>{note ?? "From the Logbook on your phone."}</Typography>
					</Box>
					{odometerKm !== null && <Box sx={{ textAlign: "right" }}>
						<Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}>{odometerKm.toLocaleString("en-NZ")} km</Typography>
						<Typography sx={{ fontSize: 17, color: "text.secondary" }}>Odometer, about</Typography>
					</Box>}
				</Box>
				{tiles.length > 0 && <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
					{tiles.map(tile => {
						const tone = TONE[tile.tone];
						const loud = tone && tile.tone !== "ok" ? tone : null;
						return (
							<Box key={tile.title} sx={{ p: 1.5, borderRadius: 3, minWidth: 0, display: "grid", gap: 0.5, border: "1px solid", borderColor: loud ? `${loud}.main` : "divider", bgcolor: (theme: Theme) => loud ? alpha(theme.palette[loud].main, 0.1) : "transparent" }}>
								<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
									<Typography sx={{ flex: 1, fontSize: 19, fontWeight: 700, color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.5 }}>{tile.title}</Typography>
									{tone && <Box sx={{ px: 1, borderRadius: 2, fontSize: 15, fontWeight: 800, lineHeight: "26px", color: `${tone}.main`, bgcolor: (theme: Theme) => alpha(theme.palette[tone].main, 0.16) }}>{TONE_LABEL[tile.tone]}</Box>}
								</Box>
								<Typography noWrap sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.15, color: tile.tone === "unset" ? "text.disabled" : "text.primary" }}>{tile.value}</Typography>
								<Typography noWrap sx={{ fontSize: 17, color: "text.secondary" }}>{tile.detail}</Typography>
							</Box>
						);
					})}
				</Box>}
			</Box>
			<Box sx={{ display: "grid", gap: 2, p: 2, borderRadius: 4, bgcolor: "action.hover" }}>
				<Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
					<Badge icon={<BuildRounded />} size={64} />
					<Box sx={{ flex: 1, minWidth: 0 }}>
						<Typography sx={{ fontSize: 26, fontWeight: 800 }}>Service mode</Typography>
						<Typography sx={{ fontSize: 20, color: "text.secondary" }}>For when the car is at the garage or getting its WOF.</Typography>
					</Box>
				</Box>
				<Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
					{([["hide", <VisibilityOffRounded key="hide" />, "Hides your places, trips, music and messages"], ["lock", <LockRounded key="lock" />, "Locks Settings behind your PIN"], ["log", <SpeedRounded key="log" />, "Logs how far and fast it is driven"]] as const).map(([id, icon, text]) => (
						<Box key={id} sx={{ display: "flex", alignItems: "center", gap: 1, p: 1.25, borderRadius: 3, bgcolor: "background.paper", color: "text.secondary", "& .MuiSvgIcon-root": { fontSize: 28, color: "primary.main", flexShrink: 0 } }}>
							{icon}<Typography sx={{ fontSize: 17, lineHeight: 1.25 }}>{text}</Typography>
						</Box>
					))}
				</Box>
				<DriveButton variant="contained" disabled={isDriving} startIcon={<BuildRounded />} onClick={() => setChoosing({ first: null })} sx={{ minHeight: 80, fontSize: 24 }}>{isDriving ? "Park and end navigation first" : "Start service mode"}</DriveButton>
				{lastVisit && <Typography sx={{ fontSize: 18, color: "text.secondary", textAlign: "center" }}>Last used {day(lastVisit.startedAt)}: {distanceText(lastVisit.distanceM)} driven{lastVisit.maxSpeedMs > 0 ? `, top speed ${Math.round(lastVisit.maxSpeedMs * 3.6)} km/h` : ""}.</Typography>}
			</Box>
		</>
	);
}

/** Shown along the top while service mode is on, with the way out. */
export function ServiceBanner({ distanceM, isDriving }: { distanceM: number; isDriving: boolean }) {
	const { endService, serviceStartedAt } = useProfiles();
	const [open, setOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [wrong, setWrong] = useState(0);
	const [waitUntil, setWaitUntil] = useState(0);
	const [, tick] = useState(0);
	useEffect(() => { if (waitUntil <= Date.now()) return; const timer = window.setTimeout(() => { tick(n => n + 1); setError(null); }, waitUntil - Date.now()); return () => window.clearTimeout(timer); }, [waitUntil]);
	const waiting = waitUntil > Date.now();
	return (
		<>
			<Box role="status" sx={{ ...floating, borderColor: "warning.main" }}>
				<Badge icon={<BuildRounded />} color="warning" />
				<Box sx={{ flex: 1, minWidth: 0 }}>
					<Typography noWrap sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.2 }}>Service mode</Typography>
					<Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>{distanceText(distanceM)} driven{serviceStartedAt ? ` since ${clockTime(serviceStartedAt)}` : ""}</Typography>
				</Box>
				<DriveButton variant="contained" color="warning" startIcon={<LockOpenRounded />} disabled={isDriving} onClick={() => { setError(null); setOpen(true); }} sx={{ minHeight: 72, px: 3, borderRadius: 3 }}>Unlock</DriveButton>
			</Box>
			<Dialog open={open && !isDriving} onClose={() => setOpen(false)} disableEnforceFocus slotProps={{ paper: { sx: { borderRadius: 5, backgroundImage: "none", px: 5, py: 4 } } }}>
				<PinPad title="Enter your PIN" hint="To leave service mode." error={error} disabled={waiting}
					onComplete={pin => {
						try { if (endService(pin)) return; } catch { setError("Could not save changes. Try again."); return; }
						const tries = wrong + 1;
						setWrong(tries);
						if (tries % PIN_TRIES === 0) { setWaitUntil(Date.now() + PIN_WAIT_MS); setError(`Wrong PIN. Wait ${PIN_WAIT_MS / 1000} seconds.`); }
						else setError("Wrong PIN. Try again.");
					}} />
				<DriveButton color="inherit" onClick={() => setOpen(false)} sx={{ mt: 2, minHeight: 64, width: "100%", fontSize: 22 }}>Cancel</DriveButton>
			</Dialog>
		</>
	);
}

/** After unlocking: what the garage did with the car. */
export function ServiceSummary() {
	const { justEnded, dismissJustEnded } = useProfiles();
	if (!justEnded) return null;
	return (
		<Box role="status" sx={{ ...floating, display: "grid", gap: 1.5, p: 2 }}>
			<Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
				<Badge icon={<BuildRounded />} />
				<Box sx={{ flex: 1, minWidth: 0 }}>
					<Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.2 }}>Welcome back</Typography>
					<Typography sx={{ fontSize: 20, color: "text.secondary" }}>While the car was in service mode</Typography>
				</Box>
				<DriveButton variant="contained" onClick={dismissJustEnded} sx={{ minHeight: 64, px: 4 }}>Done</DriveButton>
			</Box>
			<VisitStats visit={justEnded} />
		</Box>
	);
}

// Dismissed for as long as the app runs, so it comes back at the next start-up.
let dueDismissed = false;

/** A heads-up while parked when the WOF, rego or a service is due soon or overdue. */
export function ServiceDueNotice({ reminders, show }: { reminders: ServiceReminders; show: boolean }) {
	const [dismissed, setDismissed] = useState(dueDismissed);
	const urgent = reminders.tiles.filter(tile => tile.tone === "soon" || tile.tone === "overdue");
	if (!show || dismissed || !urgent.length) return null;
	const overdue = urgent.some(tile => tile.tone === "overdue");
	const line = (tile: (typeof urgent)[number]) => tile.tone === "overdue" ? `${tile.title} ${tile.value}` : `${tile.title} in ${tile.value}`;
	return (
		<Box role="status" sx={{ ...floating, borderColor: overdue ? "error.main" : "warning.main" }}>
			<Badge icon={<EventRounded />} color={overdue ? "error" : "warning"} />
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography noWrap sx={{ fontSize: 24, fontWeight: 800, lineHeight: 1.2 }}>{urgent.map(line).join(" · ")}</Typography>
				<Typography noWrap sx={{ fontSize: 19, color: "text.secondary" }}>{urgent.map(tile => tile.detail).join(" · ")}</Typography>
			</Box>
			<DriveButton color="inherit" aria-label="Dismiss" onClick={() => { dueDismissed = true; setDismissed(true); }} sx={{ minWidth: 64, minHeight: 64, borderRadius: "50%", p: 0 }}><CloseRounded /></DriveButton>
		</Box>
	);
}
