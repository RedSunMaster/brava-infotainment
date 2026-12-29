import React from "react";
import { Box } from "@mui/material";
import DriveButton from "./DriveButton";
import { PICTURE } from "./MapStylePicker";
import { MAP_CARS, type MapCar } from "../lib/mapCars";

/** Both cars seen from above, pointing right, their middle at 0. */
function Brava() {
	return (
		<g strokeLinejoin="round">
			<rect x="-47" y="-20.5" width="94" height="43" rx="14" fill="#1b2430" opacity="0.28" />
			<path d="M12 -20l-5 -5.5l-3 1l1 5ZM12 20l-5 5.5l-3 -1l1 -5Z" fill="#33373c" />
			<path d="M-41 -17.5C-20 -20.5 22 -20.5 36 -17.5C43 -15 46 -9 46 0S43 15 36 17.5C22 20.5 -20 20.5 -41 17.5C-45.5 13 -46.5 7 -46.5 0S-45.5 -13 -41 -17.5Z" fill="#fff" stroke="#5b6470" strokeWidth="1.2" />
			<path d="M-46 -13.5L-41.5 -17L-39 -16.5L-41.5 -9L-46 -8.5ZM-46 13.5L-41.5 17L-39 16.5L-41.5 9L-46 8.5Z" fill="#d3101f" />
			<path d="M45 -10.5L40.5 -15.5L36.5 -16L40 -9ZM45 10.5L40.5 15.5L36.5 16L40 9Z" fill="#b9c6cf" />
			<path d="M-42.5 -11.5C-37 -14.5 -33 -14.5 -28.5 -13.5C-30 -5 -30 5 -28.5 13.5C-33 14.5 -37 14.5 -42.5 11.5C-44 4 -44 -4 -42.5 -11.5ZM8 -13.5C13 -14.5 18 -15.5 22 -16C25.5 -8 25.5 8 22 16C18 15.5 13 14.5 8 13.5C10 5 10 -5 8 -13.5Z" fill="#33404b" />
			<path d="M-28 -16.5C-14 -18 4 -18 16 -17.5L6 -15H-27ZM-28 16.5C-14 18 4 18 16 17.5L6 15H-27Z" fill="#1e2125" />
			<path d="M27 -9.5C32 -8.5 36 -7.5 40 -6M27 9.5C32 8.5 36 7.5 40 6" fill="none" stroke="#c9ced4" strokeWidth="1" />
		</g>
	);
}
function Shuttle() {
	return (
		<g strokeLinejoin="round">
			<path d="M-41 -30L-22 -27L10 -11H40V13H10L-22 29L-41 32Z" fill="#1b2430" opacity="0.28" />
			<path d="M10 -9L-22 -25L-40 -28V28L-22 25L10 9Z" fill="#e8ebef" stroke="#5b6470" strokeWidth="1.2" />
			<path d="M10 -9L-22 -25L-18 -19L10 -6ZM10 9L-22 25L-18 19L10 6ZM-40 -28L-34 -27V27L-40 28Z" fill="#2b2f36" />
			<path d="M-46 -9L-38 -10V10L-46 9Z" fill="#33373c" />
			<path d="M-41 -10C-20 -11 14 -11 28 -9C38 -7 45 -4 46 0C45 4 38 7 28 9C14 11 -20 11 -41 10Z" fill="#fff" stroke="#5b6470" strokeWidth="1.2" />
			<path d="M46 0C45 -4 40 -6 36 -7C38 -3 38 3 36 7C40 6 45 4 46 0Z" fill="#2b2f36" />
			<path d="M26 -6L31 -5V5L26 6C28 2 28 -2 26 -6Z" fill="#33404b" />
			<path d="M-30 -5.5H18M-30 5.5H18" fill="none" stroke="#c9ced4" strokeWidth="1" />
			<path d="M-47 -1.5L-24 -0.7V0.7L-47 1.5Z" fill="#8f9499" stroke="#5b6470" strokeWidth="0.8" />
		</g>
	);
}
const DRAWN: Record<MapCar, () => React.JSX.Element> = { brava: Brava, shuttle: Shuttle };

/** Settings → Display: the car on the Default map, each drawn on a street of it. */
export default function MapCarPicker({ value, onChange }: { value: MapCar; onChange: (car: MapCar) => void }) {
	return (
		<Box role="group" aria-label="Your car on the map" sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
			{MAP_CARS.map(({ id, name }) => {
				const Car = DRAWN[id];
				return (
					<DriveButton key={id} className="settings-option" variant={value === id ? "contained" : "outlined"} aria-pressed={value === id} onClick={() => onChange(id)} sx={{ flexDirection: "column", gap: 1, py: 1 }}>
						<svg {...PICTURE}>
							<rect width="160" height="90" fill="#eef0ea" /><rect x="96" y="-5" width="70" height="30" fill="#bfe6b4" /><rect x="12" y="2" width="42" height="13" rx="2" fill="#e4dccf" />
							<rect x="-5" y="20" width="170" height="60" fill="#fff" stroke="#b4bccb" strokeWidth="2" />
							<g transform="translate(80 50)"><Car /></g>
						</svg>
						<span>{name}</span>
					</DriveButton>
				);
			})}
		</Box>
	);
}
