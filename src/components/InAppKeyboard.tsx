import React, { useState, useCallback, useRef, RefObject } from "react";
import ReactDOM from "react-dom";
import { Box } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";

const NUM_ROW = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
const QWERTY = ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"];
const ASDF = ["a", "s", "d", "f", "g", "h", "j", "k", "l"];
const ZXCV = ["z", "x", "c", "v", "b", "n", "m"];
// The ?123 page. With the numbers and . - , / that are always there, this is every printable character on a normal keyboard: a Wi-Fi
// password can use any of them, and the car has no other keyboard.
export const SYMBOLS = [
	["!", "@", "#", "$", "%", "^", "&", "*", "(", ")"],
	["'", '"', ":", ";", "_", "+", "=", "?", "~"],
	["[", "]", "{", "}", "<", ">", "\\", "|", "`"],
];

// ── Mutation helpers ──────────────────────────────────────────────────────────

function setNativeValue(
	el: HTMLInputElement | HTMLTextAreaElement,
	value: string,
) {
	const proto =
		el instanceof HTMLTextAreaElement
			? HTMLTextAreaElement.prototype
			: HTMLInputElement.prototype;
	Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
	el.dispatchEvent(new Event("input", { bubbles: true }));
}

function insertAtCursor(
	char: string,
	targetRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
) {
	const el = targetRef.current;
	if (!el) return;
	const s = el.selectionStart ?? el.value.length;
	const e = el.selectionEnd ?? el.value.length;
	const next = el.value.slice(0, s) + char + el.value.slice(e);
	setNativeValue(el, next);
	el.focus();
	el.setSelectionRange(s + char.length, s + char.length);
}

function deleteAtCursor(
	targetRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
) {
	const el = targetRef.current;
	if (!el) return;
	const s = el.selectionStart ?? el.value.length;
	const e = el.selectionEnd ?? el.value.length;
	let next: string;
	let pos: number;
	if (s !== e) {
		next = el.value.slice(0, s) + el.value.slice(e);
		pos = s;
	} else if (s > 0) {
		next = el.value.slice(0, s - 1) + el.value.slice(s);
		pos = s - 1;
	} else return;
	setNativeValue(el, next);
	el.focus();
	el.setSelectionRange(pos, pos);
}

// ── Key button ────────────────────────────────────────────────────────────────

type KeyVariant = "default" | "special" | "active";

interface KeyProps {
	id: string;
	label: React.ReactNode;
	onPress: () => void;
	flex?: number;
	variant?: KeyVariant;
	pressedKey: string | null;
	onPressStart: (id: string) => void;
	onPressEnd: () => void;
	// Optional long-press repeat handler (used by backspace only)
	onHold?: () => void;
}

function Key({
	id,
	label,
	onPress,
	flex = 1,
	variant = "default",
	pressedKey,
	onPressStart,
	onPressEnd,
	onHold,
}: KeyProps) {
	const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const holdIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

	const startHold = () => {
		if (!onHold) return;
		holdTimerRef.current = setTimeout(() => {
			holdIntervalRef.current = setInterval(onHold, 80);
		}, 400);
	};

	const cancelHold = () => {
		if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
		if (holdIntervalRef.current) clearInterval(holdIntervalRef.current);
		holdTimerRef.current = null;
		holdIntervalRef.current = null;
	};

	const isPressed = pressedKey === id;

	const bg: Record<KeyVariant, (theme: Theme) => string> = {
		default: (theme) => alpha(theme.palette.text.primary, 0.08),
		special: (theme) => alpha(theme.palette.text.primary, 0.16),
		active: (theme) => theme.palette.primary.main,
	};

	return (
		<Box
			component="button"
			onMouseDown={(e: React.MouseEvent) => {
				e.preventDefault();
				e.stopPropagation();
				onPressStart(id);
				startHold();
			}}
			onMouseUp={(e: React.MouseEvent) => {
				e.preventDefault();
				cancelHold();
				onPressEnd();
				onPress();
			}}
			onMouseLeave={() => {
				cancelHold();
				onPressEnd();
			}}
			onTouchStart={(e: React.TouchEvent) => {
				e.preventDefault();
				e.stopPropagation();
				onPressStart(id);
				startHold();
			}}
			onTouchEnd={(e: React.TouchEvent) => {
				e.preventDefault();
				e.stopPropagation();
				cancelHold();
				onPressEnd();
				onPress();
			}}
			onTouchCancel={() => {
				cancelHold();
				onPressEnd();
			}}
			sx={{
				flex,
				minWidth: 0,
				height: "calc((var(--keyboard-height, 340px) - 64px) / 5)",
				// Flash white when pressed, otherwise use variant colour
				background: (theme: Theme) => isPressed ? alpha(theme.palette.primary.main, 0.35) : bg[variant](theme),
				border: "1px solid",
				borderColor: "divider",
				borderRadius: "8px",
				color: !isPressed && variant === "active" ? "primary.contrastText" : "text.primary",
				fontSize: typeof label === "string" && label.length === 1 ? 26 : 20,
				fontWeight: variant !== "default" ? 600 : 400,
				fontFamily: "inherit",
				cursor: "pointer",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				userSelect: "none",
				WebkitTapHighlightColor: "transparent",
				touchAction: "manipulation",
				// Slight scale-down when pressed for tactile feel
				transform: isPressed ? "scale(0.93)" : "scale(1)",
				transition: isPressed
					? "background 0.04s, transform 0.04s"
					: "background 0.12s, transform 0.12s",
				p: 0,
			}}
		>
			{label}
		</Box>
	);
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
	targetRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
	openedAtRef: RefObject<number>;
	onEnter?: () => void;
	onClose: () => void;
}

export default function InAppKeyboard({
	targetRef,
	openedAtRef,
	onEnter,
	onClose,
}: Props) {
	const [shifted, setShifted] = useState(false);
	// The ?123 key swaps the letter rows for symbols, and stays there until ABC is pressed (or the keyboard is closed).
	const [symbols, setSymbols] = useState(false);
	// ID of the currently pressed key — drives the press flash
	const [pressedKey, setPressedKey] = useState<string | null>(null);

	const onPressStart = useCallback((id: string) => setPressedKey(id), []);
	const onPressEnd = useCallback(() => setPressedKey(null), []);

	function tryClose() {
		if (Date.now() - openedAtRef.current < 300) return;
		onClose();
	}

	const handleChar = useCallback(
		(char: string) => {
			insertAtCursor(shifted ? char.toUpperCase() : char, targetRef);
			if (shifted) setShifted(false);
		},
		[shifted, targetRef],
	);

	const handleDelete = useCallback(
		() => deleteAtCursor(targetRef),
		[targetRef],
	);

	const handleEnter = () => {
		onEnter?.();
		onClose();
	};

	// Shared props every Key needs
	const kp = { pressedKey, onPressStart, onPressEnd };
	const symbolKeys = (row: number) => SYMBOLS[row].map((k) => (
		<Key
			key={k}
			id={`s-${k}`}
			label={k}
			onPress={() => insertAtCursor(k, targetRef)}
			{...kp}
		/>
	));
	const shiftKey = (id: string) => (
		<Key
			id={id}
			label="⇧"
			onPress={() => setShifted((s) => !s)}
			variant={shifted ? "active" : "special"}
			flex={1.5}
			{...kp}
		/>
	);

	return ReactDOM.createPortal(
		<>
			{/* Backdrop */}
			<Box
				onMouseDown={(e) => {
					e.preventDefault();
					e.stopPropagation(); // ← stops the click reaching the library behind
					tryClose();
				}}
				onTouchEnd={(e) => {
					e.preventDefault();
					e.stopPropagation(); // ← stops the tap reaching the library behind
					tryClose();
				}}
				sx={{ display: "none" }}
			/>

			{/* Keyboard panel */}
			<Box
				data-map-obstruction
				data-keyboard
				onMouseDown={(e) => e.stopPropagation()}
				onTouchStart={(e) => e.stopPropagation()}
				onTouchEnd={(e) => e.stopPropagation()}
				sx={{
					position: "fixed",
					bottom: 0,
					left: 0,
					right: 0,
					zIndex: 10002,
					height: "var(--keyboard-height, 340px)",
					background: (theme: Theme) => alpha(theme.palette.background.paper, 0.97),
					borderTop: "1px solid",
					borderColor: "divider",
					px: 1,
					pt: 1,
					pb: 2.5,
					display: "flex",
					flexDirection: "column",
					gap: 0.6,
					boxShadow: (theme: Theme) => theme.shadows[8],
				}}
			>
				{/* Numbers */}
				<Box sx={{ display: "flex", gap: 0.5 }}>
					{NUM_ROW.map((k) => (
						<Key
							key={k}
							id={`n-${k}`}
							label={k}
							onPress={() => insertAtCursor(k, targetRef)}
							{...kp}
						/>
					))}
					<Key
						id="bksp"
						label="⌫"
						onPress={handleDelete}
						onHold={handleDelete}
						variant="special"
						flex={1.5}
						{...kp}
					/>
				</Box>

				{/* QWERTY */}
				<Box sx={{ display: "flex", gap: 0.5 }}>
					{symbols ? symbolKeys(0) : QWERTY.map((k) => (
						<Key
							key={k}
							id={`q-${k}`}
							label={shifted ? k.toUpperCase() : k}
							onPress={() => handleChar(k)}
							{...kp}
						/>
					))}
				</Box>

				{/* ASDF + Enter */}
				<Box sx={{ display: "flex", gap: 0.5 }}>
					{symbols ? symbolKeys(1) : ASDF.map((k) => (
						<Key
							key={k}
							id={`a-${k}`}
							label={shifted ? k.toUpperCase() : k}
							onPress={() => handleChar(k)}
							{...kp}
						/>
					))}
					<Key
						id="enter"
						label="↵"
						onPress={handleEnter}
						variant="special"
						flex={1.5}
						{...kp}
					/>
				</Box>

				{/* ZXCV + punctuation */}
				<Box sx={{ display: "flex", gap: 0.5 }}>
					{!symbols && shiftKey("shift-l")}
					{symbols ? symbolKeys(2) : ZXCV.map((k) => (
						<Key
							key={k}
							id={`z-${k}`}
							label={shifted ? k.toUpperCase() : k}
							onPress={() => handleChar(k)}
							{...kp}
						/>
					))}
					<Key
						id="dot"
						label="."
						onPress={() => insertAtCursor(".", targetRef)}
						{...kp}
					/>
					<Key
						id="dash"
						label="-"
						onPress={() => insertAtCursor("-", targetRef)}
						{...kp}
					/>
					{!symbols && shiftKey("shift-r")}
				</Box>

				{/* Space + close */}
				<Box sx={{ display: "flex", gap: 0.5 }}>
					{/* Close sits on the far side, separated from Space by the keys between them. */}
					<Key
						id="close"
						label="✕  close"
						onPress={onClose}
						variant="special"
						flex={2}
						{...kp}
					/>
					<Key
						id="symbols"
						label={symbols ? "ABC" : "?123"}
						onPress={() => setSymbols((s) => !s)}
						variant="special"
						flex={1.5}
						{...kp}
					/>
					<Key
						id="comma"
						label=","
						onPress={() => insertAtCursor(",", targetRef)}
						{...kp}
					/>
					<Key
						id="slash"
						label="/"
						onPress={() => insertAtCursor("/", targetRef)}
						{...kp}
					/>
					<Key
						id="space"
						label="space"
						onPress={() => insertAtCursor(" ", targetRef)}
						variant="special"
						flex={6}
						{...kp}
					/>
				</Box>
			</Box>
		</>,
		document.body,
	);
}
