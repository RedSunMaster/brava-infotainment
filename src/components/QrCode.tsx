import React, { useMemo } from "react";
import qrcode from "qrcode-generator";
import { Box } from "@mui/material";

/** A square for a phone's camera, on white so it scans in the dark theme too. */
export default function QrCode({ text, label, size = 360 }: { text: string; label: string; size?: number }) {
	const image = useMemo(() => {
		const made = qrcode(0, "L");
		made.addData(text);
		made.make();
		return made.createDataURL(6, 24);
	}, [text]);
	return <Box component="img" src={image} alt={label} sx={{ width: size, maxWidth: "100%", justifySelf: "center", borderRadius: 2, bgcolor: "#fff", imageRendering: "pixelated" }} />;
}
