import QueueMusicRounded from "@mui/icons-material/QueueMusicRounded";
import LibraryMusicRounded from "@mui/icons-material/LibraryMusicRounded";
import MoreHorizRounded from "@mui/icons-material/MoreHorizRounded";
import KeyboardArrowDownRounded from "@mui/icons-material/KeyboardArrowDownRounded";
import SkipPreviousRounded from "@mui/icons-material/SkipPreviousRounded";
import SkipNextRounded from "@mui/icons-material/SkipNextRounded";
import PauseRounded from "@mui/icons-material/PauseRounded";
import ShuffleRounded from "@mui/icons-material/ShuffleRounded";
import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import MusicNoteRounded from "@mui/icons-material/MusicNoteRounded";
import PlaylistAddRounded from "@mui/icons-material/PlaylistAddRounded";
import CheckRounded from "@mui/icons-material/CheckRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import VerticalAlignTopRounded from "@mui/icons-material/VerticalAlignTopRounded";
import QueuePlayNextRounded from "@mui/icons-material/QueuePlayNextRounded";
import GraphicEqRounded from "@mui/icons-material/GraphicEqRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import FavoriteRounded from "@mui/icons-material/FavoriteRounded";
import SearchRounded from "@mui/icons-material/SearchRounded";
import DownloadDoneRounded from "@mui/icons-material/DownloadDoneRounded";
import DownloadForOfflineRounded from "@mui/icons-material/DownloadForOfflineRounded";
import DownloadingRounded from "@mui/icons-material/DownloadingRounded";
import {
	Box,
	CircularProgress,
	InputBase,
	Typography,
} from "@mui/material";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	SpotifyEpisode,
	SpotifyQueueItem,
	SpotifyShow,
} from "../hooks/useSpotify";
import { describeProgress } from "../lib/spotifyShows";
import QuietNotice from "./QuietNotice";
import DriveButton from "./DriveButton";
import { fetchAllTracks, type DownloadSource } from "../lib/offlineLibrary";
import { useKeyboard } from "../contexts/KeyboardContext";
import type { LocalMusic, LocalPlaylist, LocalTrack } from "../hooks/useLocalMusic";
import type { Music } from "../hooks/useMusic";
import { useOnline } from "../hooks/useOnline";
import { useCover } from "../hooks/useCover";
import { coverOf, findDownload, isOnCar, localItem, playlistKey, searchLocal, songsOnCar } from "../lib/localLibrary";

const SPOTIFY_GREEN = "#1DB954";

type LibraryTab = "playlists" | "albums" | "podcasts" | "books" | "queue" | "search" | "downloaded" | "more";

/** The three used most are always one tap away; the rest are under More. */
const TABS: { id: LibraryTab; label: string; icon: React.ReactNode }[] = [
	{ id: "queue", label: "Queue", icon: <QueueMusicRounded /> },
	{ id: "playlists", label: "Playlists", icon: <LibraryMusicRounded /> },
	{ id: "search", label: "Search", icon: <SearchRounded /> },
	{ id: "more", label: "More", icon: <MoreHorizRounded /> },
];
const MORE: { id: LibraryTab; label: string }[] = [
	{ id: "albums", label: "Albums" },
	{ id: "podcasts", label: "Podcasts" },
	{ id: "books", label: "Audiobooks" },
	{ id: "downloaded", label: "Downloaded" },
];
const RECENT_KEY = "brava-music-searches";
function readRecent(): string[] {
	try { const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(value) ? value.filter(item => typeof item === "string") : []; } catch { return []; }
}

const size = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;

/** What is open under Playlists, Albums or Downloaded, shown as its list of songs. "local" is a copy on the car. */
type Collection =
	| { kind: "local"; key: string }
	| { kind: "liked" }
	| { kind: "playlist"; id: string; uri: string; name: string; imageUrl: string; subtitle: string }
	| { kind: "album"; id: string; uri: string; name: string; imageUrl: string; subtitle: string };

function formatMs(ms: number): string {
	const s = Math.floor(ms / 1000);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const rowSx = {
    minHeight: "var(--car-target)",
	display: "flex",
	alignItems: "center",
	gap: 2,
	px: 1,
	py: 0.75,
	borderRadius: 2,
	cursor: "pointer",
	"&:hover": { bgcolor: "action.hover" },
	"&:active": { bgcolor: "action.selected" },
} as const;

const ArtImage = ({
	src,
	alt,
	size = 88,
}: {
	src: string;
	alt: string;
	size?: number;
}) =>
	src ? (
		<Box
			component="img"
			src={src}
			alt={alt}
			loading="lazy"
			decoding="async"
			sx={{
				width: size,
				height: size,
				borderRadius: 1,
				flexShrink: 0,
				objectFit: "cover",
			}}
		/>
	) : (
		<Box
			sx={{
				width: size,
				height: size,
				borderRadius: 1,
				bgcolor: "action.hover",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				flexShrink: 0,
			}}
		>
			<MusicNoteRounded
				sx={{ fontSize: size * 0.5, color: "text.secondary" }}
			/>
		</Box>
	);

/** Artwork from an address, or the cover inside a file on the car. */
const ArtBox = ({ src, alt, size = 88 }: { src: string; alt: string; size?: number }) => {
	const holder = useRef<HTMLDivElement>(null);
	const url = useCover(src, holder);
	return <Box ref={holder} sx={{ width: size, height: size, flexShrink: 0 }}><ArtImage src={url} alt={alt} size={size} /></Box>;
};

/**
 * A long list of rows, put on screen a page at a time as it is scrolled to the end. A downloaded playlist (or the queue
 * playing it) can have over a thousand songs, and building every row at once stalls the car computer for seconds.
 */
const PAGE = 60;
const GrowingList = ({ children }: { children: React.ReactNode[] }) => {
	const [shown, setShown] = useState(PAGE);
	const end = useRef<HTMLDivElement>(null);
	const more = children.length > shown;
	useEffect(() => {
		const node = end.current;
		if (!more || !node) return;
		const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setShown(count => count + PAGE); }, { rootMargin: "1500px" });
		observer.observe(node);
		return () => observer.disconnect();
	}, [more, shown]);
	return <>{more ? children.slice(0, shown) : children}{more && <div ref={end} style={{ height: 1 }} />}</>;
};

/** A button at the end of a song row. It shows a tick for a moment once it has worked. */
interface RowAction { label: string; icon: React.ReactNode; run: () => Promise<void> }
const RowActionButton = ({ action, name }: { action: RowAction; name: string }) => {
	const [state, setState] = useState<"idle" | "busy" | "done">("idle");
	const go = async () => {
		if (state === "busy") return;
		setState("busy");
		try { await action.run(); setState("done"); setTimeout(() => setState("idle"), 1500); } catch { setState("idle"); }
	};
	return <DriveButton color={state === "done" ? "primary" : "inherit"} variant="outlined" disabled={state === "busy"} aria-label={`${action.label}: ${name}`} onClick={() => void go()} sx={{ flexShrink: 0, minWidth: 0, width: 68, minHeight: 72, borderRadius: 3, "& .MuiSvgIcon-root": { fontSize: 34 } }}>{state === "done" ? <CheckRounded /> : action.icon}</DriveButton>;
};

/** A song: tap to play it; the buttons at the end act on it (add to queue, play next, and so on). */
interface TrackRowProps {
	item: SpotifyQueueItem;
	onPlay: () => void;
	actions?: RowAction[];
	playing?: boolean;
	/** The song is downloaded on the car. */
	onCar?: boolean;
	/** This is the song just tapped, which is starting. */
	pending?: boolean;
}

// Playback progress updates every second. Keep the latest actions without rebuilding every song row.
const TrackRow = ({ item, onPlay, actions = [], playing = false, pending = false, onCar = false }: TrackRowProps) => {
	const latest = useRef({ onPlay, actions });
	latest.current = { onPlay, actions };
	return <MemoTrackRow item={item} playing={playing} pending={pending} onCar={onCar} labels={actions.map(action => action.label).join("\0")} latest={latest} />;
};
const MemoTrackRow = React.memo(({ item, playing, pending, onCar, latest }: { item: SpotifyQueueItem; playing: boolean; pending: boolean; onCar: boolean; labels: string; latest: React.MutableRefObject<{ onPlay: () => void; actions: RowAction[] }> }) => (
	<Box sx={{ display: "flex", alignItems: "center", gap: 0.5, contentVisibility: "auto", containIntrinsicSize: "auto 104px" }}>
		<Box sx={{ flex: 1, minWidth: 0 }}><TrackButton item={item} onPlay={() => latest.current.onPlay()} playing={playing} pending={pending} onCar={onCar} /></Box>
		{latest.current.actions.map((action, index) => <RowActionButton key={action.label} action={{ ...action, run: () => latest.current.actions[index].run() }} name={item.name} />)}
	</Box>
), (previous, next) => previous.item === next.item && previous.playing === next.playing && previous.pending === next.pending && previous.onCar === next.onCar && previous.labels === next.labels);

const TrackButton = ({
	item,
	onPlay,
	playing = false,
	pending = false,
	onCar = false,
}: {
	item: SpotifyQueueItem;
	onPlay: () => void;
	playing?: boolean;
	pending?: boolean;
	onCar?: boolean;
}) => (
	<Box component="button" type="button" data-row data-pending={pending} aria-busy={pending} sx={{ ...rowSx, width: "100%", border: 0, bgcolor: pending ? "action.selected" : "transparent", textAlign: "left", font: "inherit", transition: "opacity 0.15s" }} onClick={onPlay}>
		<ArtBox src={item.albumArt} alt={item.name} />
		<Box sx={{ flex: 1, minWidth: 0 }}>
			<Typography
				sx={{
					color: playing || pending ? "success.main" : "text.primary",
					fontSize: 24,
					fontWeight: playing ? 700 : 500,
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap",
				}}
			>
				{playing && <GraphicEqRounded aria-label="Playing now" sx={{ fontSize: 26, mr: 0.75, verticalAlign: "text-bottom" }} />}{item.name}
			</Typography>
			<Typography
				sx={{
					color: "text.secondary",
					fontSize: 24,
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap",
				}}
			>
				{onCar && <DownloadForOfflineRounded aria-label="On this car" sx={{ color: "success.main", fontSize: 26, mr: 0.75, verticalAlign: "text-bottom" }} />}{item.artists}
			</Typography>
		</Box>
		<Typography
			sx={{ color: "text.secondary", fontSize: 24, flexShrink: 0 }}
		>
			{pending ? <CircularProgress size={28} aria-label="Starting" sx={{ color: "success.main", verticalAlign: "middle" }} /> : item.durationMs > 0 ? formatMs(item.durationMs) : ""}
		</Typography>
	</Box>
);

/** A playlist, album or Liked Songs as a large cover tile; tapping it opens its songs. */
const CollectionCard = ({ name, imageUrl, subtitle, onOpen, icon, saved }: { name: string; imageUrl: string; subtitle: string; onOpen: () => void; icon?: React.ReactNode; /** Said under the name when there is a copy on the car. */ saved?: string }) => (
 <Box component="button" type="button" onClick={onOpen} sx={{ display: "flex", flexDirection: "column", gap: 0.5, width: "100%", minWidth: 0, px: 0.5, py: 0, border: 0, borderRadius: 3, bgcolor: "transparent", color: "text.primary", font: "inherit", textAlign: "left", cursor: "pointer", contentVisibility: "auto", containIntrinsicSize: "auto 340px", "&:focus-visible": { outline: "3px solid", outlineColor: "primary.main" } }}>
  <Box sx={{ position: "relative", width: "100%", aspectRatio: "1", borderRadius: 3, overflow: "hidden", "& > div, & img, & > div > div": { width: "100% !important", height: "100% !important" } }}>
   {icon ?? <ArtBox src={imageUrl} alt="" size={300} />}
   {/* Downloaded (or downloading) to the car: a badge on the cover, readable at a glance. A span, so the cover's sizing rule leaves it alone. */}
   {(saved === "Downloaded" || saved === "Downloading") && <Box component="span" aria-hidden sx={{ position: "absolute", right: 10, bottom: 10, width: 52, height: 52, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%", bgcolor: "rgba(0,0,0,0.7)", color: SPOTIFY_GREEN }}>{saved === "Downloaded" ? <DownloadForOfflineRounded sx={{ fontSize: 46 }} /> : <DownloadingRounded sx={{ fontSize: 40 }} />}</Box>}
  </Box>
  <Typography noWrap sx={{ fontSize: 26, fontWeight: 700 }}>{name}</Typography>
  <Typography noWrap sx={{ color: saved ? "primary.main" : "text.secondary", fontSize: 20, fontWeight: saved ? 700 : 400 }}>{saved ? `${saved} · ` : ""}{subtitle}</Typography>
 </Box>
);

const ShowRow = ({ show, onOpen }: { show: SpotifyShow; onOpen: () => void }) => (
 <Box component="button" type="button" onClick={onOpen} sx={{ display: "flex", alignItems: "center", gap: 2, width: "100%", minWidth: 0, minHeight: "var(--car-target)", p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 3, bgcolor: "background.default", color: "text.primary", textAlign: "left", cursor: "pointer", "&:focus-visible": { outline: "3px solid", outlineColor: "primary.main" } }}>
  <ArtBox src={show.imageUrl} alt="" size={120} />
  <Box sx={{ minWidth: 0 }}><Typography sx={{ fontSize: 24, fontWeight: 700, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{show.name}</Typography><Typography noWrap sx={{ color: "text.secondary", fontSize: 20 }}>{show.publisher}</Typography></Box>
 </Box>
);

/** An episode or chapter, with how much is left and a thin bar showing how far you got. */
const EpisodeRow = ({ episode, onPlay }: { episode: SpotifyEpisode; onPlay: () => void }) => (
	<Box component="button" type="button" sx={{ ...rowSx, width: "100%", border: 0, bgcolor: "transparent", textAlign: "left", font: "inherit", opacity: episode.fullyPlayed ? 0.6 : 1 }} onClick={onPlay}>
		<ArtBox src={episode.imageUrl} alt="" />
		<Box sx={{ flex: 1, minWidth: 0 }}>
			<Typography sx={{ color: "text.primary", fontSize: 24, fontWeight: 500, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{episode.name}</Typography>
			<Typography noWrap sx={{ color: episode.resumeMs > 0 ? "success.main" : "text.secondary", fontSize: 22, fontWeight: episode.resumeMs > 0 ? 700 : 400 }}>{episode.showName && episode.resumeMs > 0 ? `${episode.showName} · ` : ""}{describeProgress(episode)}</Typography>
			{episode.resumeMs > 0 && episode.durationMs > 0 && <Box aria-hidden sx={{ mt: 0.5, height: 4, borderRadius: 2, bgcolor: "action.selected" }}><Box sx={{ height: "100%", width: `${Math.min(100, (episode.resumeMs / episode.durationMs) * 100)}%`, borderRadius: 2, bgcolor: "success.main" }} /></Box>}
		</Box>
	</Box>
);

/** Calls onVisible when it scrolls into view: how a long list loads another page just before you reach the end. */
const LoadMore = ({ onVisible, loading }: { onVisible: () => void; loading: boolean }) => {
	const ref = useRef<HTMLDivElement>(null);
	const latest = useRef(onVisible);
	latest.current = onVisible;
	useEffect(() => {
		const node = ref.current;
		if (!node || loading || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver((entries) => { if (entries.some(entry => entry.isIntersecting)) latest.current(); }, { rootMargin: "400px" });
		observer.observe(node);
		return () => observer.disconnect();
	}, [loading]);
	return <Box ref={ref} sx={{ gridColumn: "1 / -1", display: "flex", justifyContent: "center", py: 2, minHeight: 40 }}>{loading ? <CircularProgress size={24} sx={{ color: "success.main" }} /> : <DriveButton variant="outlined" onClick={onVisible}>Load more</DriveButton>}</Box>;
};

const EmptyState = ({ text }: { text: string }) => (
	<Typography
		sx={{
			color: "text.secondary",
			fontSize: 24,
			textAlign: "center",
			pt: 4,
			px: 2,
		}}
	>
		{text}
	</Typography>
);

interface MusicLibraryProps {
	music: Music;
	local: LocalMusic;
	onBack: () => void;
	isDriving: boolean;
}

/** What is playing, and the three controls that matter, at the foot of every page of the library. */
const PlayerBar = ({ music, onError }: { music: Music; onError: (message: string) => void }) => {
	const track = music.now;
	const run = (action: () => Promise<void>): void => void action().catch((cause: unknown): void => onError(cause instanceof Error ? cause.message : "Playback unavailable. Try again."));
	const step = { flexShrink: 0, minWidth: 0, width: 96, minHeight: 96, borderRadius: 3, "& .MuiSvgIcon-root": { fontSize: 48 } } as const;
	return <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 1, p: 1, borderRadius: 3, bgcolor: "action.hover" }}>
		<ArtImage src={track?.art ?? ""} alt="" size={88} />
		<Box sx={{ flex: 1, minWidth: 0, ml: 1 }}>
			<Typography noWrap sx={{ fontSize: 28, fontWeight: 800 }}>{track?.title ?? "Nothing playing"}</Typography>
			<Typography noWrap sx={{ fontSize: 22, color: "text.secondary" }}>{track?.artists ?? ""}</Typography>
		</Box>
		<DriveButton color="inherit" aria-label="Previous track" disabled={!track} onClick={() => run(music.previous)} sx={step}><SkipPreviousRounded /></DriveButton>
		<DriveButton variant="contained" aria-label={track?.playing ? "Pause music" : "Play music"} onClick={() => run(track?.playing ? music.pause : music.play)} sx={{ ...step, width: 112 }}>{track?.playing ? <PauseRounded /> : <PlayArrowRounded />}</DriveButton>
		<DriveButton color="inherit" aria-label="Next track" disabled={!music.canNext} onClick={() => run(music.next)} sx={step}><SkipNextRounded /></DriveButton>
	</Box>;
};

const MusicLibrary = ({
	music,
	local,
	onBack,
	isDriving,
}: MusicLibraryProps) => {
	const spotify = music.spotify;
	const online = useOnline();
	/** Whether Spotify can be browsed. Without it the same tabs show what is on the car. */
	const available = spotify.isConnected && online;
	const {
		queue,
		playlists,
		searchResults,
		isLibraryLoading,
		fetchQueue,
		fetchPlaylists,
		search,
		playTrack,
		playContext,
		playLiked,
		addToQueue,
		albums,
		fetchAlbums,
		queueNow,
		queueAdded,
		skipToQueued,
		fetchMorePlaylists,
		playlistsLoading,
		hasMorePlaylists,
		fetchCollectionTracks,
		shows,
		audiobooks,
		fetchShows,
		fetchAudiobooks,
		fetchEpisodes,
		fetchContinueListening,
		playEpisodes,
	} = spotify;

	const playingId = music.source === "spotify" ? spotify.track?.id ?? null : null;
	const localPlayingPath = music.source === "local" ? local.current?.path ?? null : null;
	// Spotify can only add to the end of what was added by hand: it has no "play next", removing or reordering.
	const queueActions = (item: SpotifyQueueItem): RowAction[] => [
		{ label: "Add to queue", icon: <PlaylistAddRounded />, run: async () => {
			setActionError(null);
			try { await addToQueue(item.uri, item); rememberSearch(); }
			catch (error) { setActionError(error instanceof Error ? error.message : "Could not add that song."); throw error; }
		} },
	];
	// One prompt covers every missing permission, instead of a message in each tab.
	const permissionProblem = available && (spotify.needsReconnect || /permission|reconnect/i.test(spotify.error ?? ""));

	const { showKeyboard, hideKeyboard } = useKeyboard();
	const [tab, setTab] = useState<LibraryTab>("queue");
	// A playlist, album or Liked Songs opened to see its songs.
	const [collection, setCollection] = useState<Collection | null>(null);
	const [collectionTracks, setCollectionTracks] = useState<SpotifyQueueItem[]>([]);
	const [collectionLoading, setCollectionLoading] = useState(false);
	const [nextOffset, setNextOffset] = useState<number | null>(null);
	const collectionGeneration = useRef(0);
	const loadingPage = useRef(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const showLoadError = (error: unknown) => setActionError(error instanceof Error ? error.message : "Could not load songs. Try again.");
	useEffect(() => { setCollection(null); }, [tab]);
	useEffect(() => {
		const generation = ++collectionGeneration.current;
		setCollectionTracks([]); setNextOffset(null); loadingPage.current = false;
		if (!collection || collection.kind === "local") { setCollectionLoading(false); return; }
		loadingPage.current = true; setCollectionLoading(true);
		const id = collection.kind === "liked" ? "" : collection.id;
		const art = collection.kind === "liked" ? "" : collection.imageUrl;
		void fetchCollectionTracks(collection.kind, id, art, 0).then(page => {
			if (generation === collectionGeneration.current) { setCollectionTracks(page.items); setNextOffset(page.nextOffset); }
		}).catch((error: unknown) => { if (generation === collectionGeneration.current) showLoadError(error); }).finally(() => { if (generation === collectionGeneration.current) { loadingPage.current = false; setCollectionLoading(false); } });
		return () => { collectionGeneration.current++; };
	}, [collection, fetchCollectionTracks]);
	async function loadMoreSongs() {
		if (!collection || collection.kind === "local" || nextOffset === null || loadingPage.current) return;
		const generation = collectionGeneration.current;
		loadingPage.current = true; setCollectionLoading(true);
		try {
			const page = await fetchCollectionTracks(collection.kind, collection.kind === "liked" ? "" : collection.id, collection.kind === "liked" ? "" : collection.imageUrl, nextOffset);
			if (generation === collectionGeneration.current) { setCollectionTracks(previous => [...previous, ...page.items]); setNextOffset(page.nextOffset); }
		} catch (error) { if (generation === collectionGeneration.current) showLoadError(error); }
		finally { if (generation === collectionGeneration.current) { loadingPage.current = false; setCollectionLoading(false); } }
	}
	const [startingPlayback, setStartingPlayback] = useState(false);
 const [preparingDownload, setPreparingDownload] = useState(false);
 const downloadRunning = local.download?.state === "running";
 /** Downloads a collection, or downloads it again to bring the copy on the car up to date. */
 async function download(source: DownloadSource, art = "") {
  if (preparingDownload || downloadRunning) return;
  setPreparingDownload(true); setActionError(null);
  try { await local.downloadPlaylist(source.name, await fetchAllTracks(fetchCollectionTracks, source, art), source); }
  catch (error) { setActionError(error instanceof Error ? error.message : "Could not start the download."); }
  finally { setPreparingDownload(false); }
 }
	// The song just tapped: it shows as starting straight away, and further taps are ignored (and the rest dimmed) until it has.
	const [pendingUri, setPendingUri] = useState<string | null>(null);
	async function playItem(action: () => Promise<void>, tapped?: SpotifyQueueItem) {
		if (startingPlayback) return;
		setStartingPlayback(true);
		setPendingUri(tapped ? tapped.uri || tapped.id : null);
		setActionError(null);
		const remote = !!tapped && tapped.uri.startsWith("spotify:");
		if (remote) spotify.announceTrack(tapped);
		try {
			await action();
			hideKeyboard();
		} catch (error) {
			if (remote) spotify.cancelAnnounce();
			setActionError(error instanceof Error ? error.message : "Playback unavailable. Try again.");
		}
		finally { setStartingPlayback(false); setPendingUri(null); }
	}
	// Podcasts and books: a list of shows, and one opened to see its episodes or chapters.
	const [openShow, setOpenShow] = useState<SpotifyShow | null>(null);
	const [episodes, setEpisodes] = useState<SpotifyEpisode[]>([]);
	const [continueList, setContinueList] = useState<SpotifyEpisode[]>([]);
	const [episodesLoading, setEpisodesLoading] = useState(false);
	useEffect(() => { setOpenShow(null); }, [tab]);
	useEffect(() => {
		if (!openShow) return;
		let cancelled = false;
		setEpisodes([]);
		setEpisodesLoading(true);
		fetchEpisodes(openShow).then(list => { if (!cancelled) setEpisodes(list); }).finally(() => { if (!cancelled) setEpisodesLoading(false); });
		return () => { cancelled = true; };
	}, [openShow, fetchEpisodes]);
	useEffect(() => {
		if (tab !== "podcasts" || !available) return;
		let cancelled = false;
		fetchContinueListening().then(list => { if (!cancelled) setContinueList(list); }).catch((): void => undefined);
		return () => { cancelled = true; };
	}, [tab]);
	const [searchQuery, setSearchQuery] = useState("");
	const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		if (tab !== "search") hideKeyboard();
		if (!available) return;
		if (tab === "queue") fetchQueue();
		else if (tab === "albums") fetchAlbums();
		else if (tab === "playlists") fetchPlaylists();
		else if (tab === "podcasts") fetchShows();
		else if (tab === "books") fetchAudiobooks();
	}, [tab, available, fetchQueue, fetchAlbums, fetchPlaylists, fetchShows, fetchAudiobooks, hideKeyboard]);

	useEffect(() => {
		if (tab !== "search" || !available) return;
		if (debounceRef.current) clearTimeout(debounceRef.current);
		if (!searchQuery.trim()) {
			search("");
			return;
		}
		debounceRef.current = setTimeout(() => search(searchQuery), 250);
		return () => {
			if (debounceRef.current) clearTimeout(debounceRef.current);
		};
	}, [searchQuery, search, tab, available]);

	const [recent, setRecent] = useState(readRecent);
	/** A search that led somewhere is kept for next time. */
	function rememberSearch() {
		const query = searchQuery.trim();
		if (tab !== "search" || !query) return;
		const list = [query, ...readRecent().filter(item => item.toLowerCase() !== query.toLowerCase())].slice(0, 8);
		setRecent(list);
		try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* Kept for this session only. */ }
	}
	// The queue moves on as songs finish.
	const playing = spotify.track?.id;
	useEffect(() => {
		if (tab !== "queue" || !available || !playing) return;
		const timer = window.setTimeout((): void => void fetchQueue(), 800);
		return () => window.clearTimeout(timer);
	}, [playing]); // Only when the song changes: opening the tab already loads the queue.

	const [confirmClear, setConfirmClear] = useState(false);
	const openPlaylist = collection?.kind === "local" ? local.playlists.find(p => playlistKey(p) === collection.key) : undefined;
	// A copy that was removed, or replaced by an update, closes its list.
	useEffect(() => { if (collection?.kind === "local" && !openPlaylist) setCollection(null); }, [collection, openPlaylist]);
	// Names are read from the files only for what is on screen (all of them when searching).
	const { loadTags } = local;
	useEffect(() => {
		if (openPlaylist) void loadTags(openPlaylist.tracks);
		else if (tab === "queue") void loadTags(local.queue);
		else if (tab === "search") void loadTags(local.playlists.flatMap(p => p.tracks));
	}, [tab, openPlaylist, local.queue, local.playlists, loadTags]);
	const onCar = useMemo(() => songsOnCar(local.playlists), [local.playlists]);
	const savedMark = (found?: LocalPlaylist) => found ? found.downloading ? "Downloading" : "Downloaded" : undefined;
	const localKind = (p: LocalPlaylist) => p.downloading ? "Downloading" : p.downloadId && downloadRunning && local.download?.id === p.downloadId ? "Updating" : p.downloadId ? "Downloaded" : "On this car";
	const total = Object.values(local.storage).reduce((sum, bytes) => sum + bytes, 0);
	const localSubtitle = (p: LocalPlaylist) => [`${p.tracks.length} ${p.tracks.length === 1 ? "song" : "songs"}`, p.downloadId && local.storage[p.downloadId] ? size(local.storage[p.downloadId]) : ""].filter(Boolean).join(" · ");
	const localCard = (p: LocalPlaylist) => <CollectionCard key={playlistKey(p)} name={p.name} imageUrl={p.tracks[0] ? coverOf(p.tracks[0].path) : ""} subtitle={localSubtitle(p)} saved={localKind(p)} onOpen={() => setCollection({ kind: "local", key: playlistKey(p) })} />;
	const localActions = (track: LocalTrack): RowAction[] => [
		{ label: "Add to queue", icon: <PlaylistAddRounded />, run: async () => local.enqueue(track) },
		{ label: "Play next", icon: <QueuePlayNextRounded />, run: async () => local.playNext(track) },
	];
	const localRow = (tracks: LocalTrack[], index: number, key: string) => <TrackRow key={key} item={localItem(tracks[index], local.tags)} onPlay={() => { rememberSearch(); void playItem(() => music.playLocal(tracks, index), localItem(tracks[index], local.tags)); }} pending={pendingUri === tracks[index].path} actions={localActions(tracks[index])} playing={tracks[index].path === localPlayingPath} />;
	const queuedRows = () => local.queue.map((t, i) => <TrackRow key={`${t.path}-${i}`} item={localItem(t, local.tags)} onPlay={() => void playItem(() => music.playQueued(i), localItem(t, local.tags))} pending={pendingUri === t.path} actions={[
		...(i > 0 ? [{ label: "Play next", icon: <VerticalAlignTopRounded />, run: async () => local.moveToNext(i) }] : []),
		{ label: "Remove from queue", icon: <CloseRounded />, run: async () => local.removeQueue(i) },
	]} />);
	const grid = { display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 2, alignContent: "start" } as const;
	/** Nothing to show yet, so a spinner takes its place. A list already on screen stays there while it is loaded again. (Playlists have their own.) */
	const firstLoad = tab === "albums" ? !albums.length : tab === "podcasts" ? !shows.length : tab === "books" && !audiobooks.length;
	const heading = { fontSize: 22, fontWeight: 700, color: "text.secondary", px: 1, mb: 0.5 } as const;

	return (
		<Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
			{startingPlayback && <Typography role="status" sx={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Starting playback</Typography>}
			{(actionError || local.error || (available && spotify.error && !permissionProblem)) && <Box sx={{ mb: 1 }}><QuietNotice onClose={actionError ? () => setActionError(null) : local.error ? () => local.setError(null) : spotify.clearError}>{actionError || local.error || spotify.error}</QuietNotice></Box>}
			{!available && <Typography role="status" sx={{ mb: 1, px: 1, fontSize: 20, color: "text.secondary" }}>{online ? "Spotify is not connected." : "You\u2019re offline."} Showing music on this car.</Typography>}
			{local.download && <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1, px: 1.5, borderRadius: 2, bgcolor: "action.hover" }}>
				{local.download.state === "running" && <CircularProgress size={28} />}
				<Typography role="status" noWrap sx={{ flex: 1, minWidth: 0, fontSize: 20 }}>{local.download.name}: {local.download.message}</Typography>
				{local.download.state === "running"
					? <DriveButton onClick={() => void local.cancelDownload()} sx={{ minHeight: 64 }}>Cancel</DriveButton>
					: <DriveButton onClick={() => void local.dismissDownload()} aria-label="Dismiss download message" sx={{ minHeight: 64 }}>Dismiss</DriveButton>}
			</Box>}
			{permissionProblem && <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1, px: 1.5, py: 1, borderRadius: 2, bgcolor: "action.hover", border: "1px solid", borderColor: "warning.main" }}>
				<WarningAmberRounded aria-hidden sx={{ color: "warning.main", fontSize: 30, flexShrink: 0 }} />
				<Typography sx={{ flex: 1, minWidth: 0, fontSize: 22 }}>{isDriving ? "Spotify needs permission for some features. Reconnect when parked." : "Spotify needs permission for some features."}</Typography>
				<DriveButton variant="contained" disabled={isDriving} onClick={() => void spotify.connect()} sx={{ flexShrink: 0, minHeight: 64, px: 3 }}>Reconnect Spotify</DriveButton>
			</Box>}
			{/* ── Header and tabs ── */}
			<Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
				{MORE.some(item => item.id === tab) && <DriveButton color="inherit" aria-label="Back to More" onClick={() => setTab("more")} sx={{ minWidth: 0, width: 72, minHeight: 72 }}><ArrowBackRounded /></DriveButton>}
				<Typography component="h2" noWrap sx={{ flex: 1, minWidth: 0, fontSize: 36, fontWeight: 800 }}>{MORE.find(item => item.id === tab)?.label ?? TABS.find(item => item.id === tab)?.label}</Typography>
				<DriveButton color="inherit" aria-label="Back to now playing" onClick={() => { hideKeyboard(); onBack(); }} sx={{ minWidth: 0, width: 88, minHeight: 72, borderRadius: 3, bgcolor: "action.hover", "& .MuiSvgIcon-root": { fontSize: 44 } }}><KeyboardArrowDownRounded /></DriveButton>
			</Box>
			<Box component="nav" aria-label="Library" sx={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 1, mb: 1.5 }}>
				{TABS.map((t) => {
					const on = tab === t.id || (t.id === "more" && MORE.some(item => item.id === tab));
					return <DriveButton key={t.id} aria-pressed={on} variant={on ? "contained" : "text"} color={on ? "primary" : "inherit"} onClick={() => setTab(t.id)} sx={{ minWidth: 0, minHeight: 96, borderRadius: 3, flexDirection: "column", bgcolor: on ? undefined : "action.hover", fontSize: 22, "& .MuiSvgIcon-root": { fontSize: 38 } }}>{t.icon}{t.label}</DriveButton>;
				})}
			</Box>

			{/* ── Search input ── */}
			{tab === "search" && (
				<Box
					sx={{
						display: "flex",
						alignItems: "center",
						gap: 1,
						bgcolor: "action.hover",
						borderRadius: 2,
						px: 1.5,
						py: 0.75,
						mb: 1,
					}}
				>
					<SearchRounded
						sx={{
							fontSize: 28,
							color: "text.secondary",
							flexShrink: 0,
						}}
					/>
					<InputBase
						autoFocus
						placeholder="Artists, songs..."
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						inputProps={{ inputMode: "none" }}
						onFocus={() => showKeyboard()}
						onClick={() => showKeyboard()}
						sx={{
							flex: 1,
							color: "text.primary",
							fontSize: 24,
							"& .MuiInputBase-input::placeholder": {
								color: "text.secondary",
								opacity: 1,
							},
						}}
					/>
				</Box>
			)}

			{/* ── Scrollable list ── */}
			<Box
				sx={{
					flex: 1,
					minHeight: 0,
					overflowY: "auto",
					"& [data-row][data-pending=false]": { opacity: startingPlayback ? 0.45 : 1 },
					overflowX: "hidden",
					"&::-webkit-scrollbar": { width: 3 },
					"&::-webkit-scrollbar-track": { background: "transparent" },
					"&::-webkit-scrollbar-thumb": {
						bgcolor: "action.selected",
						borderRadius: 2,
					},
				}}
			>
				{openPlaylist ? <Box>
					<Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1 }}>
						<DriveButton color="inherit" aria-label="Back to the list" onClick={() => setCollection(null)} sx={{ flexShrink: 0, minWidth: 0, width: 64, minHeight: 64 }}><ArrowBackRounded /></DriveButton>
						<Box sx={{ flex: 1, minWidth: 0 }}>
							<Typography noWrap sx={{ fontSize: 26, fontWeight: 800 }}>{openPlaylist.name}</Typography>
							<Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>{localKind(openPlaylist)} · {localSubtitle(openPlaylist)}</Typography>
						</Box>
						{openPlaylist.source && available && <DriveButton disabled={preparingDownload || downloadRunning} onClick={() => void download(openPlaylist.source!)}>{preparingDownload ? "Preparing…" : "Update"}</DriveButton>}
						<DriveButton disabled={isDriving} aria-label={`Remove ${openPlaylist.name} from library`} onClick={() => local.removePlaylist(local.playlists.indexOf(openPlaylist))}>Remove</DriveButton>
						<DriveButton variant="contained" onClick={() => void playItem(() => music.playLocal(openPlaylist.tracks, local.shuffle ? Math.floor(Math.random() * openPlaylist.tracks.length) : 0))} startIcon={<PlayArrowRounded />} sx={{ flexShrink: 0, minHeight: 64, px: 3, fontSize: 24, fontWeight: 700 }}>Play</DriveButton>
					</Box>
					<GrowingList key={playlistKey(openPlaylist)}>{openPlaylist.tracks.map((t, i) => localRow(openPlaylist.tracks, i, `${t.path}-${i}`))}</GrowingList>
				</Box> : collection && collection.kind !== "local" && (tab === "playlists" || tab === "albums") ? (() => {
					const songs = collectionTracks;
					const source: DownloadSource = collection.kind === "liked" ? { kind: "liked", id: "liked", name: "Liked Songs" } : { kind: collection.kind, id: collection.id, name: collection.name };
					const saved = findDownload(local.playlists, source.kind, source.id);
					const loading = collectionLoading && songs.length === 0;
					const playFrom = (i: number) => collection.kind === "liked" ? playLiked(songs, i) : playContext(collection.uri, songs[i]?.uri);
					return <Box>
						<Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1 }}>
							<DriveButton color="inherit" aria-label="Back to the list" onClick={() => setCollection(null)} sx={{ flexShrink: 0, minWidth: 0, width: 64, minHeight: 64 }}><ArrowBackRounded /></DriveButton>
							<Box sx={{ flex: 1, minWidth: 0 }}>
								<Typography noWrap sx={{ fontSize: 26, fontWeight: 800 }}>{collection.kind === "liked" ? "Liked Songs" : collection.name}</Typography>
								<Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>{collection.kind === "liked" ? `${songs.length}${nextOffset !== null ? "+" : ""} songs loaded` : collection.subtitle}</Typography>
							</Box>
							{saved && <DownloadDoneRounded aria-label="Downloaded" sx={{ color: "primary.main", fontSize: 36 }} />}
							<DriveButton disabled={preparingDownload || downloadRunning} onClick={() => void download(source, collection.kind === "liked" ? "" : collection.imageUrl)}>{preparingDownload ? "Preparing…" : downloadRunning ? "Downloading…" : saved ? "Update" : "Download"}</DriveButton>
							<DriveButton variant="outlined" disabled={songs.length === 0 || startingPlayback} onClick={() => void playItem(async () => { await playFrom(Math.floor(Math.random() * songs.length)); await spotify.shuffleOn(); })} startIcon={<ShuffleRounded />} sx={{ flexShrink: 0, minHeight: 64, px: 2, fontSize: 22 }}>Shuffle</DriveButton>
							<DriveButton variant="contained" disabled={songs.length === 0 || startingPlayback} onClick={() => void playItem(() => (collection.kind === "liked" ? playLiked(songs, 0) : playContext(collection.uri)))} startIcon={startingPlayback ? <CircularProgress size={24} color="inherit" /> : <PlayArrowRounded />} sx={{ flexShrink: 0, minHeight: 64, px: 3, fontSize: 24, fontWeight: 700 }}>{startingPlayback ? "Starting…" : "Play"}</DriveButton>
						</Box>
						{loading ? <Box sx={{ display: "flex", justifyContent: "center", pt: 4 }}><CircularProgress size={24} sx={{ color: "success.main" }} /></Box>
							: songs.length === 0 && nextOffset === null ? <EmptyState text={collection.kind === "liked" ? "No liked songs yet." : "No songs to show here."} />
							: <>{songs.map((item, i) => <TrackRow key={`${item.id}-${i}`} item={item} onCar={isOnCar(onCar, item)} onPlay={() => void playItem(() => playFrom(i), item)} actions={queueActions(item)} playing={item.id === playingId} pending={pendingUri === item.uri} />)}
							{nextOffset !== null && <LoadMore onVisible={() => void loadMoreSongs()} loading={collectionLoading} />}</>}
					</Box>;
				})() : tab === "more" ? <Box sx={{ display: "grid", gap: 1.5, alignContent: "start" }}>
					{MORE.map(item => <DriveButton key={item.id} color="inherit" onClick={() => setTab(item.id)} sx={{ justifyContent: "flex-start", minHeight: 112, px: 3, fontSize: 30, borderRadius: 3, bgcolor: "action.hover" }}>{item.label}</DriveButton>)}
				</Box> : tab === "downloaded" ? <Box>
					{!local.playlists.length ? <EmptyState text="Nothing on this car yet. Download a playlist or album, or import music while parked." /> : <Box sx={grid}>{local.playlists.map(localCard)}</Box>}
					<Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mt: 1.5 }}>
						<DriveButton variant="outlined" disabled={isDriving} onClick={() => void local.importFiles()}>Import music files</DriveButton>
						<DriveButton variant="outlined" disabled={isDriving} onClick={() => void local.importPlaylist()}>Import M3U playlist</DriveButton>
						<Box sx={{ flex: 1 }} />
						{total > 0 && <>
							<Typography sx={{ fontSize: 20 }}>Downloads use {size(total)}</Typography>
							{confirmClear ? <>
								<DriveButton color="error" disabled={isDriving} onClick={() => { setConfirmClear(false); void local.clearDownloads(); }}>Delete all downloads</DriveButton>
								<DriveButton onClick={() => setConfirmClear(false)}>Keep</DriveButton>
							</> : <DriveButton disabled={isDriving || downloadRunning} onClick={() => setConfirmClear(true)}>Clear downloads</DriveButton>}
						</>}
					</Box>
				</Box> : tab === "queue" ? (
					music.source === "local" && local.current ? <Box>
						<Typography sx={heading}>Now playing</Typography>
						<TrackRow item={localItem(local.current, local.tags)} onPlay={() => undefined} playing />
						<Typography sx={{ ...heading, mt: 1.5 }}>Next up</Typography>
						{local.queue.length ? <GrowingList>{queuedRows()}</GrowingList> : <EmptyState text="Nothing queued next" />}
					</Box> : <Box>
						<Typography sx={heading}>Now playing</Typography>
						{(queueNow ?? null) || spotify.track ? <TrackRow item={queueNow ?? { id: spotify.track!.id, name: spotify.track!.name, artists: spotify.track!.artists, albumArt: spotify.track!.albumArt, durationMs: spotify.track!.durationMs, uri: "" }} onPlay={() => undefined} playing /> : <EmptyState text="Nothing is playing" />}
						{local.queue.length > 0 && <>
							<Typography sx={{ ...heading, mt: 1.5 }}>Queued from this car</Typography>
							<GrowingList>{queuedRows()}</GrowingList>
						</>}
						{available && <>
							{queueAdded.length > 0 && <>
								<Typography sx={{ ...heading, mt: 1.5 }}>Added by you</Typography>
								{queueAdded.map((item, i) => <TrackRow key={`added-${item.id}-${i}`} item={item} onCar={isOnCar(onCar, item)} onPlay={() => void playItem(() => skipToQueued(item.uri, i), item)} pending={pendingUri === item.uri} />)}
							</>}
							<Typography sx={{ ...heading, mt: 1.5 }}>Next up</Typography>
							{queue.length === 0 ? <EmptyState text="Nothing queued next" /> : queue.map((item, i) => <TrackRow key={`${item.id}-${i}`} item={item} onCar={isOnCar(onCar, item)} onPlay={() => void playItem(() => skipToQueued(item.uri, queueAdded.length + i), item)} pending={pendingUri === item.uri} />)}
						</>}
					</Box>
				) : tab === "search" ? (() => {
					if (!searchQuery.trim()) return recent.length ? <>
						<Typography sx={heading}>Recent searches</Typography>
						<Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, p: 1 }}>{recent.map(item => <DriveButton key={item} color="inherit" onClick={() => { setSearchQuery(item); hideKeyboard(); }} sx={{ minHeight: 80, px: 3, borderRadius: 10, fontSize: 24, bgcolor: "action.hover" }}>{item}</DriveButton>)}</Box>
					</> : <EmptyState text="Type to search" />;
					const found = searchLocal(local.playlists, local.tags, searchQuery);
					const remote = available ? searchResults : [];
					return <>
						{found.length > 0 && <>
							<Typography sx={heading}>On this car</Typography>
							{found.map(hit => localRow(hit.tracks, hit.index, hit.tracks[hit.index].path))}
						</>}
						{remote.length > 0 && <>
							{found.length > 0 && <Typography sx={{ ...heading, mt: 1.5 }}>Spotify</Typography>}
							{remote.map((item, i) => <TrackRow key={`${item.id}-${i}`} item={item} onCar={isOnCar(onCar, item)} onPlay={() => { rememberSearch(); void playItem(() => playTrack(item.uri), item); }} actions={queueActions(item)} playing={item.id === playingId} pending={pendingUri === item.uri} />)}
						</>}
						{!found.length && !remote.length && (available && isLibraryLoading ? <Box sx={{ display: "flex", justifyContent: "center", pt: 4 }}><CircularProgress size={24} sx={{ color: "success.main" }} /></Box> : <EmptyState text="No results found" />)}
					</>;
				})() : !available ? (() => {
					if (tab === "podcasts" || tab === "books") return <EmptyState text={tab === "podcasts" ? "Podcasts need Spotify." : "Audiobooks need Spotify."} />;
					const list = local.playlists.filter(p => (p.source?.kind === "album") === (tab === "albums"));
					return list.length ? <Box sx={grid}>{list.map(localCard)}</Box> : <EmptyState text={tab === "albums" ? "No albums downloaded." : "No playlists on this car."} />;
				})() : isLibraryLoading && firstLoad ? (
					<Box sx={{ display: "flex", justifyContent: "center", pt: 4 }}>
						<CircularProgress size={24} sx={{ color: "success.main" }} />
					</Box>
				) : tab === "albums" ? (() => {
					// Downloaded albums that are no longer saved in Spotify stay in the list.
					const extra = local.playlists.filter(p => p.source?.kind === "album" && !albums.some(a => a.id === p.source!.id));
					return !albums.length && !extra.length ? <EmptyState text="No saved albums yet. Save albums in Spotify and they will show up here." /> : <Box sx={grid}>{albums.map((album) => (
						<CollectionCard
							key={album.id}
							name={album.name}
							imageUrl={album.imageUrl}
							subtitle={album.artists}
							saved={savedMark(findDownload(local.playlists, "album", album.id))}
							onOpen={() => setCollection({ kind: "album", id: album.id, uri: album.uri, name: album.name, imageUrl: album.imageUrl, subtitle: album.artists })}
						/>
					))}{extra.map(localCard)}</Box>;
				})() : tab === "playlists" ? (
					<Box sx={grid}>
						<CollectionCard
							name="Liked Songs"
							imageUrl=""
							subtitle="Your liked songs"
							saved={savedMark(findDownload(local.playlists, "liked", "liked"))}
							icon={<Box sx={{ width: 120, height: 120, borderRadius: 1, flexShrink: 0, display: "grid", placeItems: "center", background: "linear-gradient(135deg, #4510d8, #a8b6ff)" }}><FavoriteRounded sx={{ fontSize: 60, color: "#fff" }} /></Box>}
							onOpen={() => setCollection({ kind: "liked" })}
						/>
						{playlists.map((pl) => (
							<CollectionCard
								key={pl.id}
								name={pl.name}
								imageUrl={pl.imageUrl}
								subtitle={`${pl.tracksTotal} songs`}
								saved={savedMark(findDownload(local.playlists, "playlist", pl.id))}
								onOpen={() => setCollection({ kind: "playlist", id: pl.id, uri: pl.uri, name: pl.name, imageUrl: pl.imageUrl, subtitle: `${pl.tracksTotal} songs` })}
							/>
						))}
						{/* Imported music, and (once every page is in) downloads whose Spotify playlist is gone. */}
						{local.playlists.filter(p => !p.source || (p.source.kind === "playlist" && !hasMorePlaylists && !playlistsLoading && !playlists.some(pl => pl.id === p.source!.id))).map(localCard)}
						{(hasMorePlaylists || playlistsLoading) && <LoadMore onVisible={() => void fetchMorePlaylists()} loading={playlistsLoading} />}
					</Box>
				) : (
					openShow ? (
						<Box>
							<DriveButton color="inherit" onClick={() => setOpenShow(null)} startIcon={<ArrowBackRounded />} sx={{ mb: 1, minHeight: 56, justifyContent: "flex-start", maxWidth: "100%" }}><Typography noWrap sx={{ fontSize: 22, fontWeight: 700 }}>{openShow.name}</Typography></DriveButton>
							{episodesLoading ? <Box sx={{ display: "flex", justifyContent: "center", pt: 4 }}><CircularProgress size={24} sx={{ color: "success.main" }} /></Box>
								: episodes.length === 0 ? <EmptyState text="Nothing to play here" />
								: episodes.map((episode, i) => <EpisodeRow key={episode.id} episode={episode} onPlay={() => void playItem(() => (openShow.kind === "audiobook" ? playEpisodes(episodes, i) : playEpisodes([episode], 0)))} />)}
						</Box>
					) : (() => {
						const list = tab === "podcasts" ? shows : audiobooks;
						return <>
							{tab === "podcasts" && continueList.length > 0 && <Box sx={{ mb: 1.5 }}>
								<Typography sx={{ fontSize: 22, fontWeight: 700, color: "text.secondary", px: 1 }}>Continue listening</Typography>
								{continueList.map(episode => <EpisodeRow key={episode.id} episode={episode} onPlay={() => void playItem(() => playEpisodes([episode], 0))} />)}
							</Box>}
							{list.length === 0 ? <Box sx={{ display: "grid", justifyItems: "center", gap: 2, pt: 1 }}>
									<EmptyState text={tab === "podcasts" ? "Follow podcasts in Spotify and they will show up here." : "Save audiobooks in Spotify and they will show up here."} />
								</Box>
								: <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1.5 }}>{list.map(show => <ShowRow key={show.id} show={show} onOpen={() => setOpenShow(show)} />)}</Box>}
						</>;
					})()
				)}
			</Box>
			<PlayerBar music={music} onError={setActionError} />
		</Box>
	);
};

export default MusicLibrary;
