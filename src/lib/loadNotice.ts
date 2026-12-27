/** One line for the driver when a save was damaged (usually by the power going while it was written), or null when it was fine. `what` is what it holds, such as "trip history". */
export function loadNotice(what: string, load: { status: string; recovered?: true; damaged?: true }): string | null {
	if (load.recovered) return `Your ${what} was damaged, so the copy before it was brought back.`;
	if (load.damaged) return `Your ${what} was damaged and could not be read, so it has started again. The damaged file is kept.`;
	return null;
}
