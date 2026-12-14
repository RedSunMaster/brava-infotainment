import React, { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Box, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import { remoteBridge, type RemoteState } from "../hooks/useRemoteDestination";
import { ipcRenderer } from "electron";
import { ANY_NETWORK, MUSIC_NETWORK_KEY, SHARE_PLACES_KEY, SHARE_TRIPS_KEY } from "../lib/phoneSync";

/** Pairing for destinations sent from the phone over the internet. */
export default function RemotePairing() {
	const [state, setState] = useState<RemoteState | null>(null);
	useEffect(() => { void remoteBridge()?.getState().then(setState); }, []);
	const [shareTrips, setShareTrips] = useState(() => localStorage.getItem(SHARE_TRIPS_KEY) === "true");
	const [sharePlaces, setSharePlaces] = useState(() => localStorage.getItem(SHARE_PLACES_KEY) === "true");
	const togglePlaces = () => { localStorage.setItem(SHARE_PLACES_KEY, String(!sharePlaces)); setSharePlaces(!sharePlaces); };
	const [network, setNetwork] = useState(() => localStorage.getItem(MUSIC_NETWORK_KEY) ?? "");
	const [networkError, setNetworkError] = useState("");
	const toggleTrips = () => { localStorage.setItem(SHARE_TRIPS_KEY, String(!shareTrips)); setShareTrips(!shareTrips); };
	// Turning downloads on remembers the Wi-Fi the car is on now, so they never use a phone's data.
	const toggleMusic = async () => {
		setNetworkError("");
		let next = "";
		if (!network) {
			const wifi = (await ipcRenderer.invoke("wifi:state")) as { error: string | null; networks: { ssid: string; connected: boolean }[] };
			next = process.platform !== "linux" ? ANY_NETWORK : wifi.networks.find((item) => item.connected)?.ssid ?? "";
			if (!next) { setNetworkError("Connect to your home Wi-Fi first, then turn this on."); return; }
		}
		localStorage.setItem(MUSIC_NETWORK_KEY, next);
		setNetwork(next);
	};
	// The code goes after the #, so it is never sent to a server as part of the address.
	const qr = useMemo(() => {
		if (!state?.code || !state.url) return null;
		const made = qrcode(0, "M");
		made.addData(`${state.url}/#pair=${state.code}`);
		made.make();
		return made.createDataURL(6, 24);
	}, [state?.code, state?.url]);
	if (!state?.available) return null;
	return <Box sx={{ display: "grid", gap: 1.25 }}>
		<Box>
			<Typography sx={{ fontSize: 25, fontWeight: 700 }}>Send to car</Typography>
			<Typography sx={{ fontSize: 20, color: "text.secondary" }}>{state.code ? "Scan the square with your phone's camera, or type the code in the Brava web app. Anyone who has it can send this car a destination and see where this car is, everywhere it has explored and your driving stats." : "Pair a phone to send destinations to this car and see where it is, where it has been and its stats."}</Typography>
		</Box>
		{qr && <Box component="img" src={qr} alt="Pairing QR code" sx={{ width: 240, height: 240, justifySelf: "center", borderRadius: 2, imageRendering: "pixelated" }} />}
		{state.code && <Typography sx={{ fontSize: 40, fontWeight: 800, letterSpacing: 2, fontFamily: "monospace" }}>{state.code.match(/.{4}/g)?.join(" ")}</Typography>}
		{state.error && <Typography role="alert" sx={{ fontSize: 20, color: "error.main" }}>{state.error}</Typography>}
		<DriveButton className="settings-option" variant="outlined" onClick={() => void (state.code ? remoteBridge()?.unpair() : remoteBridge()?.pair())?.then(setState)}>{state.code ? "Unpair" : "Create pairing code"}</DriveButton>
		{state.code && <>
			<Typography sx={{ fontSize: 20, color: "text.secondary" }}>A paired phone can share a temporary link to this car's position. The choices below share more.</Typography>
			<DriveButton className="settings-option" variant={sharePlaces ? "contained" : "outlined"} aria-pressed={sharePlaces} onClick={togglePlaces}>{sharePlaces ? "Places and leaderboard: shared with phone" : "Share saved places and leaderboard"}</DriveButton>
			<DriveButton className="settings-option" variant={shareTrips ? "contained" : "outlined"} aria-pressed={shareTrips} onClick={toggleTrips}>{shareTrips ? "Trip routes: shared with phone" : "Share trip routes with phone"}</DriveButton>
			<DriveButton className="settings-option" variant={network ? "contained" : "outlined"} aria-pressed={!!network} onClick={() => void toggleMusic()}>{network ? `Phone's music picks download on ${network === ANY_NETWORK ? "any network" : network}` : "Download phone's music picks on this Wi-Fi"}</DriveButton>
			{networkError && <Typography role="alert" sx={{ fontSize: 20, color: "error.main" }}>{networkError}</Typography>}
		</>}
		{state.code && <Typography sx={{ fontSize: 20, color: "text.secondary" }}>Unpairing removes the online copy. Your trips and game progress stay on the car.</Typography>}
	</Box>;
}
