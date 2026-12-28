import React from "react";

const ROADS = "M-5 62H165M52 -5V95M118 -5V95M52 24H118";
const RIVER = "M-5 8C30 6 34 34 78 40S140 84 165 78";

/** The picker's little map, 160 by 90. */
export default function InkPreview() {
	return (
		<>
			<rect width="160" height="90" fill="#f3ecdc" />
			<g fill="none" stroke="#fffaf0" strokeWidth="0.5" opacity="0.9"><path d="M12 70q9 6 19 3M84 10q6-5 14-3M134 34q8 2 11 9M66 84q10-5 17-1" /></g>
			<g fill="none" stroke="#d9cfba" strokeWidth="0.4"><path d="M8 34q8-5 15-2M96 52q8 4 12-2M136 12q9 0 12-7M24 86q6-6 13-5" /></g>
			<path d="M62 70q24-7 48 0v20H60Z" fill="#e2e3cf" />
			<g fill="#a9b09a" opacity="0.6"><circle cx="78" cy="80" r="2.2" /><circle cx="80.5" cy="78" r="1.8" /><circle cx="97" cy="77" r="2" /><circle cx="95" cy="79.5" r="1.6" /></g>
			<g fill="none"><path d={RIVER} stroke="#7f959d" strokeWidth="13" /><path d={RIVER} stroke="#c3d0d3" strokeWidth="11.4" /></g>
			<g fill="none"><path d={ROADS} stroke="#9a9285" strokeWidth="9" /><path d={ROADS} stroke="#fdfaf2" strokeWidth="7.6" /></g>
			<path d="M52 24H118V62" fill="none" stroke="#8f8a81" strokeWidth="4.4" strokeLinejoin="round" />
			<g fill="none" stroke="#131217" strokeLinejoin="round">
				<path d="M52 92V62H64" strokeWidth="7" />
				<path d="M62 60.2H78M62 63.4H86M62 65.2H74M62 58.7H72" strokeWidth="1.5" />
			</g>
			<path d="M106 53A14.5 14.5 0 1 1 86 53" transform="rotate(90 96 63)" fill="none" stroke="#cf2f1d" strokeWidth="3" strokeLinecap="round" />
			<g transform="translate(96 62)">
				<path d="M-9-2L-31-13" stroke="#2a1512" strokeWidth="6.4" /><path d="M-11-3L-31-13" stroke="#d2a55c" strokeWidth="5" />
				<path d="M-17.6-8.6l2-4.2M-24.4-12l2-4.2" transform="translate(-.6 4)" stroke="#8a5f2b" strokeWidth="1.2" /><path d="M-28.6-11.8L-32.6-13.8" stroke="#b8281a" strokeWidth="5.6" />
				<path d="M-10-5C-5-9 4-8 17 0C4 8-5 7-10 1Z" fill="#1d1c22" stroke="#faf5e8" strokeWidth="1.3" strokeLinejoin="round" />
				<path d="M-6-3Q2-5 10-1" fill="none" stroke="#7b7f90" strokeWidth="1" strokeLinecap="round" />
			</g>
		</>
	);
}
