/** The boot splash's amber dot matrix, for the wordmark, page titles and headline numbers. */
const GLYPHS: Record<string, string> = {
	"A": ".XXX. X...X X...X XXXXX X...X X...X X...X",
	"B": "XXXX. X...X X...X XXXX. X...X X...X XXXX.",
	"C": ".XXX. X...X X.... X.... X.... X...X .XXX.",
	"D": "XXXX. X...X X...X X...X X...X X...X XXXX.",
	"E": "XXXXX X.... X.... XXXX. X.... X.... XXXXX",
	"G": ".XXX. X...X X.... X.XXX X...X X...X .XXX.",
	"I": "XXX .X. .X. .X. .X. .X. XXX",
	"L": "X.... X.... X.... X.... X.... X.... XXXXX",
	"N": "X...X XX..X X.X.X X..XX X...X X...X X...X",
	"O": ".XXX. X...X X...X X...X X...X X...X .XXX.",
	"P": "XXXX. X...X X...X XXXX. X.... X.... X....",
	"R": "XXXX. X...X X...X XXXX. X.X.. X..X. X...X",
	"S": ".XXXX X.... X.... .XXX. ....X ....X XXXX.",
	"T": "XXXXX ..X.. ..X.. ..X.. ..X.. ..X.. ..X..",
	"V": "X...X X...X X...X X...X X...X .X.X. ..X..",
	"X": "X...X X...X .X.X. ..X.. .X.X. X...X X...X",
	"0": ".XXX. X...X X..XX X.X.X XX..X X...X .XXX.",
	"1": "..X.. .XX.. ..X.. ..X.. ..X.. ..X.. .XXX.",
	"2": ".XXX. X...X ....X ...X. ..X.. .X... XXXXX",
	"3": "XXXX. ....X ....X .XXX. ....X ....X XXXX.",
	"4": "...X. ..XX. .X.X. X..X. XXXXX ...X. ...X.",
	"5": "XXXXX X.... XXXX. ....X ....X X...X .XXX.",
	"6": ".XXX. X.... X.... XXXX. X...X X...X .XXX.",
	"7": "XXXXX ....X ...X. ..X.. .X... .X... .X...",
	"8": ".XXX. X...X X...X .XXX. X...X X...X .XXX.",
	"9": ".XXX. X...X X...X .XXXX ....X ....X .XXX.",
	".": ". . . . . . X",
};

/** `text` drawn as dots, seven high. Characters without a glyph are left out; the whole text is still read out. */
export function dots(text: string, svg: SVGSVGElement = document.createElementNS("http://www.w3.org/2000/svg", "svg")): SVGSVGElement {
	let left = 0;
	svg.replaceChildren();
	for (const character of text.toUpperCase()) {
		const rows = GLYPHS[character]?.split(" ");
		if (!rows) continue;
		rows.forEach((row, y) => [...row].forEach((value, x) => {
			const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
			dot.setAttribute("cx", String(left + x + 0.5));
			dot.setAttribute("cy", String(y + 0.5));
			dot.setAttribute("r", "0.4");
			dot.setAttribute("class", value === "X" ? "lit" : "off");
			svg.append(dot);
		}));
		left += rows[0].length + 1;
	}
	svg.setAttribute("viewBox", `0 0 ${Math.max(left - 1, 1)} 7`);
	svg.setAttribute("class", "dots");
	svg.setAttribute("role", "img");
	svg.setAttribute("aria-label", text);
	return svg;
}
