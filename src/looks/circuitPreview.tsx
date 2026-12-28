import React from "react";

const BIG = "M-5 62H165M118 -5V95", SMALL = "M52 -5V62M52 24H118M86 62V95M118 36H142";
const LEGS = [0, 1, 2, 3, 4];
/** A chip with its legs, the dot by pin one, and the outline printed round it. */
const chip = (x: number, y: number, wide: number, high: number) => (
	<g key={`${x},${y}`} transform={`translate(${x} ${y})`}>
		<rect x="-4" y="-4" width={wide + 8} height={high + 8} fill="none" stroke="#d8e6dc" strokeOpacity="0.45" strokeWidth="0.6" />
		{LEGS.map(i => <rect key={i} x={1.6 + (i * (wide - 5.4)) / 4} y="-2.4" width="2.2" height={high + 4.8} fill="#b6c1c4" />)}
		<rect width={wide} height={high} rx="0.8" fill="#0b0e11" /><circle cx="3" cy={high - 3} r="1.1" fill="#70808a" />
	</g>
);

/** A house: a resistor or a capacitor with its silver ends. */
const small = (x: number, y: number, wide: number, high: number, body: string) => {
	const end = Math.min(wide, high) * 0.4;
	return <g key={`${x},${y}`} transform={`translate(${x} ${y})`}><rect width={wide} height={high} fill="#b6c1c4" />{wide > high ? <rect x={end} width={wide - 2 * end} height={high} fill={body} /> : <rect y={end} width={wide} height={high - 2 * end} fill={body} />}</g>;
};

/** The picker's little map, 160 by 90. */
export default function CircuitPreview() {
	return (
		<>
			<rect width="160" height="90" fill="#092d24" />
			<g fill="none" stroke="#164a3b" strokeWidth="1"><path d="M2 32H18L30 44M2 36H16L28 48M2 40H14L26 52M126 70H138L150 82M126 74H136L148 86M62 74V82L70 90M66 74V80L74 88" /></g>
			{[[31, 45], [29, 49], [27, 53], [126, 70], [126, 74], [62, 73], [66, 73], [76, 34], [80, 34]].map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="1.3" fill="#04160f" stroke="#2f6e58" strokeWidth="0.8" />)}
			<path d="M-5 8C30 4 34 26 62 10S100 -2 104 -5H-5Z" fill="#061d2e" stroke="#3aa79a" strokeWidth="1" />
			<g fill="none" strokeLinecap="round"><path d={SMALL} stroke="#041a15" strokeWidth="10" /><path d={BIG} stroke="#041a15" strokeWidth="14" /><path d={SMALL} stroke="#ab6a38" strokeWidth="6" /><path d={SMALL} stroke="#cd8a50" strokeWidth="2.4" /><path d={BIG} stroke="#f7c04c" strokeWidth="10" /><path d={BIG} stroke="#4a2f0c" strokeWidth="1.8" /></g>
			{chip(66, 33, 38, 15)}{chip(10, 71, 28, 12)}{chip(131, 9, 20, 13)}
			{small(127, 45, 11, 7, "#0e1114")}{small(143, 45, 11, 7, "#8a7058")}{small(93, 74, 8, 11, "#8a7058")}{small(104, 74, 8, 11, "#0e1114")}{small(5, 45, 14, 8, "#0e1114")}
			<circle cx="142" cy="36" r="4.6" fill="#f3ca78" stroke="#041a15" strokeWidth="1.2" /><circle cx="142" cy="36" r="1.9" fill="#04160f" />
			{[[52, 62], [118, 24]].map(([x, y]) => <g key={x}><rect x={x - 3} y={y - 3} width="6" height="6" rx="1" fill="#e2e8f4" stroke="#080c18" strokeWidth="1" /><circle cx={x} cy={y} r="1.8" fill="#6d86ff" /></g>)}
			<g fill="none" strokeLinecap="butt"><path d="M-5 62H84" stroke="#00a2ff" strokeOpacity="0.4" strokeWidth="13" /><path d="M-5 62H84" stroke="#00a2ff" strokeWidth="8" /><path d="M-5 62H84" stroke="#f2ffff" strokeWidth="3" /></g>
			<g fill="none" strokeLinejoin="bevel"><path d="M85 62L77 58L79 65L70 60L68 64" stroke="#7f6bff" strokeWidth="3.4" /><path d="M85 62L77 58L79 65L70 60L68 64M88 54L84 50L85 47L80 44M88 70L83 73L84 77L79 79" stroke="#fff" strokeWidth="1.5" /></g>
			<path d="M107 62L80 50.5L86 62L80 73.500Z" fill="#fff" stroke="#03141f" strokeWidth="2" strokeLinejoin="round" /><path d="M105 62L82 72L87.500 62Z" fill="#7fe2ff" />
		</>
	);
}
