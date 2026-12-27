import React from "react";
import { Box, Typography } from "@mui/material";
import PhoneAndroidRounded from "@mui/icons-material/PhoneAndroidRounded";
import DriveButton from "./DriveButton";
import { shortName } from "../lib/tripStops";

interface Props { name: string; onAdd: () => void; onLater: () => void; onDismiss: () => void; disabled?: boolean }
/** A place sent from the phone during a trip. Nothing happens to the route until the driver has seen what it adds and accepted that. */
export default function SentPlaceCard({ name, onAdd, onLater, onDismiss, disabled = false }: Props) {
	return <Box role="status" aria-label="Place sent from your phone" sx={{ bgcolor: "background.paper", border: "1px solid", borderColor: "primary.main", borderRadius: 3, display: "flex", alignItems: "center", gap: 1, p: 1 }}>
		<PhoneAndroidRounded aria-hidden sx={{ fontSize: 36, color: "primary.main", flexShrink: 0, ml: 0.5 }} />
		<Box sx={{ flex: 1, minWidth: 0 }}>
			<Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>From your phone</Typography>
			<Typography noWrap sx={{ fontSize: 28, fontWeight: 800 }}>{shortName(name)}</Typography>
		</Box>
		<DriveButton color="inherit" onClick={onDismiss} disabled={disabled} sx={{ minWidth: 0, px: 2 }}>Dismiss</DriveButton>
		<DriveButton variant="outlined" onClick={onLater} disabled={disabled} sx={{ minWidth: 0, px: 2 }}>Later</DriveButton>
		<DriveButton variant="contained" onClick={onAdd} disabled={disabled} sx={{ minWidth: 0, px: 2 }}>Add stop</DriveButton>
	</Box>;
}
