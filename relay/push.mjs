/**
 * Web push with nothing but WebCrypto: the message is encrypted to the phone's keys (RFC 8291, aes128gcm) and the request
 * signed with the relay's VAPID key (RFC 8292). Notifications are off unless VAPID_PUBLIC and VAPID_PRIVATE are set
 * (make a pair with: node relay/make-vapid.mjs).
 */
const encoder = new TextEncoder();
export const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...parts) => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) { out.set(part, at); at += part.length; }
	return out;
};

// Only the browsers' own push services, so a subscription cannot make the relay call anywhere else.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
export function readSubscription(body) {
	const { endpoint, keys } = body ?? {};
	try {
		const url = new URL(endpoint);
		if (url.protocol !== "https:" || !PUSH_HOSTS.test(url.hostname) || endpoint.length > 1000) return null;
		if (unb64(keys.p256dh).length !== 65 || unb64(keys.auth).length !== 16) return null;
		return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
	} catch { return null; }
}

async function hkdf(salt, ikm, info, length) {
	const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
	return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

export async function encrypt(subscription, text) {
	const theirs = unb64(subscription.keys.p256dh);
	const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
	const ours = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
	const their = await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
	const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: their }, pair.privateKey, 256));
	const ikm = await hkdf(unb64(subscription.keys.auth), shared, join(encoder.encode("WebPush: info\0"), theirs, ours), 32);
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
	const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);
	// 2 marks the last (and only) record.
	const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(encoder.encode(text), new Uint8Array([2]))));
	return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed);
}

async function authorization(env, endpoint, now) {
	const publicKey = unb64(env.VAPID_PUBLIC);
	const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: env.VAPID_PRIVATE, x: b64(publicKey.slice(1, 33)), y: b64(publicKey.slice(33)) }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
	const part = (value) => b64(encoder.encode(JSON.stringify(value)));
	const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: "https://brava.mcnut.net" })}`;
	const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(unsigned));
	return `vapid t=${unsigned}.${b64(signature)}, k=${env.VAPID_PUBLIC}`;
}

/** Sends one notification. Returns false only when the subscription is gone for good. */
export async function push(env, subscription, message, now) {
	const response = await (env.fetch ?? fetch)(subscription.endpoint, {
		method: "POST",
		headers: { authorization: await authorization(env, subscription.endpoint, now), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "3600" },
		body: await encrypt(subscription, JSON.stringify(message)),
	});
	return response.status !== 404 && response.status !== 410;
}
