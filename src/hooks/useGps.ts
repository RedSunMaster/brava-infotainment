import { useEffect, useRef, useState } from "react";
import { ipcRenderer, type IpcRendererEvent } from "electron";
import { usableFix } from "../lib/lastPosition";
export type GpsStatus = "fix" | "no-fix" | "disconnected";
interface GpsUpdate { error?: boolean; mode?: number; lat?: number | null; lon?: number | null; speed?: number; track?: number; err?: number | null; time?: number | null }
export function useGps(
 onUpdate: (pos: [number, number], bearing: number, speed: number, time: number | null) => void,
 /** The way the car was facing when it was last switched off, until it has driven. */
 startHeading = 0,
) {
 const [status, setStatus] = useState<GpsStatus>("disconnected");
 const onUpdateRef = useRef(onUpdate);
 onUpdateRef.current = onUpdate;
 useEffect(() => {
  let lastFix = 0;
  // A receiver gives no heading while standing still, or a random one; keep the last one it drove at rather than swinging round.
  let lastTrack = startHeading;
  const handler = (_event: IpcRendererEvent, data: GpsUpdate) => {
   if (data.error || data.mode === undefined) { setStatus("disconnected"); return; }
   if (!usableFix(data)) { setStatus("no-fix"); return; }
   lastFix = Date.now();
   setStatus("fix");
   if ((data.speed ?? 0) > 0.5 && typeof data.track === "number" && Number.isFinite(data.track)) lastTrack = data.track;
   onUpdateRef.current([data.lon, data.lat], lastTrack, data.speed ?? 0, typeof data.time === "number" ? data.time : null);
  };
  const interval = window.setInterval(() => { if (lastFix && Date.now() - lastFix > 5000) setStatus("disconnected"); }, 1000);
  ipcRenderer.on("gps-update", handler);
  return () => { window.clearInterval(interval); ipcRenderer.removeListener("gps-update", handler); };
 }, []);
 return { status };
}

