import { useCallback, useEffect, useRef, useState } from "react";
import type { SpotifyQueueItem } from "./useSpotify";

export interface LocalTrack { path: string; name: string }
export interface LocalPlaylist { name: string; tracks: LocalTrack[]; downloadId?: string }
export interface DownloadJob { id: string; name: string; state: "running" | "complete" | "partial" | "failed"; message: string; playlist?: LocalPlaylist }
interface DownloadBridge { start(name: string, tracks: SpotifyQueueItem[]): Promise<DownloadJob>; status(): Promise<DownloadJob | null>; ack(id: string): Promise<void>; dismiss(id: string): Promise<void>; cancel(): Promise<void>; remove(id: string): Promise<boolean> }
const downloads = () => (window as unknown as { electronMusicDownload?: DownloadBridge }).electronMusicDownload;
interface Bridge { files(): Promise<LocalTrack[]>; playlist(): Promise<LocalPlaylist | null>; read(path: string): Promise<Uint8Array> }
const bridge = () => (window as unknown as { electronLocalMusic?: Bridge }).electronLocalMusic;
const KEY = "brava-local-music-v1";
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
 const queueRef = useRef<LocalTrack[]>([]);
 const url = useRef<string | null>(null);
 const request = useRef(0);
 const updateQueue = (next: LocalTrack[]) => { queueRef.current = next; setQueue(next); };
 useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(playlists)); } catch { setError("Could not save the library. Check storage space."); } }, [playlists]);
 useEffect(() => { const player = new Audio(); audio.current = player; return () => { request.current++; player.pause(); if (url.current) URL.revokeObjectURL(url.current); audio.current = null; }; }, []);
 useEffect(() => { if (audio.current) audio.current.volume = Math.max(0, Math.min(1, volume / 100)); }, [volume]);
 useEffect(() => { let live = true; const refresh = async () => { try { const result = await downloads()?.status(); if (!live || !result) return; if (result.id !== dismissedJob.current) setDownload(result); if (result.playlist && importedJob.current !== result.id) { importedJob.current = result.id; setPlaylists(p => p.some(item => item.downloadId === result.id) ? p : [...p, { ...result.playlist!, downloadId: result.id }]); void downloads()?.ack(result.id).catch((): void => {}); } } catch { /* Retry when the next status check runs. */ } }; void refresh(); const timer = window.setInterval((): void => { void refresh(); }, 2000); return () => { live = false; window.clearInterval(timer); }; }, []);
 const cancelDownload = async () => { try { await downloads()?.cancel(); } catch { setError("Could not cancel the download."); } };
 const dismissDownload = async () => { const job = download; if (!job) return; dismissedJob.current = job.id; setDownload(null); try { await downloads()?.dismiss(job.id); } catch { /* The message stays hidden for this session. */ } };
 const downloadPlaylist = async (name: string, tracks: SpotifyQueueItem[]) => { const api = downloads(); if (!api) throw new Error("Music downloads are unavailable."); const result = await api.start(name, tracks); setDownload(result); };
 const start = useCallback(async (track: LocalTrack) => {
  const player = audio.current; const api = bridge(); if (!player || !api) return;
  const id = ++request.current; player.pause(); player.removeAttribute("src"); setPlaying(false); setCurrent(track); setError(null); setProgress(0);
  try {
   const bytes = await api.read(track.path); if (id !== request.current) return;
   const nextUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
   player.src = nextUrl; if (url.current) URL.revokeObjectURL(url.current); url.current = nextUrl;
   await player.play(); if (id === request.current) setPlaying(true);
  } catch { if (id === request.current) setError(`Could not play ${track.name}. Check that the file is still available.`); }
 }, []);
 const next = useCallback(async () => { const [first, ...rest] = queueRef.current; if (!first) { setPlaying(false); return; } updateQueue(rest); await start(first); }, [start]);
 useEffect(() => { const player = audio.current; if (!player) return; const ended = (): void => { void next(); }; const time = () => setProgress(player.currentTime); const failed = () => { setPlaying(false); setError("This audio file could not be played."); }; player.addEventListener("ended", ended); player.addEventListener("timeupdate", time); player.addEventListener("error", failed); return () => { player.removeEventListener("ended", ended); player.removeEventListener("timeupdate", time); player.removeEventListener("error", failed); }; }, [next]);
 const playList = async (tracks: LocalTrack[], index = 0) => {
  const remaining = [...tracks.slice(index + 1), ...tracks.slice(0, index)];
  if (shuffle) for (let i = remaining.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [remaining[i], remaining[j]] = [remaining[j], remaining[i]]; }
  updateQueue(remaining); if (tracks[index]) await start(tracks[index]);
 };
 const importFiles = async () => { try { const files = await bridge()?.files(); if (files?.length) setPlaylists(p => [...p, { name: "Imported music", tracks: files }]); } catch { setError("Could not import the music files."); } };
 const importPlaylist = async () => { try { const playlist = await bridge()?.playlist(); if (playlist) { if (!playlist.tracks.length) setError("The playlist contains no supported local audio files."); else setPlaylists(p => [...p, playlist]); } } catch { setError("Could not import the playlist."); } };
 const pause = async () => { request.current++; audio.current?.pause(); setPlaying(false); };
 const play = async () => { if (!current) return; if (!audio.current?.src) { await start(current); return; } try { await audio.current.play(); setPlaying(true); } catch { await start(current); } };
 return { playlists, download, downloadPlaylist, cancelDownload, dismissDownload, queue, current, playing, shuffle, error, progress, importFiles, importPlaylist, playList, pause, play, next, toggleShuffle: () => { if (!shuffle) { const shuffled = [...queueRef.current]; for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; } updateQueue(shuffled); } setShuffle(!shuffle); }, enqueue: (track: LocalTrack) => updateQueue([...queueRef.current, track]), removeQueue: (index: number) => updateQueue(queueRef.current.filter((_, i) => i !== index)), removePlaylist: (index: number) => { const id = playlists[index]?.downloadId; setPlaylists(p => p.filter((_, i) => i !== index)); if (id) void downloads()?.remove(id).catch((): void => {}); }, setError };
}
export type LocalMusic = ReturnType<typeof useLocalMusic>;
