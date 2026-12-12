import { createMiddleware } from "hono/factory";
import { unpackEventFromToken, validateEvent } from "nostr-tools/nip98";
import type { Event } from "nostr-tools/pure";

export type Nip98Env = { Variables: { pubkey: string } };

export const nip98Auth = createMiddleware<Nip98Env>(async (c, next) => {
	const unauthorized = () => c.text("Unauthorized", 401, { "WWW-Authenticate": "Nostr" });
	const match = c.req.header("Authorization")?.match(/^Nostr +([^\s]+)$/i);
	if (!match) return unauthorized();

	let event: Event;
	try {
		event = await unpackEventFromToken(match[1]);
		await validateEvent(event, c.req.url, c.req.method);
	} catch {
		return unauthorized();
	}

	if (event.tags.find((tag) => tag[0] === "method")?.[1] !== c.req.method) return unauthorized();

	const body = await c.req.arrayBuffer();
	if (body.byteLength > 0) {
		const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", body)), (byte) =>
			byte.toString(16).padStart(2, "0"),
		).join("");
		if (event.tags.find((tag) => tag[0] === "payload")?.[1] !== hash) return unauthorized();
	}

	c.set("pubkey", event.pubkey);
	await next();
});
