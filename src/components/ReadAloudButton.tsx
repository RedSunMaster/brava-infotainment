import React, { useSyncExternalStore } from "react";
import { Box, CircularProgress, Typography } from "@mui/material";
import StopRounded from "@mui/icons-material/StopRounded";
import VolumeUpRounded from "@mui/icons-material/VolumeUpRounded";
import DriveButton from "./DriveButton";
import { readAloudStatus } from "../lib/readAloud";

interface Props { text: string; label: string; onRead: (text: string) => void; height: number; fontSize: number }

/** Reads something out, and says what is happening: getting ready, speaking (tap to stop), or why it could not. */
export default function ReadAloudButton({ text, label, onRead, height, fontSize }: Props) {
	const status = useSyncExternalStore(readAloudStatus.subscribe, readAloudStatus.get);
	const mine = status?.text === text ? status : null;
	return <Box sx={{ display: "grid", gap: 0.75, minWidth: 0 }}>
		<DriveButton variant="contained" onClick={() => onRead(text)} sx={{ minHeight: height, fontSize, gap: 1 }}>
			{mine?.phase === "preparing" ? <><CircularProgress size={fontSize} color="inherit" />Getting ready…</>
				: mine?.phase === "speaking" ? <><StopRounded />Stop</>
				: <><VolumeUpRounded />{label}</>}
		</DriveButton>
		{mine?.phase === "failed" && <Typography role="status" sx={{ fontSize: 20, color: "warning.main" }}>{mine.reason}</Typography>}
	</Box>;
}
