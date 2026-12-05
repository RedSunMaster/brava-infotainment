/** A request to the relay carrying this phone's pairing code. */
export type Api = (path: string, init?: RequestInit) => Promise<Response>;
