import { useEffect, useRef, useState } from "react";
import { ipcRenderer, type IpcRendererEvent } from "electron";
import { MAX_FIX_ERROR_M } from "../lib/gpsDebug";
export type GpsStatus = "fix" | "no-fix" | "disconnected";
interface GpsUpdate { error?: boolean; mode?: number; lat?: number | null; lon?: number | null; speed?: number; track?: number; err?: number | null; time?: number | null }
const MAX_SPEED_MS = 70;
export function useGps(onUpdate: (pos: [number, number], bearing: number, speed: number, time: number | null) => void) {
 const [status, setStatus] = useState<GpsStatus>("disconnected");
 const onUpdateRef = useRef(onUpdate);
 onUpdateRef.current = onUpdate;
 useEffect(() => {
  let lastFix = 0;
  // A receiver gives no heading while standing still; keep the last one rather than swinging round to north.
  let lastTrack = 0;
  const handler = (_event: IpcRendererEvent, data: GpsUpdate) => {
   if (data.error || data.mode === undefined) { setStatus("disconnected"); return; }
   if (data.mode < 2 || data.lat == null || data.lon == null || !Number.isFinite(data.lat) || !Number.isFinite(data.lon)) { setStatus("no-fix"); return; }
   if ((typeof data.err === "number" && data.err > MAX_FIX_ERROR_M) || (data.speed ?? 0) > MAX_SPEED_MS) { setStatus("no-fix"); return; }
   lastFix = Date.now();
   setStatus("fix");
   if (typeof data.track === "number" && Number.isFinite(data.track)) lastTrack = data.track;
   onUpdateRef.current([data.lon, data.lat], lastTrack, data.speed ?? 0, typeof data.time === "number" ? data.time : null);
  };
  const interval = window.setInterval(() => { if (lastFix && Date.now() - lastFix > 5000) setStatus("disconnected"); }, 1000);
  ipcRenderer.on("gps-update", handler);
  return () => { window.clearInterval(interval); ipcRenderer.removeListener("gps-update", handler); };
 }, []);
 return { status };
}

