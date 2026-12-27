/** A request to the relay carrying this phone's pairing code. */
export type Api = (path: string, init?: RequestInit) => Promise<Response>;

/** Whether the car has ended the pairing this request was made with. Its code will never work again. */
export async function endedPairing(response: Response): Promise<boolean> {
	if (response.status !== 410) return false;
	const reply = await response.clone().json().catch((): null => null) as { error?: string } | null;
	return reply?.error === "unpaired";
}
