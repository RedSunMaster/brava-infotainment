import React, { useEffect, useState } from "react";
import { Box, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import { remoteBridge, type RemoteState } from "../hooks/useRemoteDestination";

/** Pairing for destinations sent from the phone over the internet. */
export default function RemotePairing() {
	const [state, setState] = useState<RemoteState | null>(null);
	useEffect(() => { void remoteBridge()?.getState().then(setState); }, []);
	if (!state?.available) return null;
	return <Box sx={{ display: "grid", gap: 1.25 }}>
		<Box>
			<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Send to car</Typography>
			<Typography sx={{ fontSize: 20, color: "text.secondary" }}>{state.code ? "Enter this code on your phone. Anyone who has it can send this car a destination and see where this car is, everywhere it has explored and your driving stats." : "Pair a phone to send destinations to this car and see where it is, where it has been and its stats."}</Typography>
		</Box>
		{state.code && <Typography sx={{ fontSize: 40, fontWeight: 800, letterSpacing: 2, fontFamily: "monospace" }}>{state.code.match(/.{4}/g)?.join(" ")}</Typography>}
		{state.error && <Typography role="alert" sx={{ fontSize: 20, color: "error.main" }}>{state.error}</Typography>}
		<DriveButton className="settings-option" variant="outlined" onClick={() => void (state.code ? remoteBridge()?.unpair() : remoteBridge()?.pair())?.then(setState)}>{state.code ? "Unpair" : "Create pairing code"}</DriveButton>
		{state.code && <Typography sx={{ fontSize: 20, color: "text.secondary" }}>Unpairing removes the online copy. Your trips and game progress stay on the car.</Typography>}
	</Box>;
}
