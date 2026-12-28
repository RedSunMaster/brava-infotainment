import React from "react";

const TREES = [[139, 14, 6], [152, 24, 5], [129, 27, 4.5], [148, 40, 5.5]] as const;
const HOUSES = [[17, 9, "#db6a5e"], [40, 7, "#f1c766"], [104, 60, "#8187d2"], [127, 62, "#e99a5b"], [146, 71, "#62b19b"], [70, 5, "#f1e6cb"]] as const;
const ROADS = "M-6 37 C30 37 44 45 60 45 S104 38 166 47 M60 45 C58 62 66 76 62 96 M100 41 C96 26 100 12 98 -6";

/** The picker's little map, 160 by 90. */
export default function RugPreview() {
	return (
		<g strokeLinecap="round">
			<rect width="160" height="90" fill="#82b765" />
			<path d="M118 -4 h46 v50 q-24 2 -46 -8 z" fill="#66a552" />
			<path d="M-4 58 q18 -8 34 0 q14 8 12 20 q-2 12 -10 18 h-36 z" fill="#55a9dc" stroke="#d8eff7" strokeWidth="3" />
			<path d="M6 71 q3 -4 6 0 q3 -4 6 0 M20 82 q3 -4 6 0 q3 -4 6 0" fill="none" stroke="#a9daf3" strokeWidth="1.6" />
			{TREES.map(([x, y, r]) => <g key={x}><circle cx={x + 1} cy={y + 1.2} r={r} fill="#2f6f38" /><circle cx={x} cy={y} r={r} fill="#3f8742" /><circle cx={x - r * 0.3} cy={y - r * 0.3} r={r * 0.4} fill="#5fa755" /></g>)}
			{HOUSES.map(([x, y, colour]) => <g key={x}><rect x={x - 7} y={y} width="14" height="13" fill={colour} stroke="#fbf5e4" strokeWidth="1.1" /><path d={`M${x - 3.4} ${y + 6} h6.8 v5 h-6.8 z`} fill="#fbf5e4" /><path d={`M${x - 4.8} ${y + 6.4} l4.8 -4.4 l4.8 4.4 z M${x - 0.9} ${y + 8} h1.8 v3 h-1.8 z`} fill="#7c4a3d" /></g>)}
			<path d={ROADS} fill="none" stroke="#f6eed9" strokeWidth="18" />
			<path d={ROADS} fill="none" stroke="#747880" strokeWidth="14.5" />
			<path d={ROADS} fill="none" stroke="#fff" strokeWidth="1.3" strokeDasharray="5 5" strokeLinecap="butt" />
			{/* The pile, in both directions so it reads as woven. */}
			<path d={Array.from({ length: 34 }, (_, i) => `M${i * 5 - 2} -2 V92`).join("")} fill="none" stroke="#0c1c18" strokeWidth="1.4" strokeDasharray="2.2 2.8" opacity="0.1" />
			<path d={Array.from({ length: 34 }, (_, i) => `M${i * 5} 1 V92`).join("")} fill="none" stroke="#fff" strokeWidth="1.2" strokeDasharray="1.8 3.2" opacity="0.14" />
			{/* The toy car, from above. */}
			<g transform="translate(82 44) rotate(-3)">
				<rect x="-14" y="-6.6" width="29" height="15.6" rx="4" fill="#0c1c18" opacity="0.35" />
				{[-9.5, 4.5].map(x => [-8.6, 5.4].map(y => <rect key={`${x}${y}`} x={x} y={y} width="6.4" height="3.2" rx="1" fill="#24252b" />))}
				<rect x="-14" y="-7" width="28" height="14" rx="3.6" fill="#ffc414" />
				<rect x="-14" y="-2" width="28" height="4" fill="#fffaf0" />
				<rect x="-8.5" y="-5.4" width="15" height="10.8" rx="2" fill="#263a52" />
				<rect x="-5.2" y="-4.6" width="8" height="9.2" rx="1" fill="#ffc414" />
				<circle cx="-1.2" r="3" fill="#fffaf0" />
				<path d="M-1.9 -1.4 l1.6 0 M8.5 5.2 l2.6 .7 l-.6 -2 z M-13 -5 l2.4 -1 l.2 1.8 z M10 -6.4 l2 .6 l-1 1.2 z" fill="#b4bcc6" stroke="#a5681d" strokeWidth="0.4" />
				<path d="M13.4 -4.6 v2 M13.4 2.6 v2" stroke="#fff6d2" strokeWidth="1.6" />
			</g>
		</g>
	);
}
