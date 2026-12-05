import { useEffect, useRef } from "react";
import { remoteBridge } from "./useRemoteDestination";

const EVERY_MS = 60000;
const FIRST_MS = 20000;

/** Sends the car's stats for the phone now and then, once they have loaded and only when they have changed. */
export function useStatsSync(ready: boolean, build: () => object) {
	const buildRef = useRef(build);
	buildRef.current = build;
	useEffect(() => {
		const bridge = remoteBridge();
		if (!ready || !bridge) return;
		let sent = "";
		const send = async () => {
			try {
				const { code } = await bridge.getState();
				if (!code) return;
				const body = JSON.stringify(buildRef.current());
				if (`${code}${body}` !== sent && await bridge.sendStats(body)) sent = `${code}${body}`;
			} catch (error) {
				console.warn("[remote] could not send stats:", error);
			}
		};
		const first = window.setTimeout((): void => void send(), FIRST_MS);
		const timer = window.setInterval((): void => void send(), EVERY_MS);
		return (): void => { window.clearTimeout(first); window.clearInterval(timer); };
	}, [ready]);
}
