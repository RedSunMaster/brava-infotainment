import React from "react";
import { ipcRenderer } from "electron";
import { endOpeningScreen } from "../lib/openingScreen";
import { RELOAD_AFTER_MS, recentReloads } from "../lib/screenRecovery";

const RELOADS_KEY = "screen-reloads";

/**
 * React takes the whole app off the screen when drawing any part of it fails. This shows a message with a button instead, and
 * reloads by itself after a few seconds, since the driver may not be able to reach for it. After a few times it waits for the button.
 * It is outside the theme and the profiles, either of which may be what failed, so it uses neither.
 */
export default class ScreenErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean; auto: boolean }> {
	state = { failed: false, auto: false };
	private timer: number | undefined;

	static getDerivedStateFromError() { return { failed: true }; }

	componentDidCatch(error: unknown, info: React.ErrorInfo) {
		ipcRenderer.send("screen:fault", `${error instanceof Error ? error.stack ?? error.message : String(error)}\n${info.componentStack ?? ""}`);
		// The opening picture lies over everything, and what takes it away is gone with the app.
		endOpeningScreen("fault");
		const now = Date.now();
		// Without a note of the reload it could go round for ever, so then it is left to the button.
		try {
			const recent = recentReloads(sessionStorage.getItem(RELOADS_KEY), now);
			if (!recent) return;
			sessionStorage.setItem(RELOADS_KEY, JSON.stringify([...recent, now]));
		} catch { return; }
		this.setState({ auto: true });
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => window.location.reload(), RELOAD_AFTER_MS);
	}

	componentWillUnmount() { window.clearTimeout(this.timer); }

	render() {
		if (!this.state.failed) return this.props.children;
		return <main style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 48, background: "#111", color: "#fff", fontFamily: "sans-serif", fontSize: 32, textAlign: "center" }}>
			<p style={{ margin: "0 48px" }}>Something went wrong on this screen. Your trips are saved.{this.state.auto && " It will restart in a moment."}</p>
			<button style={{ font: "inherit", fontWeight: 700, minHeight: 140, padding: "0 64px", border: 0, borderRadius: 24, background: "#2563eb", color: "#fff" }} onClick={() => window.location.reload()}>Restart screen</button>
		</main>;
	}
}
