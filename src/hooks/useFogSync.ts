import { useEffect, useRef } from "react";
import { remoteBridge } from "./useRemoteDestination";

const EVERY_MS = 60000;
const FIRST_MS = 20000;

/**
 * Sends the explored ground for the phone's Fog of War view, only when it has changed. `version` is cheap to ask for every
 * time; `read` (the whole map) is only called when the version differs. Both are null while the saved map is not loaded,
 * so a map that could not be read never replaces the phone's copy with an empty one.
 */
export function useFogSync(version: () => string | null, read: () => object | null) {
	const refs = useRef({ version, read });
	refs.current = { version, read };
	useEffect(() => {
		const bridge = remoteBridge();
		if (!bridge) return;
		let sent = "";
		const send = async () => {
			try {
				const { code } = await bridge.getState();
				const current = refs.current.version();
				if (!code || current === null || `${code}:${current}` === sent) return;
				const map = refs.current.read();
				if (map && await bridge.sendFog(JSON.stringify(map))) sent = `${code}:${current}`;
			} catch (error) {
				console.warn("[remote] could not send the explored map:", error);
			}
		};
		const first = window.setTimeout((): void => void send(), FIRST_MS);
		const timer = window.setInterval((): void => void send(), EVERY_MS);
		return (): void => { window.clearTimeout(first); window.clearInterval(timer); };
	}, []);
}
