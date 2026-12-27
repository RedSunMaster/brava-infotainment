import React from "react";
import { Box, Typography } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";
import SwapVertRounded from "@mui/icons-material/SwapVertRounded";
import DriveButton from "./DriveButton";
import StopBadge from "./StopBadge";
import { shortName } from "../lib/tripStops";

const cardSx = { bgcolor: (theme: Theme) => alpha(theme.palette.background.paper, 0.92), boxShadow: 6, borderRadius: 3, border: "1px solid", borderColor: "divider" };

const distance = (km: number) => km >= 1 ? `${km.toFixed(1)} km` : `${Math.round(km * 1000)} m`;

interface NextStopProps { name: string; km: number; seconds: number; total: number; onOpen: () => void; /** Given once the car has been driven past the stop: goes on without it. */ onSkip?: () => void; busy?: boolean }
/** The stop being driven to, how far it is and when you will be there. Tapping it opens the list of stops. */
export function NextStopCard({ name, km, seconds, total, onOpen, onSkip, busy = false }: NextStopProps) {
	const eta = new Date(Date.now() + seconds * 1000).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" });
	const card = <DriveButton color="inherit" aria-label={`Next stop: ${shortName(name)}. Change stops`} onClick={onOpen} sx={{ ...cardSx, width: "100%", minWidth: 0, minHeight: 92, px: 2, py: 1, gap: 1.5, justifyContent: "flex-start", textAlign: "left", "&:hover": { bgcolor: cardSx.bgcolor } }}>
		<StopBadge mark={1} />
		<Box sx={{ flex: 1, minWidth: 0 }}>
			<Typography noWrap sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.2 }}>{shortName(name)}</Typography>
			<Typography noWrap sx={{ fontSize: 24, color: "text.secondary", lineHeight: 1.25 }}>{distance(km)} · {eta}{total > 1 ? ` · ${total - 1} more` : ""}</Typography>
		</Box>
		<SwapVertRounded />
	</DriveButton>;
	return onSkip ? <Box sx={{ display: "flex", gap: 1 }}>
		{card}
		<DriveButton variant="contained" aria-label={`Skip ${shortName(name)}`} onClick={onSkip} disabled={busy} sx={{ flexShrink: 0, px: 3, borderRadius: 3, boxShadow: 6 }}>Skip stop</DriveButton>
	</Box> : card;
}

/** Shown on reaching a stop, until dismissed or the car has driven on. */
export function ReachedStopCard({ name, next, onDone }: { name: string; next: string; onDone: () => void }) {
	return <Box role="status" sx={{ ...cardSx, borderWidth: 4, borderColor: "success.main", p: 2, display: "flex", alignItems: "center", gap: 2 }}>
		<StopBadge mark="reached" size={84} />
		<Box sx={{ flex: 1, minWidth: 0 }}>
			<Typography sx={{ fontSize: 24, fontWeight: 700, color: "success.main", lineHeight: 1.2 }}>You have reached your stop</Typography>
			<Typography noWrap sx={{ fontSize: 36, fontWeight: 800, lineHeight: 1.2 }}>{shortName(name)}</Typography>
			<Typography noWrap sx={{ fontSize: 24, color: "text.secondary" }}>Next: {shortName(next)}</Typography>
		</Box>
		<DriveButton variant="contained" onClick={onDone}>OK</DriveButton>
	</Box>;
}
