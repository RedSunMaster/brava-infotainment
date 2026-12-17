/** A transport command can resolve before Spotify publishes the new track. */
export function transportQueue() {
 let tail = Promise.resolve();
 return (command: () => Promise<void>) => {
  const result = tail.then(command);
  tail = result.catch((): void => undefined);
  return result;
 };
}

/** "Previous" restarts a song that is more than a few seconds in. */
export function restartsSong(progressMs: number | undefined): boolean {
 return (progressMs ?? 0) > 3000;
}

/** Wait for the new song. Pausing a playing song here can race the resume and leave it silent. */
export async function playAfterSkip(options: {
 /** The song being left; leave out when staying on the same song, which only needs to be playing. */
 from?: string;
 /** Null when the player cannot say (still loading, or out of reach). */
 read: () => Promise<{ id: string; paused: boolean } | null>;
 resume: () => Promise<unknown>;
 wait: () => Promise<void>;
}): Promise<void> {
 if (options.from !== undefined) for (let attempt = 0; attempt < 8; attempt++) {
  await options.wait();
  const state = await options.read();
  if (!state?.id || state.id === options.from) continue;
  if (state.paused) await options.resume();
  break;
 }
 for (let attempt = 0; attempt < 4; attempt++) {
  await options.wait();
  const state = await options.read();
  if (state && !state.paused) return;
  if (state) await options.resume();
 }
}

/** Load all saved tracks, including pages that have not been opened in the library. */
export async function loadLikedUris(fetchPage: (offset: number) => Promise<{ items: any[]; next: string | null } | null>): Promise<string[]> {
 const uris: string[] = [];
 let offset = 0;
 for (;;) {
  const page = await fetchPage(offset);
  if (!page || !Array.isArray(page.items)) throw new Error("Could not load all liked songs. Try again.");
  for (const item of page.items) if (item?.track?.uri && item.track.type === "track" && !item.track.is_local) uris.push(item.track.uri);
  if (!page.next) return uris;
  if (!page.items.length) throw new Error("Could not load all liked songs. Try again.");
  offset += page.items.length;
 }
}

/** A URI list cannot use Spotify's context offset; put the selected song first instead. */
export function likedPlaybackUris(uris: string[], selected?: string): string[] {
 const index = selected ? uris.indexOf(selected) : -1;
 return index < 0 ? uris : [uris[index], ...uris.slice(0, index), ...uris.slice(index + 1)];
}

/** Spotify can choose another track if a new context starts while shuffle is on. */
export async function playSelectedWithShuffle(options: {
 shuffle: boolean;
 setShuffle: (enabled: boolean) => Promise<void>;
 start: () => Promise<void>;
 waitForShuffleOff: () => Promise<void>;
 waitForSelection: () => Promise<void>;
}): Promise<void> {
 if (!options.shuffle) { await options.start(); return; }
 await options.setShuffle(false);
 try {
  await options.waitForShuffleOff();
  await options.start();
  await options.waitForSelection();
 } finally {
  await options.setShuffle(true);
 }
}


/** Spotify resolves the entire Liked Songs collection on the player, including unloaded pages. */
export async function playLikedSelection(selected: string, start: (body: Record<string, unknown>, verifyShuffle?: string) => Promise<void>, loadUris: () => Promise<string[]>) {
 try {
  await start({ context_uri: "spotify:collection:tracks", offset: { uri: selected } }, selected);
 } catch (error) {
  // Older Connect players can reject the collection context as an invalid request.
  if ((error as { status?: number })?.status !== 400) throw error;
  await start({ uris: likedPlaybackUris(await loadUris(), selected) }, selected);
 }
}

export async function stepPlayback(options: Parameters<typeof playAfterSkip>[0] & {
 direction: "previous" | "next";
 position?: number;
 next: () => Promise<unknown>;
 previous: () => Promise<unknown>;
 restart: () => Promise<void>;
}) {
 if (options.direction === "previous") {
  const restart = restartsSong(options.position);
  if (restart) await options.restart();
  else await options.previous();
  await playAfterSkip({ ...options, from: restart ? undefined : options.from });
  return;
 }
 await options.next();
 for (let attempt = 0; attempt < 8; attempt++) {
  await options.wait();
  const now = await options.read();
  if (now?.id && now.id !== options.from) return;
 }
}
