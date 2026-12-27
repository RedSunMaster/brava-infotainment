import React from "react";
import { SvgIcon, type SvgIconProps } from "@mui/material";
import type { ComponentType } from "react";

const RING = 5;
const CENTRE = 11.5;
/** How far from the centre the arrow's head starts, and its point. */
const HEAD = 7.6;
const TIP = 11.4;
/** Closer to the way in than this, the arrow would lie on top of it. */
const CLEAR_DEG = 45;

/** A point `out` from the centre, `degrees` round clockwise from the way in at the bottom, `side` to the right of the line outwards. */
function at(degrees: number, out: number, side = 0): string {
	const angle = (degrees * Math.PI) / 180;
	const x = 12 - out * Math.sin(angle) - side * Math.cos(angle);
	const y = CENTRE + out * Math.cos(angle) - side * Math.sin(angle);
	return `${x.toFixed(2)} ${y.toFixed(2)}`;
}

const drawn = new Map<number, ComponentType<SvgIconProps>>();

/**
 * A roundabout as it is driven in New Zealand: in at the bottom, clockwise round the ring, out at `exitDegrees` (180 is straight on).
 * The part driven is solid and the rest of the ring faint. With no angle the ring has no way out: better than pointing the wrong way.
 */
export function roundaboutIcon(exitDegrees?: number): ComponentType<SvgIconProps> {
	const exit = Number.isFinite(exitDegrees) ? Math.round(Math.min(360 - CLEAR_DEG, Math.max(CLEAR_DEG, exitDegrees))) : -1;
	let Icon = drawn.get(exit);
	if (!Icon) {
		const line = { fill: "none", stroke: "currentColor", strokeWidth: 2.4 } as const;
		Icon = (props: SvgIconProps) => (
			<SvgIcon {...props}>
				<circle cx={12} cy={CENTRE} r={RING} {...line} opacity={exit < 0 ? 1 : 0.4} />
				<path d={`M${at(0, 12)}L${at(0, RING)}`} {...line} strokeLinecap="round" />
				{exit >= 0 && <>
					<path d={`M${at(0, RING)}A${RING} ${RING} 0 ${exit > 180 ? 1 : 0} 1 ${at(exit, RING)}L${at(exit, HEAD + 0.3)}`} {...line} strokeLinejoin="round" />
					<path d={`M${at(exit, TIP)}L${at(exit, HEAD, 3.9)}L${at(exit, HEAD, -3.9)}Z`} fill="currentColor" />
				</>}
			</SvgIcon>
		);
		drawn.set(exit, Icon);
	}
	return Icon;
}
