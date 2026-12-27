/** The longest stretch made in one go. A message with no full stops would otherwise be silent until all of it was made. */
const MAX_CHARS = 110;
const speakable = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** Splits text into sentences, so the first can be spoken while the rest are still being made. */
export function sentences(text: string): string[] {
	const out: string[] = [];
	for (const sentence of text.split(/(?<=[.!?…])\s+|\s*\n+\s*/)) {
		let rest = sentence.replace(/\s+/g, " ").trim();
		while (rest.length > MAX_CHARS) {
			// Break at the last comma that fits, or failing that at the last space.
			const part = rest.slice(0, MAX_CHARS + 1);
			const comma = Math.max(...[", ", "; ", ": "].map((mark) => part.lastIndexOf(mark)));
			const at = comma > MAX_CHARS / 3 ? comma + 1 : part.lastIndexOf(" ");
			if (at <= 0) { out.push(rest.slice(0, MAX_CHARS)); rest = rest.slice(MAX_CHARS); continue; }
			out.push(rest.slice(0, at).trim());
			rest = rest.slice(at).trim();
		}
		if (rest) out.push(rest);
	}
	return out.filter(speakable);
}
