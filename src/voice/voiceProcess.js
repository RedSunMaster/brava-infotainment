// The natural voice, run in a process of its own (see voiceMain.ts) so making speech never holds up the map or the GPS.
//
// This is Supertonic 3 by Supertone (weights under the OpenRAIL-M licence, method from its MIT sample code), run by ONNX
// Runtime directly on the processor: about five times as fast as the Kokoro model it replaced, which could not keep up with
// its own speech on a computer without a usable graphics chip.
//
// This file is not bundled. It is copied next to the app with the runtime (see forge.config.ts), as native code cannot be loaded from inside it.
//
// Messages in:  { type: "init", folder } | { type: "speak", id, text, voice }
// Messages out: { type: "ready" } | { type: "failed", error } | { type: "audio", id, samples, sampleRate } | { type: "error", id, error }

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const ort = require("onnxruntime-node");

/** Rounds of refining. More sound slightly cleaner, and each takes a fifth longer. */
const STEPS = 5;
const SPEED = 1.05;

/** Tidies text into what the model was trained on, and marks it as English. */
function clean(text) {
	let out = text.normalize("NFKD")
		.replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f/gu, "")
		.replace(/[\u2010-\u2015]/g, "-").replace(/[\u201c\u201d]/g, "\"").replace(/[\u2018\u2019\u00b4`]/g, "'")
		.replace(/[_[\]|/#\\\u2190-\u21ff]/g, " ").replace(/@/g, " at ")
		.replace(/\s+/g, " ").replace(/ (?=[,.!?;:'])/g, "").trim();
	if (!/[.!?;:,'")\]}]$/.test(out)) out += ".";
	return `<en>${out}</en>`;
}

const filled = (length, value) => new Float32Array(length).fill(value);
const tensor = (data, dims) => new ort.Tensor("float32", data, dims);

/** Standard normal random numbers, which the model shapes into speech. */
function noise(length) {
	const out = new Float32Array(length);
	for (let i = 0; i < length; i++) out[i] = Math.sqrt(-2 * Math.log(Math.random() || 1e-10)) * Math.cos(2 * Math.PI * Math.random());
	return out;
}

async function load(folder) {
	const json = (name) => JSON.parse(readFileSync(join(folder, name), "utf8"));
	const open = (name) => ort.InferenceSession.create(join(folder, name), {
		intraOpNumThreads: 2, interOpNumThreads: 1,
		// Without this the threads keep a core busy between steps, which the map needs.
		extra: { session: { intra_op: { allow_spinning: "0" } } },
	});
	const [duration, encoder, estimator, vocoder] = await Promise.all(["duration_predictor.onnx", "text_encoder.onnx", "vector_estimator.onnx", "vocoder.onnx"].map(open));
	const settings = json("tts.json"), letters = json("unicode_indexer.json");
	const voices = new Map();
	const styleOf = (voice) => {
		let style = voices.get(voice);
		if (!style) {
			const file = json(`${voice}.json`);
			const part = ({ data, dims }) => tensor(Float32Array.from(data.flat(Infinity)), dims);
			voices.set(voice, style = { speech: part(file.style_ttl), duration: part(file.style_dp) });
		}
		return style;
	};
	const sampleRate = settings.ae.sample_rate;
	const chunk = settings.ae.base_chunk_size * settings.ttl.chunk_compress_factor;
	const depth = settings.ttl.latent_dim * settings.ttl.chunk_compress_factor;

	return async function say(text, voice) {
		const style = styleOf(voice);
		// Letters the model does not know are left out rather than read as something else.
		const ids = Array.from(clean(text), (letter) => letters[letter.codePointAt(0)] ?? -1).filter((id) => id >= 0);
		const text_ids = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]);
		const text_mask = tensor(filled(ids.length, 1), [1, 1, ids.length]);
		const seconds = (await duration.run({ text_ids, style_dp: style.duration, text_mask })).duration.data[0] / SPEED;
		const { text_emb } = await encoder.run({ text_ids, style_ttl: style.speech, text_mask });
		const length = Math.max(1, Math.ceil(seconds * sampleRate / chunk));
		const dims = [1, depth, length];
		const latent_mask = tensor(filled(length, 1), [1, 1, length]);
		let latent = tensor(noise(depth * length), dims);
		for (let step = 0; step < STEPS; step++) {
			const refined = await estimator.run({ noisy_latent: latent, text_emb, style_ttl: style.speech, text_mask, latent_mask, total_step: tensor(filled(1, STEPS), [1]), current_step: tensor(filled(1, step), [1]) });
			latent = tensor(refined.denoised_latent.data, dims);
		}
		const { wav_tts } = await vocoder.run({ latent });
		return { samples: wav_tts.data.slice(0, Math.floor(seconds * sampleRate)), sampleRate };
	};
}

let ready = null;
const port = process.parentPort;
port.on("message", async ({ data }) => {
	const failure = (error) => String(error?.message ?? error);
	if (data.type === "init") {
		ready = load(data.folder);
		try {
			// The first clip is always the slowest, and proves the voice really works.
			await (await ready)("Ready.", data.voice);
			port.postMessage({ type: "ready" });
		} catch (error) { port.postMessage({ type: "failed", error: failure(error) }); }
	} else if (data.type === "speak") {
		try { port.postMessage({ type: "audio", id: data.id, ...await (await ready)(data.text, data.voice) }); } catch (error) { port.postMessage({ type: "error", id: data.id, error: failure(error) }); }
	}
});
