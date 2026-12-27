import React, { useEffect, useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import { alpha, type Theme } from "@mui/material/styles";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ReplyRounded from "@mui/icons-material/ReplyRounded";
import ChatRounded from "@mui/icons-material/ChatRounded";
import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import ErrorOutlineRounded from "@mui/icons-material/ErrorOutlineRounded";
import DeleteSweepRounded from "@mui/icons-material/DeleteSweepRounded";
import DriveButton from "./DriveButton";
import ReadAloudButton from "./ReadAloudButton";
import { naturalVoice } from "../lib/naturalVoice";
import { usePhoneLink } from "../hooks/usePhoneLink";
import { usePhoneListPlace } from "../hooks/usePhoneListPlace";
import { QUICK_REPLIES, spokenNotification, timeAgo, unreadMessages, whoFrom, type StoredNotification } from "../lib/phoneLink";

/** The card closes itself after this long untouched; the notification stays unread in the list and on the count. */
const CARD_MS = 45_000;

const AVATAR_HUES = [210, 160, 25, 280, 340, 45, 190, 120];
function Initial({ name, size }: { name: string; size: number }) {
	const hue = AVATAR_HUES[[...name].reduce((sum, char) => sum + char.codePointAt(0)!, 0) % AVATAR_HUES.length];
	const letter = [...name.trim()][0]?.toUpperCase() ?? "?";
	return <Box sx={{ width: size, height: size, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.45, fontWeight: 800, bgcolor: `hsl(${hue} 55% 32%)`, color: `hsl(${hue} 90% 92%)` }}>{letter}</Box>;
}

/** The app's own icon, from the phone. */
export function AppIcon({ src, size }: { src: string; size: number }) {
	return <Box component="img" src={src} alt="" sx={{ width: size, height: size, display: "block", borderRadius: "22%", objectFit: "contain" }} />;
}

/**
 * Who or what it is from, as Android shows it: a chat gets the sender's initial with the app's icon as a badge; anything
 * else gets the app's icon itself. Initials alone until the phone has sent the icon.
 */
function Avatar({ item, size = 64 }: { item: StoredNotification; size?: number }) {
	const icon = usePhoneLink().icons[item.app];
	const name = whoFrom(item);
	if (icon && item.kind !== "message") return <Box aria-hidden sx={{ flexShrink: 0 }}><AppIcon src={icon} size={size} /></Box>;
	const badge = Math.round(size * 0.52);
	return <Box aria-hidden sx={{ position: "relative", flexShrink: 0, width: size, height: size }}>
		<Initial name={name} size={size} />
		{icon && <Box sx={{ position: "absolute", right: -badge * 0.18, bottom: -badge * 0.18, p: "2px", borderRadius: "28%", bgcolor: "background.paper" }}><AppIcon src={icon} size={badge} /></Box>}
	</Box>;
}

/** Where it came from: the app, and the group chat when the sender is one of several people. */
const subtitle = (n: StoredNotification) => [n.appName, n.conversation && n.conversation !== whoFrom(n) ? n.conversation : null, timeAgo(n.time)].filter(Boolean).join(" · ");

/** The newest messages since the driver last replied, or the notification's text. */
function Body({ item, lines }: { item: StoredNotification; lines: number }) {
	const fresh = unreadMessages(item);
	const sender = whoFrom(item);
	const shown = fresh.length > 1 ? fresh.slice(-3) : [];
	if (!shown.length) return item.text ? <Typography sx={{ fontSize: 26, display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>{item.text}</Typography> : null;
	return <Box sx={{ display: "grid", gap: 0.25 }}>
		{shown.map((message, index) => <Typography key={index} sx={{ fontSize: 24, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>
			{message.from && message.from !== sender && <Box component="span" sx={{ fontWeight: 700 }}>{message.from}: </Box>}{message.text}
		</Typography>)}
	</Box>;
}

/** The ready-made replies, and how sending one went. Replaces the card's buttons while it is up. */
function ReplyPicker({ item, onCancel }: { item: StoredNotification; onCancel: () => void }) {
	const phone = usePhoneLink();
	const reply = phone.reply?.key === item.key ? phone.reply : null;
	if (reply) {
		const tone = reply.status === "failed" ? "error.main" : reply.status === "sent" ? "success.main" : "text.secondary";
		return <Box role="status" sx={{ display: "flex", alignItems: "center", gap: 1.5, minHeight: 96, px: 1 }}>
			{reply.status === "sent" ? <CheckCircleRounded sx={{ fontSize: 44, color: tone }} /> : reply.status === "failed" ? <ErrorOutlineRounded sx={{ fontSize: 44, color: tone }} /> : null}
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography sx={{ fontSize: 26, fontWeight: 700, color: tone }}>{reply.status === "sending" ? "Sending…" : reply.status === "sent" ? `Sent to ${whoFrom(item)}` : "Not sent"}</Typography>
				<Typography noWrap sx={{ fontSize: 22, color: "text.secondary" }}>{reply.status === "failed" ? "The phone could not send it. Reply on the phone when you have stopped." : `"${reply.text}"`}</Typography>
			</Box>
			{reply.status === "failed" && <DriveButton color="inherit" variant="outlined" onClick={() => { phone.clearReply(); onCancel(); }} sx={{ minHeight: 88, px: 3 }}>OK</DriveButton>}
		</Box>;
	}
	return <Box role="group" aria-label={`Reply to ${whoFrom(item)}`} sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
		{QUICK_REPLIES.map((text) => <DriveButton key={text} color="inherit" variant="outlined" onClick={() => phone.sendReply(item.key, text)} sx={{ minHeight: 88, fontSize: 24, px: 1.5, justifyContent: "flex-start", textAlign: "left" }}>{text}</DriveButton>)}
		<DriveButton color="inherit" onClick={onCancel} sx={{ minHeight: 88, fontSize: 24, color: "text.secondary" }}>Cancel</DriveButton>
	</Box>;
}

interface CardProps {
	/** The car is moving: show who it is from, never what it says (as Android Auto and CarPlay do). Read aloud still works. */
	quiet?: boolean;
	/** Speaks the text. */
	onRead: (text: string) => void;
	onOpenList: () => void;
}

/**
 * A new notification, waiting above the music for the driver: one tap to hear it, one more to reply. It stays until the
 * driver deals with it, or puts it away for later (or 45 s pass), so a glance away does not lose it.
 */
export function MessageCard({ quiet = false, onRead, onOpenList }: CardProps) {
	const phone = usePhoneLink();
	const item = phone.card;
	const [heard, setHeard] = useState(false);
	useEffect(() => { setHeard(false); }, [item?.key]);
	// Opening the list (or anything else that takes the card off the screen) gives up choosing.
	useEffect(() => phone.stopReplying, []);
	const sending = !!item && phone.reply?.key === item.key;
	const busy = !!item && (sending || phone.replyingTo === item.key);
	// Untouched, the card puts itself away. Not while a reply is being sent; forgotten replies do time out, as they hold back newer messages.
	useEffect(() => {
		if (!item || sending) return;
		const timer = setTimeout(phone.closeCard, CARD_MS);
		return () => clearTimeout(timer);
	}, [item?.key, item?.time, busy, sending, heard]);
	// Made as it arrives, so a tap on Read aloud is answered at once.
	const spoken = item ? spokenNotification(item) : "";
	useEffect(() => { if (spoken) naturalVoice.prepareAll([spoken], 3); }, [spoken]);
	if (!phone.available || !item) return null;
	const showText = phone.settings.showText && !quiet;
	const read = (text: string) => { onRead(text); phone.heard(item.key); setHeard(true); };
	return <Box role="region" aria-label={`New ${item.kind === "message" ? "message" : "notification"} from ${whoFrom(item)}`} data-map-obstruction sx={(theme: Theme) => ({ mx: 2, mb: 1.5, p: 2, display: "grid", gap: 1.5, bgcolor: alpha(theme.palette.background.paper, 0.97), border: "2px solid", borderColor: "primary.main", borderRadius: 3, boxShadow: 8 })}>
		<Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
			<Avatar item={item} />
			<DriveButton color="inherit" aria-label={`Open all notifications`} onClick={() => { phone.closeCard(); onOpenList(); }} sx={{ flex: 1, minWidth: 0, minHeight: 72, p: 0.5, justifyContent: "flex-start", textAlign: "left" }}>
				<Box sx={{ minWidth: 0, width: "100%" }}>
					<Typography noWrap sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.2 }}>{whoFrom(item)}</Typography>
					<Typography noWrap sx={{ fontSize: 21, color: "text.secondary" }}>{subtitle(item)}{phone.waiting > 0 ? ` · ${phone.waiting} more` : ""}</Typography>
				</Box>
			</DriveButton>
			<DriveButton color="inherit" aria-label={heard ? "Done" : "Later"} onClick={phone.closeCard} sx={{ minWidth: 0, flex: "0 0 auto", minHeight: 72, px: 2, fontSize: 24, color: "text.secondary" }}>{heard ? "Done" : <><CloseRounded sx={{ mr: 0.5 }} />Later</>}</DriveButton>
		</Box>
		{showText && !busy && <Body item={item} lines={3} />}
		{quiet && !busy && <Typography sx={{ fontSize: 22, color: "text.secondary" }}>Text hidden while driving</Typography>}
		{busy ? <ReplyPicker item={item} onCancel={() => { phone.clearReply(); phone.stopReplying(); }} />
			: <Box sx={{ display: "grid", gridTemplateColumns: item.canReply ? "repeat(2, minmax(0, 1fr))" : "minmax(0, 1fr)", gap: 1 }}>
				<ReadAloudButton text={spoken} label={heard ? "Read again" : "Read aloud"} onRead={read} height={96} fontSize={28} />
				{item.canReply && <DriveButton color="inherit" variant="outlined" onClick={() => phone.startReplying(item.key)} sx={{ minHeight: 96, fontSize: 28, gap: 1 }}><ReplyRounded />Reply</DriveButton>}
			</Box>}
	</Box>;
}

/** The way into the list, in the row of map buttons, with the number not yet seen. */
export function MessagesButton({ open, onClick }: { open: boolean; onClick: () => void }) {
	const phone = usePhoneLink();
	if (!phone.visible) return null;
	const count = phone.unread > 9 ? "9+" : String(phone.unread);
	return <DriveButton className="map-action" color="inherit" aria-expanded={open} variant={open ? "contained" : "text"}
		aria-label={`Phone notifications${phone.unread ? `, ${phone.unread} new` : ""}${phone.connection.connected ? "" : ", phone not connected"}`}
		onClick={onClick} sx={{ position: "relative", color: phone.connection.connected ? undefined : "text.disabled" }}>
		<ChatRounded />
		{phone.unread > 0 && <Box aria-hidden sx={{ position: "absolute", top: 6, right: 6, minWidth: 34, height: 34, px: 0.75, borderRadius: 17, bgcolor: "error.main", color: "error.contrastText", fontSize: 20, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{count}</Box>}
	</DriveButton>;
}

function Row({ item, quiet, onRead }: { item: StoredNotification; quiet: boolean; onRead: (text: string) => void }) {
	const phone = usePhoneLink();
	const [open, setOpen] = useState(false);
	const [replying, setReplying] = useState(false);
	const toggle = () => { if (!open && !quiet) phone.heard(item.key); setOpen(!open); setReplying(false); };
	const preview = item.messages[item.messages.length - 1]?.me ? `You: ${item.text}` : item.text;
	return <Box sx={{ borderTop: "1px solid", borderColor: "divider", bgcolor: item.read ? undefined : (theme: Theme) => alpha(theme.palette.primary.main, 0.08) }}>
		<DriveButton color="inherit" aria-expanded={open} aria-label={`${whoFrom(item)}, ${item.appName}${item.read ? "" : ", new"}. ${open ? "Show less" : "Show more"}`} onClick={toggle} sx={{ width: "100%", minHeight: 104, px: 2, py: 1.25, gap: 1.5, justifyContent: "flex-start", textAlign: "left", borderRadius: 0 }}>
			<Avatar item={item} size={56} />
			<Box sx={{ minWidth: 0, flex: 1 }}>
				<Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
					<Typography noWrap sx={{ flex: 1, fontSize: 27, fontWeight: item.read ? 600 : 800 }}>{whoFrom(item)}</Typography>
					<Typography sx={{ flexShrink: 0, fontSize: 20, color: "text.secondary" }}>{timeAgo(item.time)}</Typography>
				</Box>
				<Typography noWrap sx={{ fontSize: 20, color: "text.secondary" }}>{subtitle(item).replace(/ · [^·]+$/, "")}</Typography>
				{!open && (quiet ? item.text && <Typography noWrap sx={{ fontSize: 21, color: "text.secondary", fontStyle: "italic" }}>Text hidden while driving</Typography>
					: item.text && <Typography noWrap sx={{ fontSize: 23, color: item.read ? "text.secondary" : "text.primary" }}>{preview}</Typography>)}
			</Box>
		</DriveButton>
		{open && <Box sx={{ px: 2, pb: 2, display: "grid", gap: 1.5 }}>
			{!quiet && (item.messages.length > 0
				? <Box sx={{ display: "grid", gap: 0.75 }}>{item.messages.map((message, index) => <Box key={index} sx={{ justifySelf: message.me ? "end" : "start", maxWidth: "85%", px: 1.5, py: 0.75, borderRadius: 2, bgcolor: (theme: Theme) => message.me ? alpha(theme.palette.primary.main, 0.22) : alpha(theme.palette.text.primary, 0.08) }}>
					{!message.me && message.from && message.from !== whoFrom(item) && <Typography sx={{ fontSize: 19, fontWeight: 700, color: "text.secondary" }}>{message.from}</Typography>}
					<Typography sx={{ fontSize: 24, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.text}</Typography>
				</Box>)}</Box>
				: item.text && <Typography sx={{ fontSize: 24, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.text}</Typography>)}
			{replying || phone.reply?.key === item.key
				? <ReplyPicker item={item} onCancel={() => setReplying(false)} />
				: <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${item.canReply ? 3 : 2}, minmax(0, 1fr))`, gap: 1 }}>
					<ReadAloudButton text={spokenNotification(item)} label="Read aloud" onRead={(text) => { onRead(text); phone.heard(item.key); }} height={88} fontSize={24} />
					{item.canReply && <DriveButton color="inherit" variant="outlined" onClick={() => setReplying(true)} sx={{ minHeight: 88, fontSize: 24, gap: 1 }}><ReplyRounded />Reply</DriveButton>}
					<DriveButton color="inherit" variant="outlined" onClick={() => phone.dismiss(item.key)} sx={{ minHeight: 88, fontSize: 24, gap: 1, color: "text.secondary" }}><CloseRounded />Dismiss</DriveButton>
				</Box>}
		</Box>}
	</Box>;
}

interface Props {
	open: boolean;
	onClose: () => void;
	/** The car is moving: the list shows who each is from, and reads them aloud, without the text. */
	quiet?: boolean;
	/** Reads text aloud. Only ever called when the driver taps Read. */
	onRead: (text: string) => void;
}

/** Everything from the phone, newest first. Tap one to see it in full, hear it, reply, or dismiss it on the phone too. */
export default function PhoneNotifications({ open, onClose, quiet = false, onRead }: Props) {
	const phone = usePhoneLink();
	// Heard ones are marked read on the phone once the driver has finished with the list (when it closes), not while it is open.
	const wasOpen = useRef(open);
	useEffect(() => { if (wasOpen.current && !open) phone.settleAll(); wasOpen.current = open; }, [open]);
	const place = usePhoneListPlace(open);
	if (!phone.available || !open) return null;
	return <Box role="region" aria-label="Phone notifications" data-map-obstruction style={place} sx={(theme: Theme) => ({ position: "fixed", zIndex: 40, display: "flex", flexDirection: "column", overflow: "hidden", bgcolor: alpha(theme.palette.background.paper, 0.98), border: "1px solid", borderColor: "divider", borderRadius: 3, boxShadow: 8 })}>
		<Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: 2.5, pr: 1, py: 1 }}>
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography sx={{ fontSize: 30, fontWeight: 800 }}>Notifications</Typography>
				<Typography noWrap sx={{ fontSize: 20, color: phone.connection.connected ? "text.secondary" : "warning.main" }}>{phone.connection.connected ? `From ${phone.connection.device ?? "your phone"}` : "Phone not connected. New ones arrive when it is back."}</Typography>
			</Box>
			{phone.items.length > 0 && <DriveButton color="inherit" onClick={phone.clearAll} sx={{ minHeight: 80, px: 2, fontSize: 22, gap: 1 }}><DeleteSweepRounded />Clear all</DriveButton>}
			<DriveButton color="inherit" aria-label="Close" onClick={onClose} sx={{ minWidth: 0, flex: "0 0 80px", minHeight: 80 }}><CloseRounded /></DriveButton>
		</Box>
		<Box sx={{ overflowY: "auto" }}>
			{phone.items.length === 0
				? <Typography sx={{ px: 2.5, py: 4, fontSize: 24, color: "text.secondary", borderTop: "1px solid", borderColor: "divider" }}>Nothing from your phone right now. New messages show up above the music as they arrive.</Typography>
				: phone.items.map((item) => <Row key={item.key} item={item} quiet={quiet} onRead={onRead} />)}
		</Box>
	</Box>;
}
