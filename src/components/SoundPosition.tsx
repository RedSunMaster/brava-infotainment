import React, { useEffect, useRef } from "react";
import { Box, Typography } from "@mui/material";
import { alpha, useTheme, type Theme } from "@mui/material/styles";
import RestartAltRounded from "@mui/icons-material/RestartAltRounded";
import DriveButton from "./DriveButton";
import { useSoundPosition, soundPosition } from "../hooks/useMasterVolume";
import {
	SPEAKER_WIRINGS,
	describePosition,
	presetsForWiring,
	type SpeakerWiring,
} from "../lib/soundPosition";

/** Cabin pad coordinate bounds inside the SVG (0..220 x 0..300) where the focus puck can move. */
const PAD_X_MIN = 44;
const PAD_X_MAX = 176;
const PAD_Y_MIN = 52;
const PAD_Y_MAX = 248;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Interactive top-down car cabin sound positioner.
 *
 * - In "front-back" mode (2-ch amp: L = front, R = rear), drags vertically along the centre spine.
 * - In "stereo" mode (2-ch amp: L = left, R = right), drags horizontally across the cabin.
 * - In "quad" mode (4 independent channels), drags freely in 2D anywhere inside the cabin.
 */
export default function SoundPosition() {
	const theme = useTheme();
	const { state, mix, system, setWiring, setPosition, reset } = useSoundPosition();
	const padRef = useRef<HTMLDivElement>(null);

	// Reload this driver's saved sound position if the active profile changed.
	useEffect(() => soundPosition.reload(), []);

	const canX = state.wiring === "stereo" || state.wiring === "quad";
	const canY = state.wiring === "front-back" || state.wiring === "quad";
	const presets = presetsForWiring(state.wiring);
	const wiringMeta = SPEAKER_WIRINGS.find((w) => w.id === state.wiring)!;
	const centered = state.x === 0 && state.y === 0;

	// Convert normalized (-1..1) coordinates to SVG coordinates.
	// x: -1 (Left) -> PAD_X_MIN, +1 (Right) -> PAD_X_MAX
	// y: +1 (Front) -> PAD_Y_MIN (top), -1 (Rear) -> PAD_Y_MAX (bottom)
	const cx = PAD_X_MIN + ((state.x + 1) / 2) * (PAD_X_MAX - PAD_X_MIN);
	const cy = PAD_Y_MIN + ((1 - state.y) / 2) * (PAD_Y_MAX - PAD_Y_MIN);

	const updateFromPointer = (clientX: number, clientY: number) => {
		const el = padRef.current;
		if (!el) return;
		const rect = el.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		// Map pointer inside the SVG's active cabin box.
		const relX = (clientX - rect.left) / rect.width;
		const relY = (clientY - rect.top) / rect.height;
		const padLeft = PAD_X_MIN / 220;
		const padRight = PAD_X_MAX / 220;
		const padTop = PAD_Y_MIN / 300;
		const padBottom = PAD_Y_MAX / 300;
		const nx = clamp01((relX - padLeft) / (padRight - padLeft)) * 2 - 1;
		const ny = 1 - clamp01((relY - padTop) / (padBottom - padTop)) * 2;
		setPosition(canX ? nx : 0, canY ? ny : 0);
	};

	const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		updateFromPointer(event.clientX, event.clientY);
	};
	const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
		if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
		updateFromPointer(event.clientX, event.clientY);
	};
	const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		const step = 0.1;
		if (event.key === "ArrowUp" && canY) {
			event.preventDefault();
			setPosition(state.x, state.y + step);
		} else if (event.key === "ArrowDown" && canY) {
			event.preventDefault();
			setPosition(state.x, state.y - step);
		} else if (event.key === "ArrowRight" && canX) {
			event.preventDefault();
			setPosition(state.x + step, state.y);
		} else if (event.key === "ArrowLeft" && canX) {
			event.preventDefault();
			setPosition(state.x - step, state.y);
		} else if (event.key === "Home" || event.key === "0") {
			event.preventDefault();
			reset();
		}
	};

	// Speaker visual brightness (0..1) for the 4 corners of the car interior.
	const speakerGains =
		state.wiring === "front-back"
			? { fl: mix.gains[0], fr: mix.gains[0], rl: mix.gains[1], rr: mix.gains[1] }
			: state.wiring === "stereo"
				? { fl: mix.gains[0], fr: mix.gains[1], rl: mix.gains[0], rr: mix.gains[1] }
				: { fl: mix.gains[0], fr: mix.gains[1], rl: mix.gains[2], rr: mix.gains[3] };

	const primary = theme.palette.primary.main;
	const ink = theme.palette.text.primary;
	const muted = theme.palette.text.secondary;

	return (
		<Box sx={{ display: "grid", gap: 2 }}>
			{/* Speaker wiring selector */}
			<Box sx={{ display: "grid", gap: 1 }}>
				<Typography sx={{ fontSize: 22, fontWeight: 700 }}>Speaker wiring</Typography>
				<Box
					role="group"
					aria-label="Speaker wiring"
					sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}
				>
					{SPEAKER_WIRINGS.map(({ id, label }) => (
						<DriveButton
							key={id}
							className="settings-option"
							variant={state.wiring === id ? "contained" : "outlined"}
							aria-pressed={state.wiring === id}
							onClick={() => setWiring(id as SpeakerWiring)}
						>
							{label}
						</DriveButton>
					))}
				</Box>
				<Typography sx={{ fontSize: 19, color: "text.secondary" }}>{wiringMeta.hint}</Typography>
			</Box>

			{/* Interactive cabin pad + live readouts & presets */}
			<Box
				sx={{
					display: "grid",
					gridTemplateColumns: "minmax(220px, 260px) minmax(0, 1fr)",
					gap: 2,
					alignItems: "center",
				}}
			>
				<Box
					ref={padRef}
					role="slider"
					tabIndex={0}
					aria-label="Sound position in cabin"
					aria-valuetext={describePosition(state)}
					aria-valuemin={-100}
					aria-valuemax={100}
					aria-valuenow={Math.round((canY ? state.y : state.x) * 100)}
					data-testid="sound-position-pad"
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onKeyDown={onKeyDown}
					sx={{
						position: "relative",
						width: "100%",
						aspectRatio: "220 / 300",
						borderRadius: 4,
						bgcolor: (t: Theme) => alpha(t.palette.text.primary, 0.05),
						border: "1px solid",
						borderColor: "divider",
						cursor: "grab",
						touchAction: "none",
						userSelect: "none",
						overflow: "hidden",
						"&:active": { cursor: "grabbing" },
						"&:focus-visible": { outline: "3px solid", outlineColor: "primary.main", outlineOffset: 2 },
					}}
				>
					<Box
						component="svg"
						viewBox="0 0 220 300"
						aria-hidden
						sx={{ width: "100%", height: "100%", display: "block" }}
					>
						<defs>
							<radialGradient id="brava-sound-glow" cx="50%" cy="50%" r="50%">
								<stop offset="0%" stopColor={primary} stopOpacity="0.45" />
								<stop offset="55%" stopColor={primary} stopOpacity="0.16" />
								<stop offset="100%" stopColor={primary} stopOpacity="0" />
							</radialGradient>
						</defs>

						{/* Top-down car body silhouette */}
						<path
							d="M 60 22 C 85 12, 135 12, 160 22 C 178 30, 186 52, 188 86 L 190 224 C 188 256, 176 278, 156 284 C 132 290, 88 290, 64 284 C 44 278, 32 256, 30 224 L 32 86 C 34 52, 42 30, 60 22 Z"
							fill={alpha(ink, 0.04)}
							stroke={alpha(ink, 0.28)}
							strokeWidth="2.5"
						/>

						{/* Windscreen & rear glass */}
						<path
							d="M 54 62 Q 110 46 166 62 L 158 92 Q 110 82 62 92 Z"
							fill={alpha(ink, 0.07)}
							stroke={alpha(ink, 0.2)}
							strokeWidth="1.5"
						/>
						<path
							d="M 56 236 Q 110 246 164 236 L 156 260 Q 110 268 64 260 Z"
							fill={alpha(ink, 0.06)}
							stroke={alpha(ink, 0.18)}
							strokeWidth="1.5"
						/>

						{/* Front seats (NZ right-hand drive: steering wheel on right) */}
						<rect x="52" y="108" width="44" height="50" rx="12" fill={alpha(ink, 0.08)} stroke={alpha(ink, 0.2)} strokeWidth="1.5" />
						<rect x="124" y="108" width="44" height="50" rx="12" fill={alpha(ink, 0.08)} stroke={alpha(ink, 0.2)} strokeWidth="1.5" />
						{/* Steering wheel on right (driver) side */}
						<circle cx="146" cy="94" r="10" fill="none" stroke={alpha(ink, 0.42)} strokeWidth="2.5" />
						<line x1="138" y1="94" x2="154" y2="94" stroke={alpha(ink, 0.42)} strokeWidth="2" />

						{/* Rear bench */}
						<rect x="50" y="182" width="120" height="44" rx="12" fill={alpha(ink, 0.08)} stroke={alpha(ink, 0.2)} strokeWidth="1.5" />

						{/* Guide rails showing which axes are draggable */}
						{canY && (
							<line
								x1="110"
								y1={PAD_Y_MIN}
								x2="110"
								y2={PAD_Y_MAX}
								stroke={alpha(primary, 0.4)}
								strokeWidth={canX ? "1.5" : "3"}
								strokeDasharray={canX ? "5 5" : undefined}
								strokeLinecap="round"
							/>
						)}
						{canX && (
							<line
								x1={PAD_X_MIN}
								y1="150"
								x2={PAD_X_MAX}
								y2="150"
								stroke={alpha(primary, 0.4)}
								strokeWidth={canY ? "1.5" : "3"}
								strokeDasharray={canY ? "5 5" : undefined}
								strokeLinecap="round"
							/>
						)}

						{/* Center reference tick */}
						<circle cx="110" cy="150" r="4" fill={alpha(ink, 0.3)} />

						{/* Corner speaker activity indicators */}
						{[
							{ id: "fl", x: 38, y: 78, gain: speakerGains.fl },
							{ id: "fr", x: 182, y: 78, gain: speakerGains.fr },
							{ id: "rl", x: 38, y: 218, gain: speakerGains.rl },
							{ id: "rr", x: 182, y: 218, gain: speakerGains.rr },
						].map((sp) => (
							<g key={sp.id}>
								<circle
									cx={sp.x}
									cy={sp.y}
									r={6 + sp.gain * 7}
									fill={alpha(primary, 0.12 + sp.gain * 0.28)}
								/>
								<circle
									cx={sp.x}
									cy={sp.y}
									r="5.5"
									fill={sp.gain > 0.05 ? primary : alpha(ink, 0.22)}
									opacity={0.3 + sp.gain * 0.7}
								/>
							</g>
						))}

						{/* Axis labels */}
						<text x="110" y="39" textAnchor="middle" fill={muted} fontSize="13" fontWeight="700" letterSpacing="1">
							FRONT
						</text>
						<text x="110" y="275" textAnchor="middle" fill={muted} fontSize="13" fontWeight="700" letterSpacing="1">
							REAR
						</text>

						{/* Sound focus glow & draggable puck */}
						<circle cx={cx} cy={cy} r="58" fill="url(#brava-sound-glow)" />
						<circle cx={cx} cy={cy} r="28" fill="none" stroke={alpha(primary, 0.45)} strokeWidth="2" />
						<circle
							cx={cx}
							cy={cy}
							r="16"
							fill={primary}
							stroke={theme.palette.background.paper}
							strokeWidth="3.5"
						/>
						<circle cx={cx} cy={cy} r="5" fill={theme.palette.background.paper} />
					</Box>
				</Box>

				{/* Right column: current position, channel percentages, presets, reset */}
				<Box sx={{ display: "grid", gap: 1.5, minWidth: 0 }}>
					<Box>
						<Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.2 }}>
							{describePosition(state)}
						</Typography>
						<Typography sx={{ fontSize: 19, color: "text.secondary" }}>
							{canX && canY
								? "Drag anywhere in the cabin to focus the sound."
								: canY
									? "Drag up toward the front or down toward the rear."
									: "Drag left or right to shift the stereo balance."}
						</Typography>
					</Box>

					{/* Live channel level chips */}
					<Box
						sx={{
							display: "grid",
							gridTemplateColumns: `repeat(${mix.labels.length === 4 ? 2 : mix.labels.length}, minmax(0, 1fr))`,
							gap: 1,
						}}
					>
						{mix.labels.map((ch) => (
							<Box
								key={ch.name}
								sx={{
									px: 1.5,
									py: 1,
									borderRadius: 2.5,
									bgcolor: (t: Theme) => alpha(t.palette.text.primary, 0.06),
									display: "flex",
									alignItems: "baseline",
									justifyContent: "space-between",
									gap: 1,
								}}
							>
								<Typography sx={{ fontSize: 19, color: "text.secondary", fontWeight: 600 }}>
									{ch.name}
								</Typography>
								<Typography
									sx={{
										fontSize: 22,
										fontWeight: 800,
										fontVariantNumeric: "tabular-nums",
										color: ch.percent === 0 ? "text.disabled" : "text.primary",
									}}
								>
									{ch.percent}%
								</Typography>
							</Box>
						))}
					</Box>

					{/* Quick presets */}
					<Box
						role="group"
						aria-label="Sound position presets"
						sx={{
							display: "grid",
							gridTemplateColumns: `repeat(${presets.length === 4 ? 2 : presets.length}, minmax(0, 1fr))`,
							gap: 1,
						}}
					>
						{presets.map((preset) => {
							const active = state.x === preset.x && state.y === preset.y;
							return (
								<DriveButton
									key={preset.id}
									className="settings-option"
									variant={active ? "contained" : "outlined"}
									aria-pressed={active}
									onClick={() => setPosition(preset.x, preset.y)}
								>
									{preset.label}
								</DriveButton>
							);
						})}
					</Box>

					<DriveButton
						color="inherit"
						variant="outlined"
						disabled={centered}
						startIcon={<RestartAltRounded />}
						onClick={reset}
						sx={{ minHeight: 68, fontSize: 22, borderRadius: 3 }}
					>
						Reset to center
					</DriveButton>

					{!system && (
						<Typography sx={{ fontSize: 18, color: "text.secondary" }}>
							Preview mode: channel levels and mono-mix apply on the Linux car computer.
						</Typography>
					)}
				</Box>
			</Box>
		</Box>
	);
}
