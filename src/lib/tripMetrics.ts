import type { NormalizedManeuver } from "./routing";
export function remainingTrip(maneuvers: NormalizedManeuver[], currentStep: number, remainingMeters?: number | null, remainingSeconds?: number | null) {
 const current = maneuvers[currentStep];
 const future = maneuvers.slice(currentStep + 1);
 const km = future.reduce((sum, item) => sum + item.length, 0) + (remainingMeters != null ? remainingMeters / 1000 : current?.length ?? 0);
 const seconds = future.reduce((sum, item) => sum + item.time, 0) + (remainingSeconds ?? current?.time ?? 0);
 return { km: Math.max(0, km), seconds: Math.max(0, seconds) };
}

/** How much longer the trip gets when a stop is added, against what was left of it (see remainingTrip) where the new route starts. */
export function detourLabel(next: NormalizedManeuver[], left: { km: number; seconds: number }): string {
 const minutes = Math.round((next.reduce((sum, step) => sum + (step.time ?? 0), 0) - left.seconds) / 60);
 const km = next.reduce((sum, step) => sum + (step.length ?? 0), 0) - left.km;
 if (minutes <= 0) return km < 0.3 ? "No detour" : `+${km.toFixed(1)} km`;
 return `+${minutes} min detour`;
}

