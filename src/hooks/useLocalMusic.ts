import { useCallback, useEffect, useRef, useState } from "react";
import type { SpotifyQueueItem } from "./useSpotify";
import { advance, nextRepeat, preceding, shuffled, upcoming, type RepeatMode } from "../lib/localQueue";
import { sameSource, syncDownloads, type DiskDownload, type DownloadSource } from "../lib/offlineLibrary";
import { playlistKey } from "../lib/localLibrary";
import { bringBack, parseLastMusic, type LastMusic } from "../lib/lastMusic";
import { readProfiles } from "../lib/profiles";

export interface LocalTrack { path: string; name: string }
/** `downloading`: a download still in progress, listed with the songs saved so far. */
export interface LocalPlaylist { name: string; tracks: LocalTrack[]; downloadId?: string; source?: DownloadSource; downloading?: boolean }
export interface TrackTags { title?: string; artist?: string; album?: string }
export interface DownloadJob { id: string; name: string; state: "running" | "complete" | "partial" | "failed"; message: string; playlist?: LocalPlaylist; source?: DownloadSource }
interface DownloadBridge { start(name: string, tracks: SpotifyQueueItem[], source?: DownloadSource, updateId?: string): Promise<DownloadJob>; storage(): Promise<Record<string, number>>; clear(): Promise<void>; status(): Promise<DownloadJob | null>; ack(id: string): Promise<void>; library(): Promise<DiskDownload[]>; folders?(): Promise<string[]>; dismiss(id: string): Promise<void>; cancel(): Promise<void>; remove(id: string): Promise<boolean> }
const downloads = () => (window as unknown as { electronMusicDownload?: DownloadBridge }).electronMusicDownload;
interface Bridge { files(): Promise<LocalTrack[]>; playlist(): Promise<LocalPlaylist | null>; read(path: string): Promise<Uint8Array>; tags(paths: string[]): Promise<TrackTags[]>; art(path: string): Promise<{ mime: string; data: Uint8Array } | null>; last?(profile: string): Promise<unknown>; remember?(profile: string, music: LastMusic | null): void }
const bridge = () => (window as unknown as { electronLocalMusic?: Bridge }).electronLocalMusic;
const KEY = "brava-local-music-v1";
/** Songs in a row that cannot be played before playback stops: by then it is not just the odd bad file. */
const MAX_BAD_SONGS = 3;
/** How often the place in the song is saved while it plays. */
const REMEMBER_EVERY_MS = 15_000;
/** Whose music it is. Everything is mounted again when the driver changes, so it is only read once. */
function activeProfile(): string { try { return readProfiles(localStorage).activeId; } catch { return "driver"; } }
function load(): LocalPlaylist[] {
 try { const value = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(value) ? value.filter((p: LocalPlaylist) => typeof p.name === "string" && Array.isArray(p.tracks) && p.tracks.every(t => typeof t.path === "string" && typeof t.name === "string")) : []; } catch { return []; }
}
export function useLocalMusic(volume: number) {
 const [playlists, setPlaylists] = useState<LocalPlaylist[]>(load);
 const [queue, setQueue] = useState<LocalTrack[]>([]);
 const [download, setDownload] = useState<DownloadJob | null>(null);
 const importedJob = useRef<string | null>(null);
 const dismissedJob = useRef<string | null>(null);
 const [current, setCurrent] = useState<LocalTrack | null>(null);
 const [playing, setPlaying] = useState(false);
 const [shuffle, setShuffle] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const [progress, setProgress] = useState(0);
 const audio = useRef<HTMLAudioElement | null>(null);
 const [repeat, setRepeat] = useState<RepeatMode>("off");
 const [duration, setDuration] = useState(0);
 const durationRef = useRef(duration); durationRef.current = duration;
 const [tags, setTags] = useState<Record<string, TrackTags>>({});
 const [artUrl, setArtUrl] = useState<string | null>(null);
 const [storage, setStorage] = useState<Record<string, number>>({});
 const queueRef = useRef<LocalTrack[]>([]);
 const listRef = useRef<LocalTrack[]>([]);
 const history = useRef<LocalTrack[]>([]);
 const currentRef = useRef<LocalTrack | null>(null);
 const repeatRef = useRef(repeat); repeatRef.current = repeat;
 const shuffleRef = useRef(shuffle); shuffleRef.current = shuffle;
 const playlistsRef = useRef(playlists); playlistsRef.current = playlists;
 const requestedTags = useRef(new Set<string>());
 const url = useRef<string | null>(null);
 const request = useRef(0);
 const badSongs = useRef(0);
 const skipBadSong = useRef<() => void>(() => {});
 const updateQueue = (next: LocalTrack[]) => { queueRef.current = next; setQueue(next); };
 /** Songs put in the queue by hand. As on Spotify they play before the rest of the playlist, which can be a thousand songs. */
 const added = useRef(new WeakSet<LocalTrack>());
 const byHand = (track: LocalTrack): LocalTrack => { const copy = { ...track }; added.current.add(copy); return copy; };
 /** The queue as the songs added by hand that come next, and what follows them. */
 const splitQueue = (): [LocalTrack[], LocalTrack[]] => { const all = queueRef.current; const rest = all.findIndex(t => !added.current.has(t)); return rest < 0 ? [all, []] : [all.slice(0, rest), all.slice(rest)]; };

 // ── The music comes back after the ignition has been off (see lib/lastMusic) ──
 const [profile] = useState(activeProfile);
 /** The song from last time is back, and nothing has been played since. */
 const [restored, setRestored] = useState(false);
 /** What was playing last time, until it is back or something else plays. Undefined until it has been read. */
 const waiting = useRef<LastMusic | null | undefined>(undefined);
 /** Whether the car's own music is what played last, rather than Spotify. */
 const playedLast = useRef(false);
 const listKey = useRef<string | undefined>(undefined);
 /** Where in the song to start, until its file is loaded. */
 const startAt = useRef(0);
 const remembered = useRef("");
 const remember = () => {
  const player = audio.current; const song = currentRef.current;
  if (!player || !song || !playedLast.current) return;
  const state: LastMusic = { playlist: listKey.current, song: song.path, next: queueRef.current[0]?.path, position: Math.floor(player.src ? player.currentTime : startAt.current), duration: durationRef.current, shuffle: shuffleRef.current, repeat: repeatRef.current };
  const text = JSON.stringify(state);
  if (text === remembered.current) return;
  remembered.current = text;
  bridge()?.remember?.(profile, state);
 };
 /** Spotify is what plays now: next time is not for the car's own music. */
 const forgetLast = useCallback(() => { waiting.current = null; playedLast.current = false; remembered.current = ""; bridge()?.remember?.(profile, null); }, []);
 const restore = () => {
  const back = waiting.current && !currentRef.current ? bringBack(waiting.current, playlistsRef.current) : null;
  if (!back) return;
  const { playlist, shuffle, repeat } = waiting.current!;
  waiting.current = null; playedLast.current = true;
  listKey.current = playlist; listRef.current = back.list; updateQueue(back.queue);
  currentRef.current = back.song; startAt.current = back.position;
  setCurrent(back.song); setProgress(Math.floor(back.position)); setDuration(back.duration); setShuffle(shuffle); setRepeat(repeat); setRestored(true);
 };
 useEffect(() => {
  let live = true;
  void bridge()?.last?.(profile).then(saved => { if (live && waiting.current === undefined) { waiting.current = parseLastMusic(saved); restore(); } }).catch((): void => {});
  const timer = window.setInterval(remember, REMEMBER_EVERY_MS);
  return () => { live = false; window.clearInterval(timer); };
 }, []);
 // A playlist the library had lost is only back once the files on disk have been looked at.
 useEffect(restore, [playlists]);
 useEffect(() => { if (playing) playedLast.current = true; remember(); }, [current, playing, shuffle, repeat]);

 useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(playlists)); } catch { setError("Could not save the library. Check storage space."); } }, [playlists]);
 useEffect(() => { const player = new Audio(); audio.current = player; return () => { request.current++; remember(); player.pause(); if (url.current) URL.revokeObjectURL(url.current); audio.current = null; }; }, []);
 useEffect(() => { if (audio.current) audio.current.volume = Math.max(0, Math.min(1, volume / 100)); }, [volume]);
 /** Downloads removed from the library this session, kept out while their folders are being deleted. */
 const removedDownloads = useRef(new Set<string>());
 const applyDownloads = (disk: DiskDownload[], complete: boolean, folders?: string[]) => {
  const { playlists: next, replaced, dropped } = syncDownloads(playlistsRef.current, disk.filter(d => !removedDownloads.current.has(d.id)), complete, folders && new Set(folders));
  if (next === playlistsRef.current) return;
  // Songs an update took out of a playlist are deleted: they come off the queue too.
  if (dropped.size) forget(dropped);
  for (const old of replaced) {
   removedDownloads.current.add(old.downloadId!);
   forget(new Set(old.tracks.map(t => t.path)));
   void downloads()?.remove(old.downloadId!).catch((): void => {});
  }
  playlistsRef.current = next;
  setPlaylists(next);
 };
 // Drops deleted files from playback; stops if one of them is playing.
 const forget = (stale: Set<string>) => {
  if (currentRef.current && stale.has(currentRef.current.path)) { request.current++; audio.current?.pause(); audio.current?.removeAttribute("src"); currentRef.current = null; setCurrent(null); setPlaying(false); }
  updateQueue(queueRef.current.filter(t => !stale.has(t.path)));
  listRef.current = listRef.current.filter(t => !stale.has(t.path));
  history.current = history.current.filter(t => !stale.has(t.path));
 };
 useEffect(() => {
  let live = true;
  let scannedAt = 0, wasRunning = false;
  const refresh = async () => {
   try {
    const result = await downloads()?.status();
    if (!live) return;
    // Only a change is passed on: a new object every two seconds would redraw the whole library.
    if (result && result.id !== dismissedJob.current) setDownload(known => known && JSON.stringify(known) === JSON.stringify(result) ? known : result);
    const running = result?.state === "running";
    // The library is rebuilt from the files on disk: every few seconds while a download saves songs, when one ends, and
    // now and then otherwise (on start this also brings back a download the library lost when the car was switched off).
    if (!scannedAt || running !== wasRunning || Date.now() - scannedAt > (running ? 5_000 : 60_000)) {
     scannedAt = Date.now(); wasRunning = running;
     const [disk, folders] = await Promise.all([downloads()?.library?.(), downloads()?.folders?.().catch((): undefined => undefined)]);
     if (live && disk) applyDownloads(disk, true, folders);
    }
    if (result?.playlist && importedJob.current !== result.id) {
     importedJob.current = result.id;
     applyDownloads([{ id: result.id, name: result.playlist.name, source: result.playlist.source, state: result.state === "complete" ? "complete" : "partial", tracks: result.playlist.tracks }], false);
     void downloads()?.ack(result.id).catch((): void => {});
    }
   } catch { /* Retry when the next status check runs. */ }
  };
  void refresh();
  const timer = window.setInterval((): void => { void refresh(); }, 2000);
  return () => { live = false; window.clearInterval(timer); };
 }, []);
 const cancelDownload = async () => { try { await downloads()?.cancel(); } catch { setError("Could not cancel the download."); } };
 const dismissDownload = async () => { const job = download; if (!job) return; dismissedJob.current = job.id; setDownload(null); try { await downloads()?.dismiss(job.id); } catch { /* The message stays hidden for this session. */ } };
 /** Downloads a playlist; one already on the car is updated in place (only the songs that changed are downloaded or deleted). */
 const downloadPlaylist = async (name: string, tracks: SpotifyQueueItem[], source?: DownloadSource) => {
  const api = downloads(); if (!api) throw new Error("Music downloads are unavailable.");
  const existing = source && playlistsRef.current.find(p => p.downloadId && !p.downloading && sameSource(p.source, source));
  const result = await api.start(name, tracks, source, existing ? existing.downloadId : undefined); setDownload(result);
 };
 const start = useCallback(async (track: LocalTrack, at = 0) => {
  const player = audio.current; const api = bridge(); if (!player || !api) return;
  waiting.current = null; startAt.current = at;
  const id = ++request.current; currentRef.current = track; player.pause(); player.removeAttribute("src"); setPlaying(false); setRestored(false); setCurrent(track); setError(null); setProgress(Math.floor(at)); setDuration(0);
  try {
   const bytes = await api.read(track.path); if (id !== request.current) return;
   const nextUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
   player.src = nextUrl; if (url.current) URL.revokeObjectURL(url.current); url.current = nextUrl;
   // Set before it plays, so the beginning is not heard first.
   if (startAt.current > 0) player.currentTime = startAt.current;
   await player.play(); if (id === request.current) { badSongs.current = 0; setPlaying(true); }
  } catch { if (id === request.current) skipBadSong.current(); }
 }, []);
 // One song that cannot be read or decoded must not end the music: the next one plays. It is left out of the history, or
 // going back would land on it and come straight forward again. A bad file is reported twice (play() fails and the player
 // sends an error): by the second one `request` has moved on and the player has no source, or a new one with no error.
 skipBadSong.current = () => {
  const player = audio.current; const bad = currentRef.current; if (!player || !bad) return;
  badSongs.current++;
  const step = advance(queueRef.current, listRef.current, repeatRef.current, shuffleRef.current);
  if (step.track && badSongs.current < MAX_BAD_SONGS) { console.warn("[music] skipped a song that could not be played", bad.path); updateQueue(step.queue); void start(step.track); return; }
  request.current++; player.pause(); player.removeAttribute("src"); setPlaying(false);
  setError(badSongs.current > 1 ? `Could not play the last ${badSongs.current} songs. Check that the files are still available.` : `Could not play ${bad.name}. Check that the file is still available.`);
  badSongs.current = 0;
 };
 const next = useCallback(async () => {
  const step = advance(queueRef.current, listRef.current, repeatRef.current, shuffleRef.current);
  if (!step.track) { setPlaying(false); return; }
  if (currentRef.current) history.current = [...history.current.slice(-199), currentRef.current];
  updateQueue(step.queue); await start(step.track);
 }, [start]);
 // Restarts the song after a few seconds, otherwise goes back one: to the song played before it, or with none (a song picked
 // partway down a playlist) to the one above it in the list.
 const previous = async () => {
  const player = audio.current; if (!player || !currentRef.current) return;
  const played = history.current[history.current.length - 1];
  const last = played ?? preceding(listRef.current, currentRef.current, repeatRef.current, shuffleRef.current);
  // A song brought back from last time is not loaded yet; its place is kept until it is.
  if ((player.src ? player.currentTime : startAt.current) > 3 || !last) { if (!player.src) { await start(currentRef.current); return; } player.currentTime = 0; setProgress(0); await play(); return; }
  history.current = history.current.slice(0, -1);
  updateQueue([currentRef.current, ...queueRef.current]); await start(last);
 };
 const seek = (seconds: number) => { const player = audio.current;
  if (player && !player.src && current) { startAt.current = Math.max(0, Math.min(seconds, duration || Infinity)); setProgress(Math.floor(startAt.current)); return; }
  if (!player || !Number.isFinite(player.duration)) return; player.currentTime = Math.max(0, Math.min(seconds, player.duration)); setProgress(player.currentTime); };
 useEffect(() => { const player = audio.current; if (!player) return; const ended = (): void => { if (repeatRef.current === "one") { player.currentTime = 0; void player.play().catch((): void => setPlaying(false)); return; } void next(); };
  const length = () => setDuration(Number.isFinite(player.duration) ? player.duration : 0); const time = () => setProgress(Math.floor(player.currentTime)) /* Whole seconds: the clock shows no more, and each change redraws the library. */; const failed = () => { if (player.src && player.error) skipBadSong.current(); }; player.addEventListener("durationchange", length); player.addEventListener("ended", ended); player.addEventListener("timeupdate", time); player.addEventListener("error", failed); return () => { player.removeEventListener("durationchange", length); player.removeEventListener("ended", ended); player.removeEventListener("timeupdate", time); player.removeEventListener("error", failed); }; }, [next]);
 const playList = async (tracks: LocalTrack[], index = 0) => {
  listRef.current = tracks; history.current = [];
  const from = playlistsRef.current.find(p => p.tracks === tracks); listKey.current = from && playlistKey(from);
  updateQueue(upcoming(tracks, index, shuffle)); if (tracks[index]) await start(tracks[index]);
 };
 const loadTags = useCallback(async (tracks: LocalTrack[]) => {
  const api = bridge(); if (!api?.tags) return;
  const wanted = tracks.map(t => t.path).filter(path => !requestedTags.current.has(path));
  wanted.forEach(path => requestedTags.current.add(path));
  for (let i = 0; i < wanted.length; i += 100) {
   const paths = wanted.slice(i, i + 100);
   try { const result = await api.tags(paths); setTags(known => ({ ...known, ...Object.fromEntries(paths.map((path, j) => [path, result[j] ?? {}])) })); }
   catch { paths.forEach(path => requestedTags.current.delete(path)); }
  }
 }, []);
 useEffect(() => {
  setArtUrl(null);
  if (!current) return;
  void loadTags([current]);
  let live = true; let made: string | null = null;
  void bridge()?.art?.(current.path).then(picture => { if (!live || !picture) return; made = URL.createObjectURL(new Blob([new Uint8Array(picture.data)], { type: picture.mime })); setArtUrl(made); }).catch((): void => {});
  return () => { live = false; if (made) URL.revokeObjectURL(made); };
 }, [current, loadTags]);
 const refreshStorage = useCallback(async () => { try { const sizes = await downloads()?.storage(); if (sizes) setStorage(sizes); } catch { /* Size is informational. */ } }, []);
 useEffect(() => { void refreshStorage(); }, [playlists.length, download?.state, refreshStorage]);
 const clearDownloads = async () => {
  forget(new Set(playlistsRef.current.filter(p => p.downloadId).flatMap(p => p.tracks.map(t => t.path))));
  setPlaylists(p => p.filter(item => !item.downloadId));
  try { await downloads()?.clear(); } catch { setError("Could not delete the downloads."); }
  await refreshStorage();
 };
 const importFiles = async () => { try { const files = await bridge()?.files(); if (files?.length) setPlaylists(p => [...p, { name: "Imported music", tracks: files }]); } catch { setError("Could not import the music files."); } };
 const importPlaylist = async () => { try { const playlist = await bridge()?.playlist(); if (playlist) { if (!playlist.tracks.length) setError("The playlist contains no supported local audio files."); else setPlaylists(p => [...p, playlist]); } } catch { setError("Could not import the playlist."); } };
 const pause = async () => { request.current++; audio.current?.pause(); setPlaying(false); };
 const play = async () => { if (!current) return; if (!audio.current?.src) { await start(current, startAt.current); return; } const id = request.current; try { await audio.current.play(); setPlaying(true); } catch { if (id === request.current) await start(current); } };
 return { restored, forgetLast, previous, seek, duration, repeat, cycleRepeat: () => setRepeat(nextRepeat), tags, loadTags, artUrl, storage, clearDownloads, playlists, download, downloadPlaylist, cancelDownload, dismissDownload, queue, current, playing, shuffle, error, progress, importFiles, importPlaylist, playList, pause, play, next, toggleShuffle: () => { if (!shuffle) { const [first, rest] = splitQueue(); updateQueue([...first, ...shuffled(rest)]); } setShuffle(!shuffle); }, enqueue: (track: LocalTrack) => { const [first, rest] = splitQueue(); updateQueue([...first, byHand(track), ...rest]); }, playNext: (track: LocalTrack) => updateQueue([byHand(track), ...queueRef.current]), moveToNext: (index: number) => { const track = queueRef.current[index]; if (track) updateQueue([byHand(track), ...queueRef.current.filter((_, i) => i !== index)]); }, jumpTo: async (index: number) => { const track = queueRef.current[index]; if (!track) return; if (currentRef.current) history.current = [...history.current.slice(-199), currentRef.current]; updateQueue(queueRef.current.filter((_, i) => i !== index)); await start(track); }, removeQueue: (index: number) => updateQueue(queueRef.current.filter((_, i) => i !== index)), removePlaylist: (index: number) => {
  const removed = playlists[index]; const id = removed?.downloadId;
  if (id) { removedDownloads.current.add(id); forget(new Set(removed.tracks.map(t => t.path))); }
  setPlaylists(p => p.filter((_, i) => i !== index));
  // A download still running is cancelled first: its folder cannot be deleted while songs are being saved into it.
  if (id) void Promise.resolve(download?.id === id && download.state === "running" ? downloads()?.cancel() : undefined).then(() => downloads()?.remove(id)).catch((): void => {});
 }, setError };
}
export type LocalMusic = ReturnType<typeof useLocalMusic>;
