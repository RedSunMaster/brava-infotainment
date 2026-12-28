import React from "react";
import { burst, layWord, PEN, svgPath } from "./comicWords";

const INK = "#16121c";
const MAIN = "M-5 62H165M52 -5V95", SIDE = "M118 -5V95M52 24H118";
const RIVER = "M-5 8C30 6 34 34 78 40S140 84 165 78";
const ROOFS: readonly (readonly [x: number, y: number, wide: number, high: number, colour: string])[] = [[64, 5, 17, 11, "#ffb9a0"], [88, 4, 20, 13, "#b5e3ff"], [128, 8, 24, 18, "#ffe283"], [128, 34, 13, 12, "#ffb9a0"], [16, 38, 22, 13, "#b5e3ff"], [62, 73, 18, 13, "#ffe283"], [14, 74, 16, 12, "#ffb9a0"]];
const star = svgPath(burst(13, 40, 17), true), word = layWord("WHOOSH!"), letters = word.strokes.map(line => svgPath(line)).join("");

/** The picker's little map, 160 by 90: the same few streets by a river, inked and dotted, and the car in a hurry. */
export default function ComicPreview() {
	const size = 53 / word.wide;
	return (
		<g strokeLinejoin="round">
			<defs>
				{([["land", "#fff3cf", "#ffd985", 0.75], ["park", "#93dd62", "#4fb43b", 1.15], ["water", "#35b3f5", "#1086da", 1.1]] as const).map(([id, paper, dot, r]) => (
					<pattern key={id} id={`comic-${id}`} width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill={paper} />{[[0, 0], [5, 0], [0, 5], [5, 5], [2.5, 2.5]].map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={dot} />)}</pattern>
				))}
			</defs>
			<rect width="160" height="90" fill="url(#comic-land)" /><rect x="52" y="62" width="66" height="34" fill="url(#comic-park)" />
			<g fill="none"><path d={RIVER} stroke={INK} strokeWidth="16" /><path d={RIVER} stroke="url(#comic-water)" strokeWidth="13" /></g>
			{ROOFS.map(([x, y, wide, high, colour]) => <g key={`${x},${y}`}><rect x={x + 2} y={y + 2.4} width={wide} height={high} fill={INK} /><rect x={x} y={y} width={wide} height={high} fill={colour} stroke={INK} strokeWidth="1" /></g>)}
			<g fill="none">
				<path d={SIDE} stroke={INK} strokeWidth="9" /><path d={MAIN} stroke={INK} strokeWidth="13" />
				<path d={SIDE} stroke="#fff" strokeWidth="6" /><path d={MAIN} stroke="#fff" strokeWidth="9" />
				<path d="M96 62H165" stroke="#e6007e" strokeWidth="5" />
			</g>
			<path d="M76 57.5l-20 1 20 1ZM75 61l-32 1 32 1ZM76 64.5l-17 1 17 1Z" fill={INK} />
			<g stroke={INK} strokeWidth="1.5">
				<path d="M79 54.5h5M92 54.5h5M79 69.5h5M92 69.5h5" strokeWidth="4" />
				<rect x="76" y="55" width="25" height="14" rx="4.5" fill="#ffd21a" /><path d="M77 60.4H100.5M77 63.6H100.5" stroke="#fff" />
				<rect x="80.5" y="56.5" width="13" height="11" rx="3" fill="#59bff2" /><rect x="82.5" y="57.5" width="7.5" height="9" rx="2" fill="#ffd21a" strokeWidth="1" />
			</g>
			<g transform="translate(101 31)">
				<path d={star} fill={INK} stroke={INK} strokeWidth="2" transform="translate(1.5 1.7)" /><path d={star} fill="#fff" stroke={INK} strokeWidth="1.8" />
				<g transform={`scale(${size})`} fill="none" strokeLinejoin="miter" strokeLinecap="square"><path d={letters} stroke={INK} strokeWidth={PEN + 0.22} /><path d={letters} stroke="#1273de" strokeWidth={PEN} /></g>
			</g>
		</g>
	);
}
