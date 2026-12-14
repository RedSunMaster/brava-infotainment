import React, { useCallback, useState } from "react";
import { Box, Dialog, Typography } from "@mui/material";
import SwitchAccountRounded from "@mui/icons-material/SwitchAccountRounded";
import DriveButton from "./DriveButton";
import SpotifyAccounts from "./SpotifyAccounts";

/** The button in the music player for changing Spotify account. */
export default function SpotifyAccountsButton({ disabled }: { disabled: boolean }) {
	const [open, setOpen] = useState(false);
	const close = useCallback(() => setOpen(false), []);
	return <>
		<DriveButton color="inherit" aria-label="Spotify account" disabled={disabled} onClick={() => setOpen(true)} sx={{ bgcolor: "surface.main", borderRadius: 3, flexShrink: 0, minHeight: 72, minWidth: 72, "&:hover": { bgcolor: "surface.main" } }}><SwitchAccountRounded /></DriveButton>
		<Dialog open={open && !disabled} onClose={close} fullWidth maxWidth="sm" aria-labelledby="accounts-title" slotProps={{ paper: { sx: { borderRadius: 3, backgroundImage: "none" } } }}>
			<Box sx={{ p: 2.5, display: "grid", gap: 2 }}>
				<Typography id="accounts-title" sx={{ fontSize: 30, fontWeight: 800 }}>Spotify account</Typography>
				<SpotifyAccounts disabled={disabled} onPicked={close} />
				<DriveButton color="inherit" onClick={close} sx={{ minHeight: 72 }}>Done</DriveButton>
			</Box>
		</Dialog>
	</>;
}
