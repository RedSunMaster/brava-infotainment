import { driveStats, NO_TRIPS, type Trip, type TripTotals } from "./drives";
import { computeStreaks, currentChallenges, type ChallengeProgress } from "./driveChallenges";
import type { PacmanSummary } from "./pacman";
import type { ExploreStats } from "../hooks/useExploration";
import type { Family } from "./phoneSync";
import { topPlaces } from "./tripNames";

type LngLat = [number, number];
/** About a metre: plenty for a trip's ends, and it keeps the stats small. */
const round = ([lng, lat]: LngLat): LngLat => [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
const short = (text: string | null) => text && text.slice(0, 80);

/** How many of each list are sent to the phone. */
const LIST = 20;

/**
 * What the phone shows about the car, for the current driver. Each recent trip goes with where it started and ended, named
 * (`name`), so the phone can say "Home → Countdown Hornby" and send the car there again. Trip tracks are shared only when
 * the driver turns that on (`sharedTracks`), and explored cells never leave the car.
 */
export function carStats(profile: string, trips: readonly Trip[], explore: ExploreStats, pacman: PacmanSummary, now: number, family: Family | null = null, name: (point: LngLat) => string | null = () => null, openId: string | null = null, earlier: TripTotals = NO_TRIPS) {
	const challenge = ({ title, display, done, fraction }: ChallengeProgress) => ({ title, display, done, fraction });
	const challenges = currentChallenges(now, trips);
	const { score, dots, pellets, bestStreak, caught, ghostsEaten, fruit, today, bestDay } = pacman;
	return {
		version: 1,
		/** Trips still under way are marked `open`, so the phone is not told about them as finished. */
		tripStates: true,
		profile,
		drivers: family?.drivers ?? [],
		carDistanceM: family?.carDistanceM ?? null,
		driving: driveStats(trips, now, earlier),
		streaks: computeStreaks(trips, now),
		challenges: { daily: challenges.daily.map(challenge), weekly: challenges.weekly.map(challenge) },
		recentTrips: trips.slice(-LIST).reverse().map((trip) => ({
			id: trip.id, start: trip.start, end: trip.end, distanceM: trip.distanceM, movingS: trip.movingS, score: trip.score,
			fromName: short(name(trip.from)), toName: short(name(trip.to)), from: round(trip.from), to: round(trip.to),
			maxSpeed: trip.maxSpeed, hardBrakes: trip.hardBrakes, hardAccels: trip.hardAccels, hardCorners: trip.hardCorners,
			raceDeltaS: trip.race?.deltaS ?? null,
			...(trip.id === openId ? { open: true } : {}),
		})),
		places: topPlaces(trips, name),
		exploration: {
			areaKm2: explore.areaKm2,
			distanceKm: explore.distanceKm,
			suburbs: explore.suburbs.slice(0, LIST),
			milestones: explore.milestones.slice(0, LIST),
		},
		pacman: { score, dots, pellets, bestStreak, caught, ghostsEaten, fruit, today, bestDay },
	};
}
export type CarStats = ReturnType<typeof carStats>;
