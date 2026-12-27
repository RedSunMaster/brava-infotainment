/**
 * One kind of route request, where only the newest answer counts and the screen shows whether one is being waited for.
 *
 * Each kind has its own: a place being looked up, a change to the stops, and a new route after leaving the old one. Sharing a counter
 * let a missed turn cancel a passenger's search, which then never said it had finished.
 */
export class LatestRequest {
	private latest = 0;
	private running = false;
	private readonly onBusy: (busy: boolean) => void;

	constructor(onBusy: (busy: boolean) => void) { this.onBusy = onBusy; }

	/** Waiting for an answer. */
	get busy(): boolean { return this.running; }

	/** Starts one, in place of any still running. A quiet one is not shown as busy. */
	start(quiet = false): { current: () => boolean; done: () => void } {
		const id = ++this.latest;
		this.set(!quiet);
		return {
			/** Nothing newer has been started, and it was not cancelled. */
			current: () => id === this.latest,
			/** Finished, one way or the other. Does nothing if it was replaced: the newer one is still running. */
			done: () => { if (id === this.latest) this.set(false); },
		};
	}

	/** Whatever is still on its way no longer counts. */
	cancel(): void { this.latest++; this.set(false); }

	private set(busy: boolean): void { this.running = busy; this.onBusy(busy); }
}
