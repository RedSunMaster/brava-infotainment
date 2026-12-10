import React from "react";
import { Box } from "@mui/material";
import CheckRounded from "@mui/icons-material/CheckRounded";
import FlagRounded from "@mui/icons-material/FlagRounded";
import { DESTINATION_COLOUR, REACHED_COLOUR, STOP_COLOUR } from "../lib/stopPins";

/** The same round, coloured mark the map pins carry: a number for a stop, a flag for the destination, a tick once there. */
export default function StopBadge({ mark, size = 56 }: { mark: number | "destination" | "reached"; size?: number }) {
	return <Box aria-hidden sx={{ width: size, height: size, flexShrink: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: size * 0.55, fontWeight: 800, bgcolor: mark === "destination" ? DESTINATION_COLOUR : mark === "reached" ? REACHED_COLOUR : STOP_COLOUR }}>
		{mark === "destination" ? <FlagRounded sx={{ fontSize: size * 0.62 }} /> : mark === "reached" ? <CheckRounded sx={{ fontSize: size * 0.7 }} /> : mark}
	</Box>;
}
