import { useEffect, useRef } from "react";
import { remoteBridge } from "./useRemoteDestination";

const EVERY_MS = 10000;

/** Tells the paired phone where the car is. The last one sent is what the phone shows once the car is off. */
export function useLocationSync(read: () => { lng: number; lat: number; heading: number } | null) {
	const readRef = useRef(read);
	readRef.current = read;
	useEffect(() => {
		const bridge = remoteBridge();
		if (!bridge) return;
		const send = async () => {
			const here = readRef.current();
			if (!here) return;
			try { await bridge.sendLocation(JSON.stringify(here)); } catch (error) { console.warn("[remote] could not send the location:", error); }
		};
		const timer = window.setInterval((): void => void send(), EVERY_MS);
		return (): void => window.clearInterval(timer);
	}, []);
}
