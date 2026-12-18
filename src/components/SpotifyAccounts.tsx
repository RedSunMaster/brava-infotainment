import React, { useEffect, useState } from "react";
import { ipcRenderer } from "electron";
import { Box, Typography } from "@mui/material";
import DriveButton from "./DriveButton";
import QrCode from "./QrCode";
import { remoteBridge } from "../hooks/useRemoteDestination";
import { accounts, activeAccount, generateChallenge, generateVerifier, randomHex, removeAccount, saveAccount, SCOPES, selectAccount } from "../lib/spotifyAccount";

const POLL_MS = 3000;
const GIVE_UP_MS = 10 * 60 * 1000;

interface SignIn { url: string; state: string; verifier: string; redirect: string }

/** Swaps the code from the phone's sign-in for the account, saves it, and picks it. */
async function finish(code: string, signIn: SignIn): Promise<void> {
	const response = await fetch("https://accounts.spotify.com/api/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ client_id: process.env.SPOTIFY_CLIENT_ID!, grant_type: "authorization_code", code, redirect_uri: signIn.redirect, code_verifier: signIn.verifier }),
	});
	const data = await response.json().catch(() => ({}));
	if (!data.refresh_token) throw new Error(`Spotify would not sign in: ${data.error_description || data.error || `HTTP ${response.status}`}.`);
	const meResponse = await fetch("https://api.spotify.com/v1/me", { headers: { Authorization: `Bearer ${data.access_token}` } });
	const me = await meResponse.json().catch(() => ({}));
	// A Spotify app in development mode only lets in the accounts listed under User Management on its dashboard.
	if (meResponse.status === 403) throw new Error("Spotify has not let this account use Brava yet. Add it under User Management in the Spotify developer dashboard, then try again.");
	if (!me.id) throw new Error(`Spotify would not say whose account this is: ${me.error?.message || `HTTP ${meResponse.status}`}.`);
	// Signing in again renews the account already saved rather than adding it twice.
	const id = accounts().find((item) => item.spotifyId === me.id)?.id ?? randomHex(8);
	await ipcRenderer.invoke("spotify-refresh-set", data.refresh_token, id);
	saveAccount({ id, name: me.display_name || me.id, spotifyId: me.id });
	selectAccount(id);
}

/**
 * The Spotify accounts on the car: pick one, or add one. To add one the car shows a QR code for Spotify's sign-in page,
 * which sends the phone to the relay, and the car collects the result from there.
 */
export default function SpotifyAccounts({ disabled, onPicked }: { disabled: boolean; onPicked?: () => void }) {
	const [signIn, setSignIn] = useState<SignIn | null>(null);
	const [error, setError] = useState("");
	const [removing, setRemoving] = useState<string | null>(null);
	const [, redraw] = useState(0);
	const active = activeAccount();

	const start = async () => {
		setError("");
		const relay = (await remoteBridge()?.getState())?.url;
		if (!relay) { setError("Signing in from a phone is not available on this computer."); return; }
		const verifier = generateVerifier(), state = randomHex(), redirect = `${relay}/spotify/callback`;
		const params = new URLSearchParams({
			client_id: process.env.SPOTIFY_CLIENT_ID!, response_type: "code", redirect_uri: redirect, scope: SCOPES,
			code_challenge_method: "S256", code_challenge: await generateChallenge(verifier), state,
			// The phone may already be signed in as someone else.
			show_dialog: "true",
		});
		setSignIn({ url: `https://accounts.spotify.com/authorize?${params}`, state, verifier, redirect });
	};

	useEffect(() => {
		if (!signIn) return;
		let done = false;
		const began = Date.now();
		const check = async () => {
			if (done) return;
			if (Date.now() - began > GIVE_UP_MS) { setSignIn(null); setError("That took too long. Try again."); return; }
			const reply = (await ipcRenderer.invoke("remote:guests", "GET", "spotify/code", signIn.state)) as { ok: boolean; data?: { code: string | null } };
			const code = reply.ok ? reply.data?.code : null;
			if (!code || done) return;
			done = true;
			try {
				await finish(code, signIn);
				setSignIn(null);
				onPicked?.();
			} catch (failure) {
				console.warn("[Spotify] phone sign-in failed:", failure);
				setSignIn(null);
				setError(failure instanceof Error && failure.message ? failure.message : "Spotify did not finish signing in. Try again.");
			}
		};
		const timer = window.setInterval((): void => void check(), POLL_MS);
		return () => { done = true; window.clearInterval(timer); };
	}, [signIn, onPicked]);

	// The car has set off: stop waiting for a sign-in.
	useEffect(() => { if (disabled) setSignIn(null); }, [disabled]);

	const remove = async (id: string) => {
		const was = activeAccount();
		await ipcRenderer.invoke("spotify-refresh-set", null, id);
		removeAccount(id);
		setRemoving(null);
		if (was === id) selectAccount("");
		redraw((n) => n + 1);
	};

	if (signIn) return <Box sx={{ display: "grid", gap: 1.25 }}>
		<QrCode text={signIn.url} label="Spotify sign-in QR code" />
		<Typography sx={{ fontSize: 20, textAlign: "center" }}>Scan with your phone and sign in to Spotify. The car carries on by itself.</Typography>
		<DriveButton color="inherit" variant="outlined" onClick={() => setSignIn(null)} sx={{ minHeight: 72 }}>Cancel</DriveButton>
	</Box>;
	return <Box sx={{ display: "grid", gap: 1 }}>
		{accounts().map((account) => <Box key={account.id} sx={{ display: "flex", gap: 1 }}>
			<DriveButton variant={account.id === active ? "contained" : "outlined"} color={account.id === active ? "primary" : "inherit"} aria-pressed={account.id === active} disabled={disabled}
				onClick={() => { if (account.id !== active) selectAccount(account.id); onPicked?.(); }} sx={{ minHeight: 72, flex: 1, minWidth: 0 }}>{account.name}</DriveButton>
			{account.id && (removing === account.id
				? <DriveButton color="error" variant="contained" disabled={disabled} onClick={() => void remove(account.id)} sx={{ minHeight: 72 }}>Remove?</DriveButton>
				: <DriveButton color="inherit" variant="outlined" disabled={disabled} onClick={() => setRemoving(account.id)} sx={{ minHeight: 72 }}>Remove</DriveButton>)}
		</Box>)}
		<DriveButton variant="outlined" color="inherit" disabled={disabled} onClick={() => void start()} sx={{ minHeight: 72 }}>Add an account with your phone</DriveButton>
		{error && <Typography role="alert" sx={{ fontSize: 20, color: "error.main" }}>{error}</Typography>}
	</Box>;
}
