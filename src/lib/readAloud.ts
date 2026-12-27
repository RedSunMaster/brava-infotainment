/** What a tap on "Read aloud" has led to, so the button can say so: the driver must never be left with silence and no reason. */
export type ReadAloudState = { text: string; phase: "preparing" | "speaking" } | { text: string; phase: "failed"; reason: string } | null;

/** A failure stays on the button this long. */
const FAILED_MS = 12_000;

let state: ReadAloudState = null;
let clear: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

export const readAloudStatus = {
	get: (): ReadAloudState => state,
	subscribe(listener: () => void): () => void { listeners.add(listener); return () => listeners.delete(listener); },
	set(next: ReadAloudState): void {
		if (clear) clearTimeout(clear);
		clear = next?.phase === "failed" ? setTimeout(() => readAloudStatus.set(null), FAILED_MS) : null;
		state = next;
		listeners.forEach((listener) => listener());
	},
};

export type VoiceNow = { status: "idle" | "missing" | "downloading" | "loading" | "ready" | "failed"; percent: number };
/** Why there are no spoken directions, and what to do about it. */
export function whyNoDirections(engine: "natural" | "system", status: VoiceNow["status"]): string {
	if (engine === "system") return "this computer has no voice of its own. Choose Natural in Settings, Sound.";
	if (status === "missing") return "the voice is not on the car yet. Download it in Settings, Sound.";
	if (status === "downloading") return "the voice is still downloading.";
	return "the voice could not start. Try again in Settings, Sound.";
}
/** Why nothing was said, and what to do about it. */
export function whySilent({ status, percent }: VoiceNow): string {
	if (status === "missing") return "The voice is not on the car yet. Download it in Settings, Sound.";
	if (status === "downloading") return `The voice is still downloading (${percent}%).`;
	if (status === "ready") return "The voice took too long. Tap to try again.";
	return "The voice could not start. Tap to try again.";
}
