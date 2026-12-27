import StraightRounded from "@mui/icons-material/StraightRounded";
import TurnSlightRightRounded from "@mui/icons-material/TurnSlightRightRounded";
import TurnRightRounded from "@mui/icons-material/TurnRightRounded";
import TurnSharpRightRounded from "@mui/icons-material/TurnSharpRightRounded";
import UTurnRightRounded from "@mui/icons-material/UTurnRightRounded";
import UTurnLeftRounded from "@mui/icons-material/UTurnLeftRounded";
import TurnSharpLeftRounded from "@mui/icons-material/TurnSharpLeftRounded";
import TurnLeftRounded from "@mui/icons-material/TurnLeftRounded";
import TurnSlightLeftRounded from "@mui/icons-material/TurnSlightLeftRounded";
import FlagRounded from "@mui/icons-material/FlagRounded";
import NavigationRounded from "@mui/icons-material/NavigationRounded";
import RampRightRounded from "@mui/icons-material/RampRightRounded";
import RampLeftRounded from "@mui/icons-material/RampLeftRounded";
import ForkRightRounded from "@mui/icons-material/ForkRightRounded";
import ForkLeftRounded from "@mui/icons-material/ForkLeftRounded";
import MergeRounded from "@mui/icons-material/MergeRounded";
import type { SvgIconProps } from "@mui/material";
import type { ComponentType } from "react";
import type { NormalizedManeuver } from "./routing";
import { isRoundabout } from "./roundabouts";
import { roundaboutIcon } from "./roundaboutIcon";

type Icon = ComponentType<SvgIconProps>;

const valhallaIcons: Record<number, Icon> = {
	0: StraightRounded,
	1: NavigationRounded,
	2: NavigationRounded,
	3: NavigationRounded,
	4: FlagRounded,
	5: FlagRounded,
	6: FlagRounded,
	8: StraightRounded,
	9: TurnSlightRightRounded,
	10: TurnRightRounded,
	11: TurnSharpRightRounded,
	12: UTurnRightRounded,
	13: UTurnLeftRounded,
	14: TurnSharpLeftRounded,
	15: TurnLeftRounded,
	16: TurnSlightLeftRounded,
	17: StraightRounded,
	18: RampRightRounded,
	19: RampLeftRounded,
	20: RampRightRounded,
	21: RampLeftRounded,
	22: StraightRounded,
	23: ForkRightRounded,
	24: ForkLeftRounded,
	25: MergeRounded,
	37: MergeRounded,
	38: MergeRounded,
};

const mapboxModifierIcons: Record<string, Icon> = {
	straight: StraightRounded,
	"slight right": TurnSlightRightRounded,
	right: TurnRightRounded,
	"sharp right": TurnSharpRightRounded,
	uturn: UTurnRightRounded,
	"sharp left": TurnSharpLeftRounded,
	left: TurnLeftRounded,
	"slight left": TurnSlightLeftRounded,
};

/** "At the roundabout, turn left" (a small one, treated as a junction) gives the way out in words. */
const roundaboutTurnDegrees: Record<string, number> = {
	"sharp left": 45,
	left: 90,
	"slight left": 135,
	straight: 180,
	"slight right": 225,
	right: 270,
	"sharp right": 315,
	uturn: 360,
};

/** The left or right version of an arrow. Going straight on, neither side is right. */
function sided(modifier: string | undefined, left: Icon, right: Icon): Icon {
	if (modifier === "straight") return StraightRounded;
	return modifier?.includes("left") ? left : right;
}

/**
 * The arrow for a manoeuvre, from what the routing service says it is. Never from the wording: the instruction has the street name in
 * it, and "New Brighton Road" is not a right turn, nor "Grampian Street" a ramp.
 */
export function getManeuverIcon(maneuver: NormalizedManeuver): Icon {
	const { type, modifier, exitDegrees } = maneuver;
	if (isRoundabout(type)) return roundaboutIcon(exitDegrees ?? (type === "roundabout turn" ? roundaboutTurnDegrees[modifier ?? ""] : undefined));
	if (typeof type === "number") return valhallaIcons[type] ?? StraightRounded;
	if (type === "arrive") return FlagRounded;
	if (type === "depart") return NavigationRounded;
	if (type === "merge") return MergeRounded;
	if (type === "fork") return sided(modifier, ForkLeftRounded, ForkRightRounded);
	if (type === "on ramp" || type === "off ramp") return sided(modifier, RampLeftRounded, RampRightRounded);
	return mapboxModifierIcons[modifier ?? ""] ?? StraightRounded;
}
