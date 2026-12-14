import React, { useState } from "react";
import { Box, Dialog, Typography } from "@mui/material";
import GroupAddRounded from "@mui/icons-material/GroupAddRounded";
import DriveButton from "./DriveButton";
import QrCode from "./QrCode";
import type { PassengerDj } from "../hooks/usePassengerDj";

/** The button in the music player that opens Passenger DJ, and its QR code. */
export default function PassengerDjButton({ dj }: { dj: PassengerDj }) {
	const [open, setOpen] = useState(false);
	return <>
		<DriveButton color={dj.active ? "primary" : "inherit"} aria-label="Passenger DJ" aria-pressed={dj.active} onClick={() => { if (!dj.active) dj.start(); setOpen(true); }} sx={{ bgcolor: "surface.main", borderRadius: 3, flexShrink: 0, minHeight: 72, minWidth: 72, "&:hover": { bgcolor: "surface.main" } }}><GroupAddRounded /></DriveButton>
		<Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" aria-labelledby="dj-title" slotProps={{ paper: { sx: { borderRadius: 3, backgroundImage: "none" } } }}>
			<Box sx={{ p: 2.5, display: "grid", gap: 2 }}>
				<Typography id="dj-title" sx={{ fontSize: 30, fontWeight: 800 }}>Passenger DJ</Typography>
				{dj.link ? <QrCode text={dj.link} label="Passenger DJ QR code" /> : <Typography sx={{ fontSize: 22, textAlign: "center" }}>{dj.active ? "Getting ready…" : "Passenger DJ has ended."}</Typography>}
				<Typography sx={{ fontSize: 20, color: "text.secondary" }}>Passengers scan this to add songs to the queue from their own phones. They don't need Spotify.</Typography>
				{dj.error && <Typography role="alert" sx={{ fontSize: 20, color: "warning.main" }}>{dj.error}</Typography>}
				{dj.added.length > 0 && <Typography sx={{ fontSize: 22 }}>{dj.added.length} added, latest {dj.added[dj.added.length - 1].name}</Typography>}
				<Box sx={{ display: "flex", gap: 1 }}>
					<DriveButton color="error" variant="outlined" disabled={!dj.active} onClick={() => { dj.end(); setOpen(false); }} sx={{ minHeight: 72, flex: 1 }}>End session</DriveButton>
					<DriveButton variant="contained" onClick={() => setOpen(false)} sx={{ minHeight: 72, flex: 1 }}>Done</DriveButton>
				</Box>
			</Box>
		</Dialog>
	</>;
}
