/**
 * The short way round from one bearing to another, in degrees (-180 to 180). Either may be any number of whole turns out: the drawn
 * bearing is never wrapped, so after a lap of the block it is 360 past the GPS one, and taking off a single turn then spun the view
 * nearly all the way round at the next corner.
 */
export const turnBetween = (from: number, to: number): number => ((((to - from + 180) % 360) + 360) % 360) - 180;

/** Part of the way (`alpha`, 0 to 1) from one bearing to another, turning the short way. */
export const lerpBearing = (current: number, target: number, alpha: number): number => current + turnBetween(current, target) * alpha;
