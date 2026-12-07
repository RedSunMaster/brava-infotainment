import type { SpeedSignState } from "./speedSigns";

export interface SpeedSignsProps { state: SpeedSignState; estimated: boolean; simulated: boolean }

/**
 * The speed signs change with every GPS fix, but the dock they sit on does not. The app publishes the latest reading here and
 * only LiveSpeedSigns (components/SpeedSigns) re-renders for it, so the dock, music player and climate controls are not redrawn every second.
 */
export function createSpeedSignsFeed() {
	let current: SpeedSignsProps | null = null;
	const listeners = new Set<() => void>();
	return {
		publish(next: SpeedSignsProps) {
			if (current && current.estimated === next.estimated && current.simulated === next.simulated && sameState(current.state, next.state)) return;
			current = next;
			listeners.forEach(listener => listener());
		},
		subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
		get: () => current,
	};
}
export type SpeedSignsFeed = ReturnType<typeof createSpeedSignsFeed>;

function sameState(a: SpeedSignState, b: SpeedSignState): boolean {
	return a.speed === b.speed && a.unit === b.unit && a.over === b.over && JSON.stringify(a.limit) === JSON.stringify(b.limit);
}

