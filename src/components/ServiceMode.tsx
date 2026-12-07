import React, { useEffect, useState } from "react";
import { Box, Dialog, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import BackspaceRounded from "@mui/icons-material/BackspaceRounded";
import BuildRounded from "@mui/icons-material/BuildRounded";
import LockRounded from "@mui/icons-material/LockRounded";
import EventRounded from "@mui/icons-material/EventRounded";
import DriveButton from "./DriveButton";
import QuietNotice from "./QuietNotice";
import { useProfiles } from "../contexts/ProfileContext";
import { distanceText, PIN_LENGTH, PIN_TRIES, PIN_WAIT_MS, visitSummary } from "../lib/serviceMode";
import type { ServiceReminders } from "../hooks/useService";

const day = (at: number) => new Date(at).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" });

/** A big-key number pad for a four-digit PIN. Calls `onComplete` once the last digit is in, and clears itself. */
function PinPad({ title, hint, error, disabled = false, onComplete }: { title: string; hint?: string; error?: string | null; disabled?: boolean; onComplete: (pin: string) => void }) {
	const [digits, setDigits] = useState("");
	const press = (digit: string) => {
		if (disabled) return;
		const next = (digits + digit).slice(0, PIN_LENGTH);
		if (next.length === PIN_LENGTH) { setDigits(""); onComplete(next); } else setDigits(next);
	};
	return (
		<Box sx={{ display: "grid", gap: 2, justifyItems: "center" }}>
			<Typography sx={{ fontSize: 28, fontWeight: 800, textAlign: "center" }}>{title}</Typography>
			{hint && <Typography sx={{ fontSize: 20, color: "text.secondary", textAlign: "center" }}>{hint}</Typography>}
			<Box aria-label={`${digits.length} of ${PIN_LENGTH} digits entered`} role="status" sx={{ display: "flex", gap: 2, py: 1 }}>
				{Array.from({ length: PIN_LENGTH }, (_, i) => <Box key={i} sx={{ width: 24, height: 24, borderRadius: "50%", border: "2px solid", borderColor: error ? "error.main" : "text.primary", bgcolor: i < digits.length ? "text.primary" : "transparent" }} />)}
			</Box>
			<Typography role="alert" sx={{ fontSize: 20, color: "error.main", minHeight: 28 }}>{error ?? ""}</Typography>
			<Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 104px)", gap: 1.25 }}>
				{["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit => <DriveButton key={digit} color="inherit" variant="outlined" disabled={disabled} onClick={() => press(digit)} sx={{ minHeight: 88, fontSize: 36, fontWeight: 700 }}>{digit}</DriveButton>)}
				<Box />
				<DriveButton color="inherit" variant="outlined" disabled={disabled} onClick={() => press("0")} sx={{ minHeight: 88, fontSize: 36, fontWeight: 700 }}>0</DriveButton>
				<DriveButton color="inherit" aria-label="Delete a digit" disabled={disabled || !digits} onClick={() => setDigits(digits.slice(0, -1))} sx={{ minHeight: 88 }}><BackspaceRounded /></DriveButton>
			</Box>
		</Box>
	);
}

/** Settings → Service: what is due from the phone's logbook, and the switch into service mode. */
export function ServicePanel({ reminders, isDriving, onStarted }: { reminders: ServiceReminders; isDriving: boolean; onStarted: () => void }) {
	const { startService, lastVisit } = useProfiles();
	const [choosing, setChoosing] = useState<null | { first: string | null }>(null);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => { if (isDriving) setChoosing(null); }, [isDriving]);
	const { due, odometerKm, paired, loaded } = reminders;
	return (
		<>
			<Box sx={{ display: "grid", gap: 1.25 }}>
				<Box>
					<Typography sx={{ fontSize: 25, fontWeight: 700 }}>WOF, rego and service</Typography>
					<Typography sx={{ fontSize: 20, color: "text.secondary" }}>
						{!paired ? "Pair your phone in Settings → Phone, then set the dates in the phone app's Logbook." : !loaded ? "Reading the phone app's Logbook…" : due.length ? `From the phone app's Logbook.${odometerKm !== null ? ` Odometer about ${odometerKm.toLocaleString("en-NZ")} km.` : ""}` : "Nothing set yet. Add the WOF and rego due dates and the next service in the phone app's Logbook."}
					</Typography>
				</Box>
				{due.map(item => (
					<Box key={item.title} sx={{ display: "flex", alignItems: "center", gap: 1.5, p: 1.5, borderRadius: 3, border: "1px solid", borderColor: item.soon ? "warning.main" : "divider" }}>
						<EventRounded sx={{ fontSize: 32, color: item.soon ? "warning.main" : "text.secondary" }} />
						<Typography sx={{ flex: 1, fontSize: 24, fontWeight: 700 }}>{item.title}</Typography>
						<Typography sx={{ fontSize: 22, fontWeight: 700, color: item.soon ? "warning.main" : "text.secondary" }}>{item.detail}</Typography>
					</Box>
				))}
			</Box>
			<Box sx={{ display: "grid", gap: 1.25 }}>
				<Box>
					<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Service mode</Typography>
					<Typography sx={{ fontSize: 20, color: "text.secondary" }}>
						For handing the car to a mechanic or WOF tester. Your saved places, trips, explored map, music and phone messages are hidden, and Settings stay locked until your PIN is entered. The car logs how far and how fast it is driven meanwhile. Switching the car off does not unlock it.
					</Typography>
				</Box>
				{choosing ? (
					<Box sx={{ p: 2, borderRadius: 3, border: "1px solid", borderColor: "divider", display: "grid", gap: 1 }}>
						<PinPad
							title={choosing.first ? "Enter the PIN again" : "Choose a 4-digit PIN"}
							hint={choosing.first ? undefined : "You will need it to leave service mode. Do not give it to the garage."}
							error={error}
							onComplete={pin => {
								if (!choosing.first) { setError(null); setChoosing({ first: pin }); return; }
								if (pin !== choosing.first) { setError("The PINs did not match. Choose one again."); setChoosing({ first: null }); return; }
								setChoosing(null);
								setError(null);
								onStarted();
								startService(pin);
							}}
						/>
						<DriveButton color="inherit" onClick={() => { setChoosing(null); setError(null); }} sx={{ minHeight: 64 }}>Cancel</DriveButton>
					</Box>
				) : (
					<DriveButton className="settings-option" variant="outlined" startIcon={<BuildRounded />} disabled={isDriving} onClick={() => setChoosing({ first: null })}>{isDriving ? "Park and end navigation first" : "Start service mode"}</DriveButton>
				)}
				{lastVisit && <Typography sx={{ fontSize: 20, color: "text.secondary" }}>Last time, {day(lastVisit.startedAt)}: {visitSummary(lastVisit)}.</Typography>}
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
			<Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1, borderRadius: 3, bgcolor: (theme) => alpha(theme.palette.background.paper, 0.94), border: "2px solid", borderColor: "warning.main", boxShadow: 6 }}>
				<BuildRounded sx={{ fontSize: 36, color: "warning.main" }} />
				<Box sx={{ flex: 1, minWidth: 0 }}>
					<Typography noWrap sx={{ fontSize: 26, fontWeight: 800 }}>Service mode</Typography>
					<Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>{distanceText(distanceM)} driven{serviceStartedAt ? ` since ${new Date(serviceStartedAt).toLocaleString("en-NZ", { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}</Typography>
				</Box>
				<DriveButton variant="outlined" color="inherit" startIcon={<LockRounded />} disabled={isDriving} onClick={() => { setError(null); setOpen(true); }} sx={{ minHeight: 72, px: 3 }}>Unlock</DriveButton>
			</Box>
			<Dialog open={open && !isDriving} onClose={() => setOpen(false)} disableEnforceFocus slotProps={{ paper: { sx: { borderRadius: 3, backgroundImage: "none", p: 3 } } }}>
				<PinPad title="Enter your PIN" hint="To leave service mode and bring back your profile." error={error} disabled={waiting}
					onComplete={pin => {
						if (endService(pin)) return;
						const tries = wrong + 1;
						setWrong(tries);
						if (tries % PIN_TRIES === 0) { setWaitUntil(Date.now() + PIN_WAIT_MS); setError(`Wrong PIN. Try again in ${PIN_WAIT_MS / 1000} seconds.`); }
						else setError("Wrong PIN.");
					}} />
				<DriveButton color="inherit" onClick={() => setOpen(false)} sx={{ mt: 2, minHeight: 64, width: "100%" }}>Cancel</DriveButton>
			</Dialog>
		</>
	);
}

/** After unlocking: what the garage did with the car. */
export function ServiceSummary() {
	const { justEnded, dismissJustEnded } = useProfiles();
	if (!justEnded) return null;
	return (
		<Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1, borderRadius: 3, bgcolor: (theme) => alpha(theme.palette.background.paper, 0.94), border: "1px solid", borderColor: "divider", boxShadow: 6 }}>
			<BuildRounded sx={{ fontSize: 36, color: "primary.main" }} />
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography sx={{ fontSize: 24, fontWeight: 800 }}>Service mode is off</Typography>
				<Typography sx={{ fontSize: 20, color: "text.secondary" }}>While it was on: {visitSummary(justEnded)}.</Typography>
			</Box>
			<DriveButton variant="contained" onClick={dismissJustEnded} sx={{ minHeight: 64, px: 3 }}>OK</DriveButton>
		</Box>
	);
}

// Dismissed for as long as the app runs, so it comes back at the next start-up.
let dueDismissed = false;

/** A heads-up while parked when the WOF, rego or a service is due soon or overdue. */
export function ServiceDueNotice({ reminders, show }: { reminders: ServiceReminders; show: boolean }) {
	const [dismissed, setDismissed] = useState(dueDismissed);
	const soon = reminders.due.filter(item => item.soon);
	if (!show || dismissed || !soon.length) return null;
	return <QuietNotice onClose={() => { dueDismissed = true; setDismissed(true); }}>{soon.map(item => `${item.title}: ${item.detail.toLowerCase()}`).join(" · ")}</QuietNotice>;
}
