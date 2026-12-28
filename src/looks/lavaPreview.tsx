import React from "react";

const ROADS = "M-5 62H165M52 -5V95M118 -5V95M52 24H118";
const RIVER = "M-5 8C30 6 34 34 78 40S140 84 165 78";
/** The cracks in the crust, block by block between the roads, and those across the slabs of the road. */
const CRACKS = "M-2 38L14 34L24 44L46 40M14 34L10 18M24 44L20 60M24 44L40 54M66 2L74 12L92 8L100 20M74 12L70 20M92 8L96 -2M66 50L80 54L94 48L110 56M80 54L78 60M126 8L138 20L156 14M138 20L134 38L150 48L162 42M134 38L124 46M-2 80L12 76L22 84L44 78M12 76L16 64M22 84L20 92M60 70L74 78L90 72L98 82L112 76M74 78L70 92M98 82L96 92M126 72L140 84L138 92";
const SLABS = "M10 58L12 66M24 58L22 66M37 58L39 66M66 58L64 66M80 58L82 66M94 58L92 66M107 58L108 66M131 58L133 66M146 58L144 66M48 8L56 6M48 20L56 22M48 34L56 33M48 47L56 49M48 76L56 77M114 9L122 10M114 34L122 33M114 47L122 49M114 77L122 76M68 20L67 28M83 20L85 28M100 20L98 28";
/** Columns of basalt: where each block's middle is. */
const BLOCKS = [[68, 11], [107, 33], [28, 26], [140, 28], [84, 81], [30, 73], [104, 10]] as const;
const hexagon = (x: number, y: number, r: number) => `M${[0, 1, 2, 3, 4, 5].map(i => `${(x + r * Math.cos((i * Math.PI) / 3)).toFixed(1)} ${(y + r * 0.9 * Math.sin((i * Math.PI) / 3)).toFixed(1)}`).join("L")}Z`;
const block = (x: number, y: number, r: number) => [[0, 0], [1.5, 0.78], [1.5, -0.78], [0, 1.56]].map(([dx, dy]) => hexagon(x + dx * r, y + dy * r, r)).join("");

/** The picker's little map, 160 by 90. */
export default function LavaPreview() {
	return (
		<>
			<rect width="160" height="90" fill="#231a18" />
			<path d="M58 66H112V95H58Z" fill="#0d0908" />
			<g fill="none" strokeLinecap="round" strokeLinejoin="round">
				<path d={CRACKS} stroke="#7a1f06" strokeWidth="3.4" opacity="0.6" />
				<path d={CRACKS} stroke="#e8650f" strokeWidth="1.1" />
				<path d={RIVER} stroke="#8a2405" strokeWidth="14" />
				<path d={RIVER} stroke="#f0680c" strokeWidth="11" />
				<path d={RIVER} stroke="#ffb02e" strokeWidth="4" strokeDasharray="22 9 8 12" />
				<path d={RIVER} stroke="#ffe08a" strokeWidth="1.4" strokeDasharray="12 26" />
			</g>
			{BLOCKS.map(([x, y]) => (
				<g key={`${x},${y}`} strokeLinejoin="round">
					<path d={block(x, y + 2.4, 3.6)} fill="#0b0808" />
					<path d={block(x, y, 3.6)} fill="#4a474c" stroke="#262326" strokeWidth="0.8" />
				</g>
			))}
			<g fill="none" strokeLinejoin="round">
				<path d={ROADS} stroke="#ff6510" strokeWidth="15" opacity="0.3" />
				<path d={ROADS} stroke="#ff9a2a" strokeWidth="11.4" />
				<path d={ROADS} stroke="#8a827b" strokeWidth="8.6" />
				<path d={SLABS} stroke="#4c4642" strokeWidth="1" />
			</g>
			{/* The buggy from above, driving right. */}
			<g transform="translate(88 62)">
				<ellipse rx="13" ry="9.5" fill="#ff7a1a" opacity="0.55" />
				<g fill="#1f1b1d"><rect x="-8.5" y="-7.4" width="6.4" height="3.8" rx="1" /><rect x="-8.5" y="3.6" width="6.4" height="3.8" rx="1" /><rect x="2.6" y="-6.9" width="5.4" height="3.2" rx="1" /><rect x="2.6" y="3.7" width="5.4" height="3.2" rx="1" /></g>
				<path d="M-8 -3.2L-2 -4L3 -3.8L9.6 -1.8V1.8L3 3.8L-2 4L-8 3.2Z" fill="#dcc8a8" />
				<path d="M-8 -3.2L-3 -3.8V3.8L-8 3.2Z" fill="#6f6a70" />
				<rect x="-3" y="-2.8" width="5" height="5.6" fill="#2a282e" stroke="#c4ccd6" strokeWidth="0.9" />
				<circle cx="-0.6" r="1.6" fill="#eadcc4" />
				<path d="M4 -1.6L6 0L8.6 -0.6M-7 -1.8V1.8M-5.2 -1.8V1.8" fill="none" stroke="#ff8a1e" strokeWidth="0.8" />
				<path d="M-8.4 -2.4L-13.5 -1.4L-8.4 -0.4ZM-8.4 0.4L-13.5 1.4L-8.4 2.4Z" fill="#ffc53d" />
			</g>
			<g fill="#ffc861"><circle cx="70" cy="54" r="0.9" /><circle cx="66" cy="69" r="0.7" /><circle cx="76" cy="50" r="0.6" /><circle cx="61" cy="57" r="0.6" /></g>
		</>
	);
}
