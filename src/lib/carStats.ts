import { driveStats, type Trip } from "./drives";
import { computeStreaks, currentChallenges, type ChallengeProgress } from "./driveChallenges";
import type { PacmanSummary } from "./pacman";
import type { ExploreStats } from "../hooks/useExploration";
import type { Family } from "./phoneSync";

/** How many of each list are sent to the phone. */
const LIST = 20;

/**
 * What the phone shows about the car, for the current driver. Totals and names only: no trip tracks, start or end points,
 * or explored cells leave the car.
 */
export function carStats(profile: string, trips: readonly Trip[], explore: ExploreStats, pacman: PacmanSummary, now: number, family: Family | null = null) {
	const challenge = ({ title, display, done, fraction }: ChallengeProgress) => ({ title, display, done, fraction });
	const challenges = currentChallenges(now, trips);
	const { score, dots, pellets, bestStreak, caught, ghostsEaten, fruit, today, bestDay } = pacman;
	return {
		version: 1,
		profile,
		drivers: family?.drivers ?? [],
		carDistanceM: family?.carDistanceM ?? null,
		driving: driveStats(trips, now),
		streaks: computeStreaks(trips, now),
		challenges: { daily: challenges.daily.map(challenge), weekly: challenges.weekly.map(challenge) },
		recentTrips: trips.slice(-LIST).reverse().map(({ start, end, distanceM, movingS, score }) => ({ start, end, distanceM, movingS, score })),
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
