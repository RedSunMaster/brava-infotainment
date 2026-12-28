import React from "react";

const STARS = [[8, 12, 0.6], [22, 34, 0.4], [30, 80, 0.7], [41, 9, 0.4], [70, 14, 0.6], [84, 74, 0.5], [98, 40, 0.4], [104, 84, 0.6], [138, 52, 0.7], [150, 12, 0.5], [146, 82, 0.4], [16, 58, 0.5], [76, 50, 0.4], [92, 8, 0.4], [132, 36, 0.4], [36, 48, 0.4], [64, 82, 0.4], [156, 40, 0.5]];
/** Where roads meet: the bright stars. */
const JOINTS = [[52, 24, 5], [118, 24, 6], [118, 62, 5], [22, 66, 3.5], [140, 58, 3.5], [52, 4, 3]];
const ROADS = "M-5 70L22 66L52 62H118L140 58L165 48M52 -5V95M118 -5V95M52 24H118L165 10", OFTEN = "M52 62V95M52 62L22 66L-5 70";
const cross = (x: number, y: number, r: number) => `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`;

/** The picker's little map, 160 by 90. */
export default function StarsPreview() {
	return (
		<>
			<defs>
				<radialGradient id="stars-mist"><stop offset="0" stopColor="#3a2470" stopOpacity="0.75" /><stop offset="1" stopColor="#141a4a" stopOpacity="0" /></radialGradient>
				<linearGradient id="stars-tail" x1="1" x2="0"><stop offset="0" stopColor="#f2fcff" /><stop offset="0.35" stopColor="#7fd6ff" stopOpacity="0.8" /><stop offset="1" stopColor="#6a66ff" stopOpacity="0" /></linearGradient>
				<radialGradient id="stars-head"><stop offset="0" stopColor="#eaf9ff" /><stop offset="0.4" stopColor="#6cc4ff" stopOpacity="0.75" /><stop offset="1" stopColor="#3f7fe0" stopOpacity="0" /></radialGradient>
			</defs>
			<rect width="160" height="90" fill="#050714" />
			<ellipse cx="86" cy="46" rx="95" ry="32" fill="url(#stars-mist)" transform="rotate(-24 86 46)" />
			{STARS.map(([x, y, r]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill="#dfe8ff" />)}
			<g fill="none" strokeLinejoin="round">
				<path d="M-5 8C30 6 34 34 78 40S140 84 165 78" stroke="#4f94ff" strokeOpacity="0.55" strokeWidth="9" /><path d="M-5 8C30 6 34 34 78 40S140 84 165 78" stroke="#071a3d" strokeWidth="7.6" />
				<path d={ROADS} stroke="#4a69d8" strokeOpacity="0.35" strokeWidth="6" /><path d={ROADS} stroke="#4a69d8" strokeOpacity="0.45" strokeWidth="3.4" /><path d={ROADS} stroke="#dbe5ff" strokeWidth="0.9" />
				<path d={OFTEN} stroke="#ffc247" strokeOpacity="0.45" strokeWidth="4" /><path d={OFTEN} stroke="#ffe9b0" strokeWidth="1.2" />
			</g>
			{JOINTS.map(([x, y, r]) => <path key={`${x},${y}`} d={cross(x, y, r)} fill="#fff" />)}
			<path d={cross(52, 62, 5)} fill="#ffe9b0" /><path d={cross(52, 82, 3)} fill="#ffe9b0" />
			<path d="M92 59.8Q70 57.5 56 57.5Q64 62 56 66.5Q70 66.5 92 64.2Z" fill="url(#stars-tail)" />
			<circle cx="91" cy="62" r="9.5" fill="url(#stars-head)" />
			<path d="M98 62L90 58.6L86.8 62L90 65.4Z" fill="#fff" /><path d="M98 62L86.8 62L90 65.4Z" fill="#bfe6ff" />
		</>
	);
}
