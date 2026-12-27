/** The page a passenger gets from the car's Passenger DJ code. The guest token is after the #, so it is not logged. */
export const DJ_PAGE = `<!doctype html>
<html lang="en-NZ">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b0805">
<title>Brava DJ</title>
<style>
	body { font-family: system-ui, sans-serif; background: #0b0805; color: #f4ede4; margin: 0 auto; max-width: 560px; padding: 24px 16px 48px; }
	h1 { margin: 0 0 4px; } h2 { font-size: 16px; margin: 28px 0 8px; color: #ffa032; }
	p, small { color: #b9aea0; } small { display: block; }
	form { display: flex; gap: 8px; margin-top: 16px; }
	input { flex: 1; min-width: 0; font-size: 18px; padding: 14px; border-radius: 12px; border: 1px solid #4a4038; background: #17120d; color: inherit; }
	button { font: inherit; font-weight: 700; padding: 12px 18px; border-radius: 12px; border: 0; background: #ffa032; color: #1a1005; }
	button:disabled { opacity: .5; }
	ul { list-style: none; padding: 0; margin: 0; }
	li { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid #2a231c; }
	li span { flex: 1; min-width: 0; }
</style>
</head>
<body>
<h1>Passenger DJ</h1>
<p id="now">Connecting to the car…</p>
<form id="search"><input id="q" type="search" placeholder="Find a song" aria-label="Find a song" enterkeyhint="search"><button>Search</button></form>
<p id="note" role="status"></p>
<ul id="results"></ul>
<h2>Added to the queue</h2>
<ul id="added"></ul>
<script>
(() => {
	const token = location.hash.slice(1);
	const $ = (id) => document.getElementById(id);
	const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
	const pending = new Map();
	let ended = false;
	const call = async (path, init) => {
		const response = await fetch(path, { ...init, headers: { authorization: "Bearer " + token } });
		const data = await response.json();
		if (response.status === 410 || response.status === 401) ended = true;
		if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
		return data;
	};
	const row = (name, artists, button) => {
		const li = document.createElement("li"), span = document.createElement("span"), small = document.createElement("small");
		span.textContent = name;
		small.textContent = artists;
		span.append(small);
		li.append(span);
		if (button) li.append(button);
		return li;
	};
	const ask = async (body, done) => {
		const id = newId();
		pending.set(id, { done, at: Date.now() });
		try { await call("/dj/guest", { method: "POST", body: JSON.stringify({ ...body, id }) }); }
		catch (error) { pending.delete(id); $("note").textContent = error.message || "That did not send."; done(null); }
	};
	$("search").addEventListener("submit", (event) => {
		event.preventDefault();
		const q = $("q").value.trim();
		if (!q) return;
		$("q").blur();
		$("note").textContent = "Searching…";
		$("results").replaceChildren();
		void ask({ type: "search", q }, (answer) => {
			if (!answer) return;
			$("note").textContent = answer.error || (answer.results.length ? "" : "Nothing found.");
			$("results").replaceChildren(...answer.results.map((song) => {
				const button = document.createElement("button");
				button.textContent = "Add";
				button.addEventListener("click", () => {
					button.disabled = true;
					button.textContent = "Adding…";
					void ask({ type: "add", uri: song.uri, name: song.name, artists: song.artists }, (result) => {
						button.textContent = result && !result.error ? "Added" : "Add";
						button.disabled = !!result && !result.error;
						$("note").textContent = result?.error || "";
					});
				});
				return row(song.name, song.artists, button);
			}));
		});
	});
	const poll = async () => {
		try {
			const state = await call("/dj/guest?ids=" + Array.from(pending.keys()).join(","));
			$("now").textContent = state.now ? "Playing " + state.now.title + " · " + state.now.artists : "Nothing is playing.";
			$("added").replaceChildren(...state.added.slice().reverse().map((song) => row(song.name, song.artists)));
			for (const [id, waiting] of pending) {
				if (state.answers[id]) { pending.delete(id); waiting.done(state.answers[id]); }
				else if (Date.now() - waiting.at > 30000) { pending.delete(id); $("note").textContent = "The car did not answer. Try again."; waiting.done(null); }
			}
		} catch (error) {
			$("now").textContent = ended ? "This session has ended." : error.status === 503 ? error.message : "Lost the connection. Trying again…";
		}
		if (ended) { $("search").hidden = true; $("results").replaceChildren(); $("note").textContent = ""; }
		else setTimeout(poll, pending.size ? 1500 : 5000);
	};
	void poll();
})();
</script>
</body>
</html>`;
