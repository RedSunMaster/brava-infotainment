import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Box, Collapse, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import { getManeuverIcon } from "../lib/maneuverIcon";
import type { NormalizedManeuver } from "../lib/routing";
import { glanceLabel } from "../lib/maneuverText";
import { usefulLanes } from "../lib/laneGuidance";
import { followOn } from "../lib/followOn";
import LaneGuidance from "./LaneGuidance";
import StopBadge from "./StopBadge";
import { isArrivalType, shortName } from "../lib/tripStops";
import ReplayRounded from "@mui/icons-material/ReplayRounded";

/** The first line (distance, lanes, the turn after) and the road name each keep their room, used or not: the buttons under this card must
 * not move away from a finger on its way to them when lanes or a longer name come up. */
const DISTANCE_ROW_PX = 66;
const LABEL_PX = 40;
const LABEL_LINE = 1.15;
const LABEL_ROW_PX = LABEL_PX * LABEL_LINE * 2;
/** Where the turns list and the junction picture go without a `listContainer`: past the trip card's buttons. */
const LIST_PLACE = { position: "absolute", top: "calc(100% + var(--car-target, 112px) + 30px)", left: 0, right: 0 } as const;

interface Props {
	/** Says the current instruction again; works even when guidance is muted. */
	onRepeat?: () => void;
	maneuvers: NormalizedManeuver[];
	currentStep: number;
	distanceToNextM?: number | null;
	timeToNextS?: number | null;
	isDriving: boolean;
	onExpandedChange?: (expanded: boolean) => void;
	/** Where the upcoming turns list goes: an element in the overlay stack, so it takes its own place below everything else instead of floating over it. */
	listContainer?: HTMLElement | null;
	/** The stop the manoeuvre ahead arrives at, if it arrives at one. */
	stop?: { name: string; mark: number | "reached" };
}

function distanceLabel(meters: number | null | undefined, fallbackKm?: number) {
	if (meters != null) {
		return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
	}
	if (fallbackKm == null) return "";
	return fallbackKm >= 1 ? `${fallbackKm.toFixed(1)} km` : `${Math.round(fallbackKm * 1000)} m`;
}

export default function NavigationCard({
	maneuvers,
	currentStep,
	distanceToNextM,
	isDriving,
	onExpandedChange,
	onRepeat,
	listContainer,
	stop,
}: Props) {
	const [expanded, setExpanded] = useState(false);
	const theme = useTheme();
	const current = maneuvers[currentStep + 1];
	const junction = distanceToNextM == null ? undefined : maneuvers[currentStep]?.junctions?.filter(item => distanceToNextM <= item.distance).sort((a, b) => a.distance - b.distance)[0];
	const lanes = usefulLanes(current?.lanes, distanceToNextM);
	const upcoming = maneuvers.slice(
		currentStep + 2,
		currentStep + (isDriving ? 3 : 4),
	);

	useEffect(() => {
		onExpandedChange?.(expanded);
	}, [expanded, onExpandedChange]);

	useEffect(() => {
		if (!expanded || !isDriving) return;
		const id = window.setTimeout(() => setExpanded(false), 5500);
		return () => window.clearTimeout(id);
	}, [expanded, isDriving]);

	useEffect(() => {
		setExpanded(false);
	}, [currentStep]);

	if (!current) return null;
	const CurrentIcon = getManeuverIcon(current);
	const then = followOn(current.type, current.length * 1000, maneuvers[currentStep + 2]);
	const ThenIcon = then && getManeuverIcon(then);
	// The routing service words an intermediate stop as "You have arrived at
	// your destination"; say what it really is so the trip does not look over.
	const isIntermediateStop =
		isArrivalType(current.type) && currentStep + 1 < maneuvers.length - 1;
	const label = isIntermediateStop
		? stop ? shortName(stop.name) : "Your stop"
		: current.type === "arrive"
			? "Destination ahead" // The service says "You have arrived" for the last step; it is still ahead until the car gets there.
			: glanceLabel(current.instruction);

	// Below everything else as well, for the same reason: it comes and goes on the way up to a junction.
	const junctionPicture = junction && <Box component="img" src={junction.url} alt="Upcoming junction illustration" onError={(event: React.SyntheticEvent<HTMLImageElement>) => { event.currentTarget.style.display = "none"; }} sx={{ display: "block", maxWidth: "100%", maxHeight: 240, mx: "auto", borderRadius: 2, pointerEvents: "none", ...(listContainer ? { order: 3 } : LIST_PLACE) }} />;

	// Below the trip card and every banner, so opening it never covers a control and End stays put.
	const turnsList = (
	<Collapse in={expanded} sx={listContainer ? { order: 3 } : LIST_PLACE}>
		<Box
			sx={(theme) => ({
				background: alpha(theme.palette.background.paper, 0.92),
				borderRadius: "12px",
				border: `1px solid ${theme.palette.divider}`,
										boxShadow: theme.shadows[6],
			})}
		>
			{upcoming.length === 0 && (
				<Typography
					sx={{
						color: theme.palette.text.secondary,
						fontSize: 24,
						p: "10px 16px",
					}}
				>
					No further steps
				</Typography>
			)}
			{upcoming.map((m, i) => {
				const StepIcon = getManeuverIcon(m);
				return (
					<Box
						key={`${m.begin_shape_index}-${i}`}
						sx={(theme) => ({
							display: "flex",
							alignItems: "center",
							gap: 1.5,
							padding: "12px 16px",
							borderTop:
								i > 0
									? `1px solid ${alpha(theme.palette.text.primary, 0.05)}`
									: "none",
						})}
					>
						<Box
							sx={(theme) => ({
								width: 42,
								height: 42,
								borderRadius: "8px",
								background: alpha(theme.palette.primary.main, 0.2),
								border: `1px solid ${alpha(theme.palette.primary.main, 0.3)}`,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								flexShrink: 0,
							})}
						>
							<StepIcon sx={{ fontSize: 24, color: theme.palette.primary.main }} />
						</Box>
						<Box sx={{ flex: 1, minWidth: 0 }}>
							<Typography
								sx={{
									color: theme.palette.text.primary,
									fontSize: 28,
									fontWeight: 600,
									lineHeight: 1.22,
									overflow: "hidden",
									display: "-webkit-box",
									WebkitLineClamp: isDriving ? 2 : 1,
									WebkitBoxOrient: "vertical",
								}}
							>
								{m.instruction}
							</Typography>
							<Typography sx={{ color: "text.secondary", fontSize: 22, mt: 0.35 }}>
								{distanceLabel(null, m.length)}
							</Typography>
						</Box>
					</Box>
				);
			})}
		</Box>
	</Collapse>
	);

	return (
		<Box
			role="button" tabIndex={0} aria-label="Show upcoming turns" aria-expanded={expanded}
			onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setExpanded(value => !value); } }}
			onClick={() => setExpanded((e) => !e)}
			sx={{ cursor: "pointer", userSelect: "none", position: "relative", zIndex: 25 }}
		>
			<Box
				sx={(theme) => ({
					background: alpha(theme.palette.background.paper, 0.92),
					borderRadius: theme.spacing(3),
					padding: "12px 16px",
					display: "flex",
					alignItems: "center",
					gap: 1.5,
					boxShadow: theme.shadows[6],
					border: `1px solid ${theme.palette.divider}`,
					transition: "border-radius 0.2s",
				})}
			>
				{isIntermediateStop && stop ? <StopBadge mark={stop.mark} size={100} /> : <Box
					sx={(theme) => ({
						width: 100,
						height: 100,
						borderRadius: "12px",
						background: theme.palette.primary.main,
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						flexShrink: 0,
						
					})}
				>
					<CurrentIcon
						sx={{ fontSize: 60, color: theme.palette.primary.contrastText }}
					/>
				</Box>}

				<Box sx={{ flex: 1, minWidth: 0 }}>
					<Box sx={{ display: "flex", alignItems: "center", gap: 1.5, height: DISTANCE_ROW_PX }}>
						<Typography
							sx={{
								color: theme.palette.text.primary,
								fontSize: 48,
								fontWeight: 800,
								lineHeight: 1.15,
								whiteSpace: "nowrap",
								flexShrink: 0,
							}}
						>
							{distanceLabel(distanceToNextM, current.length)}
						</Typography>
						{lanes && <LaneGuidance lanes={lanes} modifier={current.modifier} />}
						{ThenIcon && (
							<Box role="img" aria-label={`Then: ${isArrivalType(then.type) ? "arrive" : then.instruction}`} sx={{ ml: "auto", flexShrink: 0, display: "flex", alignItems: "center", gap: 0.75, height: 60, pl: 1.75, pr: 1.25, borderRadius: 2, bgcolor: alpha(theme.palette.primary.main, 0.16), border: `1px solid ${alpha(theme.palette.primary.main, 0.35)}`, color: theme.palette.text.primary }}>
								<Typography component="span" sx={{ fontSize: 26, fontWeight: 700, lineHeight: 1 }}>Then</Typography>
								<ThenIcon sx={{ fontSize: 48 }} />
							</Box>
						)}
					</Box>
					{/* Road name only, large enough to read in a glance; the arrow carries the manoeuvre. */}
					<Box sx={{ display: "flex", alignItems: "center", height: LABEL_ROW_PX }}>
						<Typography
							sx={{
								color: theme.palette.text.primary,
								fontSize: LABEL_PX,
								fontWeight: 700,
								lineHeight: LABEL_LINE,
								wordBreak: "break-word",
								overflow: "hidden",
								display: "-webkit-box",
								WebkitLineClamp: 2,
								WebkitBoxOrient: "vertical",
							}}
						>
							{label}
						</Typography>
					</Box>
					{label !== current.instruction && (
						<Box component="span" sx={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" }}>
							{current.instruction}
						</Box>
					)}
				</Box>

					{onRepeat && (
						<Box
							component="button"
							type="button"
							aria-label="Repeat instruction"
							onClick={(event: React.MouseEvent) => { event.stopPropagation(); onRepeat(); }}
							onKeyDown={(event: React.KeyboardEvent) => event.stopPropagation()}
							sx={{ width: 76, height: 76, flexShrink: 0, borderRadius: "50%", border: `2px solid ${alpha(theme.palette.text.primary, 0.25)}`, bgcolor: alpha(theme.palette.text.primary, 0.08), color: theme.palette.text.primary, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", p: 0, "&:active": { bgcolor: alpha(theme.palette.text.primary, 0.2) } }}
						>
							<ReplayRounded sx={{ fontSize: 44 }} />
						</Box>
					)}
				<Box
					sx={{
						color: alpha(theme.palette.text.primary, 0.75),
						transition: "transform 0.2s",
						transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
						flexShrink: 0,
						display: "flex",
					}}
				>
					<ExpandMoreRounded sx={{ fontSize: 40 }} />
				</Box>
			</Box>
			{listContainer ? createPortal(<>{junctionPicture}{turnsList}</>, listContainer) : <>{junctionPicture}{turnsList}</>}
		</Box>
	);
}
