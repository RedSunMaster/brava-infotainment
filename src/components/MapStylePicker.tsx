import React from "react";
import { Box } from "@mui/material";
import DriveButton from "./DriveButton";
import { MAP_LOOKS, type MapLook } from "../lib/mapLooks";
import { POINTER, POINTER_COLOURS } from "../lib/minecraftPointer";
import CircuitPreview from "../looks/circuitPreview";
import ComicPreview from "../looks/comicPreview";
import InkPreview from "../looks/inkPreview";
import LavaPreview from "../looks/lavaPreview";
import RugPreview from "../looks/rugPreview";
import SeaPreview from "../looks/seaPreview";
import StarsPreview from "../looks/starsPreview";
import StitchedPreview from "../looks/stitchedPreview";

/** The newer styles' own pictures, 160 by 90. */
const PREVIEWS: Partial<Record<MapLook, React.ComponentType>> = { rug: RugPreview, lava: LavaPreview, stitched: StitchedPreview, ink: InkPreview, stars: StarsPreview, sea: SeaPreview, circuit: CircuitPreview, comic: ComicPreview };

/** The same few streets by a river, drawn in each style. */
const ROADS = "M-5 62H165M52 -5V95M118 -5V95M52 24H118";
const RIVER = "M-5 8C30 6 34 34 78 40S140 84 165 78";

/** The streets again as a map from the game, a letter for each pixel: grass and its light and dark shades, trees, sand, water, road, roofs. */
const PIXELS = [
	"wWwsggGgRgggtTgggggRggTt", "wwWwsgggRggtTtggGggRgtTt", "WwwWwsggRgGgtgggggGRggtg", "swwWwwsgRRRRRRRRRRRRgggG", "gsswWwwsRwssgggGgggRgbbg",
	"ggGsswWwRwWwssggggGRgbBg", "tggggsswRwwWwwsgggGRgBbg", "TtgGpPgsRsswWwWsgggRgggg", "tTggPpggRggsswwWwsgRgGgg", "ggggpPgGRgggGsswWwsRgggg",
	"RRRRRRRRRRRRRRRRRRRRRRRR", "ggGgtggRRgggggGgsswRWwsg", "gtTtTtgGRgpPpggggGsRwWww", "tTtTtgggRgPpPgGggggRswWw",
];
const PIXEL_COLOURS: Record<string, string> = {
	g: "#6d9930", G: "#7fb238", t: "#006a00", T: "#007c00", s: "#d5c98c", w: "#3737dc", W: "#4040ff", R: "#606060", p: "#7b663e", P: "#8f7748", b: "#842c2c", B: "#993333",
};

const pixels = (rows: readonly string[], colours: Record<string, string>) => rows.flatMap((row, y) => [...row].map((pixel, x) => colours[pixel] && <rect key={`${x},${y}`} x={x} y={y} width="1.02" height="1.02" fill={colours[pixel]} />));

/** How a picture on a button is framed, whatever is in it: 160 by 90. */
export const PICTURE = { viewBox: "0 0 160 90", width: "100%", "aria-hidden": true, preserveAspectRatio: "xMidYMid slice", style: { display: "block", borderRadius: 8, aspectRatio: "16 / 9" } } as const;

function Preview({ look }: { look: MapLook }) {
	const Picture = PREVIEWS[look];
	if (Picture) return <svg {...PICTURE}><Picture /></svg>;
	if (look === "pacman") return (
		<svg {...PICTURE}>
			<rect width="160" height="90" fill="#000" />
			<g fill="none" strokeLinecap="round"><path d={ROADS} stroke="#2323ff" strokeWidth="14" /><path d={ROADS} stroke="#000" strokeWidth="10" /></g>
			<path d="M66 62l7.8-4.5a9 9 0 1 0 0 9Z" fill="#ffe600" />
			{[84, 96, 108, 130, 142].map(x => <circle key={x} cx={x} cy="62" r="1.8" fill="#fab9b0" />)}
		</svg>
	);
	if (look === "minecraft") return (
		<svg {...PICTURE}>
			<g transform="scale(6.67)">{pixels(PIXELS, PIXEL_COLOURS)}</g>
			<g transform="translate(70 53) scale(3.4)">{pixels(POINTER, POINTER_COLOURS)}</g>
		</svg>
	);
	return (
		<svg {...PICTURE}>
			<rect width="160" height="90" fill="#eef0ea" /><rect x="60" y="68" width="50" height="30" fill="#bfe6b4" />
			<path d={RIVER} fill="none" stroke="#9adcfb" strokeWidth="13" />
			<path d={ROADS} fill="none" stroke="#b4bccb" strokeWidth="9" /><path d={ROADS} fill="none" stroke="#fff" strokeWidth="6" />
			<rect x="128" y="22" width="24" height="26" rx="2" fill="#e4dccf" /><rect x="18" y="38" width="20" height="16" rx="2" fill="#e4dccf" />
		</svg>
	);
}

/** Settings → Display: how the map is drawn, each style shown as a little map. */
export default function MapStylePicker({ value, onChange }: { value: MapLook; onChange: (look: MapLook) => void }) {
	return (
		<Box role="group" aria-label="Map style" sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
			{MAP_LOOKS.map(({ id, name }) => (
				<DriveButton key={id} className="settings-option" variant={value === id ? "contained" : "outlined"} aria-pressed={value === id} onClick={() => onChange(id)} sx={{ flexDirection: "column", gap: 1, py: 1 }}>
					<Preview look={id} />
					<span>{name}</span>
				</DriveButton>
			))}
		</Box>
	);
}
