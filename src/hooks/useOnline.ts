import { useEffect, useState } from "react";

/** Whether the computer has a network connection. A network with no internet behind it still counts as online. */
export function useOnline(): boolean {
	const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
	useEffect(() => {
		const update = () => setOnline(navigator.onLine);
		window.addEventListener("online", update);
		window.addEventListener("offline", update);
		update();
		return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
	}, []);
	return online;
}
