/** Makes the key pair for notifications: node relay/make-vapid.mjs, then store both as Worker secrets. */
import { b64, unb64 } from "./push.mjs";

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const { d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
const publicKey = b64(await crypto.subtle.exportKey("raw", pair.publicKey));
if (unb64(publicKey).length !== 65) throw new Error("unexpected key");
console.log(`VAPID_PUBLIC=${publicKey}\nVAPID_PRIVATE=${d}`);
