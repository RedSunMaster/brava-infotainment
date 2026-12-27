// "Music on start": carrying on with the last Spotify music is only welcome just after the app starts. With no signal at first the
// player can register many minutes later, when the driver has long since chosen something else, or silence.

const WINDOW_MS = 2 * 60_000;
let settled = false;

/** Someone has used the music controls, or the music has been resumed: it is not started by itself again until the next launch. */
export function cancelResume(): void { settled = true; }

/** Counted with performance.now(), because the car's clock can jump when it is set from the network. */
export const mayResume = (sinceLaunchMs = performance.now()): boolean => !settled && sinceLaunchMs < WINDOW_MS;
