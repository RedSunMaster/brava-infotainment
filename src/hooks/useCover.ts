/** Covers for lists: read from the file only once it is on screen, shrunk to a thumbnail and kept for the session. */
import { useEffect, useState, type RefObject } from "react";
import { COVER_PREFIX as PREFIX } from "../lib/localLibrary";

const SIZE = 240;
const cache = new Map<string, Promise<string>>();

interface Bridge { art(path: string): Promise<{ mime: string; data: Uint8Array } | null> }

async function thumbnail(path: string): Promise<string> {
	const picture = await (window as unknown as { electronLocalMusic?: Bridge }).electronLocalMusic?.art(path);
	if (!picture) return "";
	const image = await createImageBitmap(new Blob([new Uint8Array(picture.data)], { type: picture.mime }), { resizeWidth: SIZE, resizeHeight: SIZE, resizeQuality: "medium" });
	const canvas = new OffscreenCanvas(SIZE, SIZE);
	canvas.getContext("2d")!.drawImage(image, 0, 0);
	image.close();
	return URL.createObjectURL(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 }));
}

/** The address to show for `src`: ordinary addresses as they are, a file's cover once loaded, "" when there is none. */
export function useCover(src: string, element: RefObject<Element | null>): string {
	const path = src.startsWith(PREFIX) ? src.slice(PREFIX.length) : null;
	const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);
	useEffect(() => {
		const node = element.current;
		if (path === null || !node) return;
		let live = true;
		const load = () => {
			let cover = cache.get(path);
			if (!cover) cache.set(path, cover = thumbnail(path).catch(() => ""));
			void cover.then(url => { if (live) setLoaded({ path, url }); });
		};
		const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); } }, { rootMargin: "300px" });
		observer.observe(node);
		return () => { live = false; observer.disconnect(); };
	}, [path, element]);
	if (path === null) return src;
	return loaded?.path === path ? loaded.url : "";
}
