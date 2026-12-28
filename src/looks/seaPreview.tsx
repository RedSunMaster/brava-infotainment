import React from "react";

/** One branching coral, as big as `size`, its arms tipped with light. */
const Coral = ({ x, y, size, body, tip }: { x: number; y: number; size: number; body: string; tip: string }) => (
	<g transform={`translate(${x} ${y}) scale(${size})`}>
		<circle r="1.25" fill={body} opacity="0.2" />
		{[0, 72, 144, 216, 288].map(turn => (
			<g key={turn} transform={`rotate(${turn})`} stroke={body} strokeWidth="0.17" strokeLinecap="round" fill="none">
				<path d="M0 0V-0.5L-0.32 -0.92M0 -0.5L0.32 -0.92" />
				<g fill={tip} stroke="none"><circle cx="-0.32" cy="-0.95" r="0.17" /><circle cx="0.32" cy="-0.95" r="0.17" /></g>
			</g>
		))}
	</g>
);
const VIOLET = { body: "#8a4be0", tip: "#e0b4ff" }, PINK = { body: "#d1408f", tip: "#ffaad6" }, ORANGE = { body: "#d65f33", tip: "#ffc08f" };
const MAIN = "M70 96C72 70 88 58 92 42C95 28 90 12 94 -6", CROSS = "M-6 30C24 34 58 48 90 48C118 48 140 40 168 42", SIDE = "M32 36C30 20 36 10 34 -6M128 43C130 60 126 76 130 96";

/** The picker's little map, 160 by 90. */
export default function SeaPreview() {
	return (
		<>
			<defs>
				<linearGradient id="sea-floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#052833" /><stop offset="1" stopColor="#083c48" /></linearGradient>
				<linearGradient id="sea-beam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ffe9a8" stopOpacity="0.95" /><stop offset="1" stopColor="#ffd36b" stopOpacity="0" /></linearGradient>
			</defs>
			<rect width="160" height="90" fill="url(#sea-floor)" />
			<g fill="none" stroke="#1a6573" strokeWidth="0.7" opacity="0.6">
				{[8, 19, 30, 41, 52, 63, 74, 85].map((y, i) => <path key={y} d={`M-4 ${y}q14 ${i % 2 ? -5 : 5} 28 0t28 0t28 0t28 0t28 0t28 0`} />)}
			</g>
			<path d="M-4 58C14 56 22 66 34 72C44 77 48 84 48 94H-4Z" fill="#00060c" stroke="#2f8fd6" strokeWidth="1.3" />
			<Coral x={14} y={14} size={9} {...VIOLET} /><Coral x={52} y={17} size={8} {...PINK} /><Coral x={70} y={30} size={4.5} {...ORANGE} />
			<Coral x={146} y={18} size={10} {...PINK} /><Coral x={119} y={21} size={7} {...VIOLET} /><Coral x={148} y={66} size={8.5} {...VIOLET} /><Coral x={108} y={74} size={7} {...ORANGE} /><Coral x={55} y={62} size={5} {...VIOLET} />
			<g fill="none" strokeLinecap="round">
				<g stroke="#02171d" opacity="0.85"><path d={SIDE} strokeWidth="6" /><path d={CROSS} strokeWidth="10" /><path d={MAIN} strokeWidth="12" /></g>
				<path d={SIDE} stroke="#1b8b95" strokeWidth="3" />
				<g stroke="#26aab0"><path d={CROSS} strokeWidth="6" /><path d={MAIN} strokeWidth="8" /></g>
				<path d={CROSS} stroke="#a9f3ec" strokeWidth="1.5" /><path d={MAIN} stroke="#d6fff8" strokeWidth="2.2" />
			</g>
			<g transform="translate(79 66) rotate(21)">
				<g fill="url(#sea-beam)"><path d="M-5 -9L-18 -42Q0 -50 18 -42L5 -9Z" opacity="0.45" /><path d="M-4 -9L-11 -44Q0 -50 11 -44L4 -9Z" opacity="0.75" /></g>
				<ellipse cy="1" rx="10" ry="13" fill="#00141b" opacity="0.45" />
				<path d="M-10 9L-5 2H5L10 9L5 8H-5Z" fill="#f09a0a" />
				<rect x="-9" y="-6" width="4" height="10" rx="2" fill="#f09a0a" /><rect x="5" y="-6" width="4" height="10" rx="2" fill="#f09a0a" />
				<path d="M-6.4 -6C-7 3 -4 10 0 12C4 10 7 3 6.4 -6Z" fill="#ffc61a" />
				<path d="M-6 3.4H6L4.6 7H-4.6Z" fill="#f3f7f2" />
				<path d="M-6.4 -5.6A6.4 7 0 0 1 6.4 -5.6Z" fill="#74e2ff" stroke="#f09a0a" strokeWidth="1.2" />
				<ellipse cx="-2.6" cy="-8.6" rx="1.8" ry="1.1" fill="#fff" />
				<circle cy="0" r="2.5" fill="#f09a0a" /><circle cy="0" r="1.5" fill="#24414d" />
				<rect x="-5" y="12" width="10" height="1.6" rx="0.8" fill="#24414d" />
				<g fill="#7de3f5" stroke="#063d50" strokeWidth="0.4"><circle cx="-1.6" cy="17" r="1.6" /><circle cx="1.9" cy="19.6" r="2.1" /><circle cx="-1.2" cy="23" r="1.3" /></g>
			</g>
		</>
	);
}
