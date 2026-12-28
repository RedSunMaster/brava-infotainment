import React from "react";

const LAND = "#c9b28d", FOLD = "#2c2338", CREAM = "#fff6e0", INK = "#211a3d", PINK = "#f01a7d";
/** Cloth patches: where, their colour, and that of their stitches. */
const PATCHES: readonly (readonly [string, string])[] = [
	["M0 0H44V34H0Z", "#cdb99a"], ["M44 0H78V34H44Z", "#a9b6bf"], ["M78 0H160V30H78Z", "#86b56b"], ["M0 34H50V90H0Z", "#d0ad94"],
	["M50 34H100V62H50Z", "#b9bd98"], ["M50 62H100V90H50Z", "#d59a9a"], ["M100 30H160V90H100Z", "#c0b25e"],
];
const WATER = "M118 0C112 16 134 26 128 44S146 74 138 90H160V0Z";
const ACROSS = "M-4 30C40 26 100 40 164 26", UP = "M52 94C60 70 66 56 88 38S112 12 114 -4";

/** The picker's little map, 160 by 90. */
export default function StitchedPreview() {
	const road = (d: string, wide: number) => <>
		<path d={d} stroke={FOLD} strokeOpacity="0.45" strokeWidth={wide + 2.4} />
		<path d={d} stroke="#fffaf0" strokeWidth={wide} />
		<path d={d} stroke="#5b78a8" strokeWidth={wide - 1.6} strokeDasharray="4 2.4" />
		<path d={d} stroke="#fffaf0" strokeWidth={wide - 4} />
	</>;
	return <g fill="none">
		<rect width="160" height="90" fill={LAND} />
		{PATCHES.map(([d, colour]) => <g key={d}><path d={d} fill={colour} stroke={FOLD} strokeOpacity="0.35" strokeWidth="0.8" /></g>)}
		<path d="M4 4H40V24M4 4V24M48 4H74V24M4 40H46V86H4ZM54 40H70M104 66V86H132" stroke={CREAM} strokeOpacity="0.7" strokeWidth="1" strokeDasharray="3 2" />
		<path d={WATER} fill="#74bcd9" stroke={FOLD} strokeOpacity="0.4" strokeWidth="1" />
		<path d="M124 2C119 16 139 27 134 44S151 72 144 88" stroke="#d8f3fb" strokeWidth="1.1" strokeDasharray="3.2 2.2" />
		{([[10, 46, 14, 10, "#83a09a"], [28, 62, 12, 14, "#bb8472"], [10, 68, 11, 9, "#c4a263"], [80, 70, 13, 11, "#83a09a"], [104, 50, 12, 9, "#bb8472"], [16, 9, 14, 9, "#c4a263"]] as const).map(([x, y, wide, high, colour]) => <g key={`${x} ${y}`}>
			<rect x={x + 0.8} y={y + 1.4} width={wide} height={high} fill={FOLD} fillOpacity="0.4" />
			<rect x={x} y={y} width={wide} height={high} fill={colour} />
			<rect x={x + 1.4} y={y + 1.4} width={wide - 2.8} height={high - 2.8} stroke={CREAM} strokeOpacity="0.8" strokeWidth="0.7" strokeDasharray="2 1.4" />
		</g>)}
		{road(ACROSS, 11)}{road(UP, 14)}
		<g strokeLinecap="round" strokeWidth="4.6">
			<path d="M52 94C60 70 66 56 88 38" stroke={INK} strokeOpacity="0.35" strokeWidth="6" strokeDasharray="6 8" />
			<path d="M52 94C60 70 66 56 88 38" stroke={PINK} strokeDasharray="6 8" />
			<path d="M52 94C60 70 66 56 88 38" stroke="#ff8fc0" strokeWidth="1" strokeDasharray="6 8" transform="translate(-0.7 -0.8)" />
		</g>
		<g transform="translate(90 37) rotate(42)">
			<circle r="9.4" fill={INK} /><circle r="7.4" fill="#33388a" stroke="#ffbd29" strokeWidth="2.6" />
			<path d="M0 -25C2.6 -14 3 -4 2.4 6C6 10 4.6 19 0 19S-6 10 -2.4 6C-3 -4 -2.6 -14 0 -25Z" fill="#dfe6f2" stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
			<path d="M0.9 -18C1.9 -8 1.8 0 1.4 6" stroke="#8b95ab" strokeWidth="1.3" /><path d="M-0.9 -17C-1.5 -8 -1.5 0 -1.2 5" stroke="#fff" strokeWidth="1.1" />
			<ellipse cy="12" rx="2" ry="4" fill="#33388a" stroke={INK} strokeWidth="1" />
			<path d="M0.3 11C2.6 17 0.6 22 1.6 27" stroke={INK} strokeWidth="4.2" strokeLinecap="round" /><path d="M0.3 11C2.6 17 0.6 22 1.6 27" stroke={PINK} strokeWidth="2.6" strokeLinecap="round" />
		</g>
	</g>;
}
