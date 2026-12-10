import React from "react";
import { Box, Typography } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";
import KeyboardArrowUpRounded from "@mui/icons-material/KeyboardArrowUpRounded";
import KeyboardArrowDownRounded from "@mui/icons-material/KeyboardArrowDownRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DriveButton from "./DriveButton";
import StopBadge from "./StopBadge";
import { moveItem, shortName, type TripStop } from "../lib/tripStops";

interface Props {
	/** Every place still to go to, in order; the last is the destination. */
	places: TripStop[];
	changed: boolean;
	busy: boolean;
	onChange: (places: TripStop[]) => void;
	onCancel: () => void;
	onApply: () => void;
}

const rowButton = { minWidth: 80, width: 80, minHeight: 80, p: 0, color: "text.primary", bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, 0.07) };

/** Puts the stops in order. Arrows, not dragging: a drag needs a steady hand and eyes on the screen. */
export default function StopsEditor({ places, changed, busy, onChange, onCancel, onApply }: Props) {
	return <Box role="region" aria-label="Your stops" sx={{ bgcolor: (theme) => alpha(theme.palette.background.paper, 0.95), borderRadius: 3, border: "1px solid", borderColor: "divider", boxShadow: 6, p: 1.5, display: "grid", gap: 1 }}>
		<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
			<Typography sx={{ flex: 1, fontSize: 32, fontWeight: 800 }}>Your stops</Typography>
			<DriveButton color="inherit" onClick={onCancel} sx={{ minWidth: 0, minHeight: 72, px: 3, borderRadius: 8, fontSize: 24 }}>{changed ? "Cancel" : "Close"}</DriveButton>
			{changed && <DriveButton variant="contained" color="success" disabled={busy} onClick={onApply} sx={{ minWidth: 0, minHeight: 72, px: 4, borderRadius: 8, fontSize: 26, fontWeight: 800 }}>Update route</DriveButton>}
		</Box>
		<Box component="ol" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1, maxHeight: "38vh", overflowY: "auto" }}>
			{places.map((place, index) => {
				const last = index === places.length - 1;
				const name = shortName(place.name);
				return <Box component="li" key={`${place.coords.join(",")}-${place.name}`} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
					<StopBadge mark={last ? "destination" : index + 1} />
					<Typography sx={{ flex: 1, minWidth: 0, fontSize: 28, fontWeight: 700, lineHeight: 1.2, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{name}</Typography>
					<DriveButton aria-label={`Move ${name} earlier`} disabled={index === 0} onClick={() => onChange(moveItem(places, index, index - 1))} sx={rowButton}><KeyboardArrowUpRounded /></DriveButton>
					<DriveButton aria-label={`Move ${name} later`} disabled={last} onClick={() => onChange(moveItem(places, index, index + 1))} sx={rowButton}><KeyboardArrowDownRounded /></DriveButton>
					<DriveButton aria-label={`Remove ${name}`} disabled={places.length === 1} onClick={() => onChange(places.filter((_, at) => at !== index))} sx={rowButton}><CloseRounded /></DriveButton>
				</Box>;
			})}
		</Box>
	</Box>;
}
