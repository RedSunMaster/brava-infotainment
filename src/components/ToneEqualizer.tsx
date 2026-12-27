import React from "react";
import { Box, Slider, Typography } from "@mui/material";
import RestartAltRounded from "@mui/icons-material/RestartAltRounded";
import DriveButton from "./DriveButton";
import { useToneEq } from "../hooks/useMasterVolume";
import {
	EQ_MAX_DB,
	EQ_MIN_DB,
	EQ_PRESETS,
	formatDb,
	isFlatEq,
	type ToneEq,
} from "../lib/soundPosition";

const BANDS: readonly { key: keyof ToneEq; label: string; range: string }[] = [
	{ key: "bass", label: "Bass", range: "Sub & low end (~120 Hz)" },
	{ key: "mid", label: "Mid", range: "Vocals & instruments (~1 kHz)" },
	{ key: "treble", label: "Treble", range: "Clarity & highs (~6 kHz)" },
];

/** 3-band Bass / Mid / Treble equalizer for Settings → Sound, backed by PipeWire's biquad filter-chain on Linux. */
export default function ToneEqualizer() {
	const { eq, system, setBand, setAll, reset } = useToneEq();

	const flat = isFlatEq(eq);

	return (
		<Box sx={{ display: "grid", gap: 2 }}>
			<Box
				role="group"
				aria-label="Tone presets"
				sx={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 1 }}
			>
				{EQ_PRESETS.map((preset) => {
					const active =
						eq.bass === preset.eq.bass &&
						eq.mid === preset.eq.mid &&
						eq.treble === preset.eq.treble;
					return (
						<DriveButton
							key={preset.id}
							className="settings-option"
							variant={active ? "contained" : "outlined"}
							aria-pressed={active}
							onClick={() => setAll(preset.eq)}
						>
							{preset.label}
						</DriveButton>
					);
				})}
			</Box>

			<Box sx={{ display: "grid", gap: 1.5 }}>
				{BANDS.map(({ key, label, range }) => {
					const value = eq[key];
					return (
						<Box key={key} role="group" aria-label={`${label} level`} sx={{ display: "grid", gap: 0.25 }}>
							<Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
								<Typography sx={{ fontSize: 23, fontWeight: 700 }}>{label}</Typography>
								<Typography sx={{ fontSize: 18, color: "text.secondary", flex: 1 }}>
									{range}
								</Typography>
								<Typography
									sx={{
										fontSize: 24,
										fontWeight: 800,
										fontVariantNumeric: "tabular-nums",
										color: value === 0 ? "text.secondary" : "primary.main",
									}}
								>
									{formatDb(value)}
								</Typography>
							</Box>
							<Box sx={{ px: 3.5 }}>
								<Slider
									aria-label={label}
									value={value}
									min={EQ_MIN_DB}
									max={EQ_MAX_DB}
									step={1}
									marks={[{ value: 0 }]}
									onChange={(_, next) => setBand(key, next as number)}
									sx={{
										// The padding makes the whole 76 px strip the touch target, not just the bar.
										height: 16,
										py: "30px",
										"& .MuiSlider-thumb": { width: 56, height: 56 },
										// The theme's rail is 16 px wide, which hid the part of the bar past the thumb.
										"& .MuiSlider-rail": { width: "100%", opacity: 0.35 },
										"& .MuiSlider-mark": { width: 4, height: 22, borderRadius: 2 },
									}}
								/>
							</Box>
						</Box>
					);
				})}
			</Box>

			<DriveButton
				color="inherit"
				variant="outlined"
				disabled={flat}
				startIcon={<RestartAltRounded />}
				onClick={reset}
				sx={{ minHeight: 68, fontSize: 22, borderRadius: 3 }}
			>
				Reset tone to flat
			</DriveButton>

			{!system && (
				<Typography sx={{ fontSize: 18, color: "text.secondary" }}>
					Preview mode: Bass, Mid and Treble apply via PipeWire on the Linux car computer.
				</Typography>
			)}
		</Box>
	);
}
