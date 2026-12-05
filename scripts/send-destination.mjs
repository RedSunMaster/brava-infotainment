/** Stands in for the phone: node scripts/send-destination.mjs CODE "Name" LAT LNG */
const [code, name, lat, lng] = process.argv.slice(2);
if (!code || !name || !lat || !lng) { console.error('Usage: node scripts/send-destination.mjs CODE "Name" LAT LNG'); process.exit(1); }
const url = process.env.BRAVA_RELAY_URL || "http://127.0.0.1:8787";
const response = await fetch(`${url}/destination`, { method: "PUT", headers: { authorization: `Bearer ${code}` }, body: JSON.stringify({ name, lat: Number(lat), lng: Number(lng) }) });
console.log(response.status, await response.text());
