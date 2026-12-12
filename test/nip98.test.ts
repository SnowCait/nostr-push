import { Hono } from "hono";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test";
import { nip98Auth, type Nip98Env } from "../src/nip98";

const url = "https://example.com/subscriptions?client=1";
const secret = generateSecretKey();
const now = 1_800_000_000;
const app = new Hono<Nip98Env>();
app.use("*", nip98Auth);
app.all("*", async (c) => c.json({ pubkey: c.get("pubkey"), body: await c.req.text() }));

function signedEvent(
	options: {
		url?: string;
		method?: string;
		createdAt?: number;
		kind?: number;
		payload?: string;
		content?: string;
	} = {},
) {
	return finalizeEvent(
		{
			kind: options.kind ?? 27235,
			created_at: options.createdAt ?? now,
			content: options.content ?? "",
			tags: [
				["u", options.url ?? url],
				["method", options.method ?? "POST"],
				...(options.payload === undefined ? [] : [["payload", options.payload]]),
			],
		},
		secret,
	);
}

function token(event: object, scheme = "Nostr") {
	return `${scheme} ${btoa(JSON.stringify(event))}`;
}

async function digest(body: string) {
	return Array.from(
		new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))),
		(byte) => byte.toString(16).padStart(2, "0"),
	).join("");
}

function request(
	authorization?: string,
	options: { url?: string; method?: string; body?: string } = {},
) {
	return app.request(options.url ?? url, {
		method: options.method ?? "POST",
		headers: authorization ? { Authorization: authorization } : {},
		body: options.body,
	});
}

async function unauthorized(response: Response) {
	expect(response.status).toBe(401);
	expect(response.headers.get("WWW-Authenticate")).toBe("Nostr");
}

describe("NIP-98 authentication", () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(now * 1000));
	afterEach(() => vi.setSystemTime(new Date(now * 1000)));
	afterAll(() => vi.useRealTimers());

	it.each(["Nostr", "nostr", "NOSTR", "NoStR"])(
		"authenticates the %s scheme and exposes the public key",
		async (scheme) => {
			const event = signedEvent({ content: "non-empty" });
			const response = await request(token(event, scheme));
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ pubkey: event.pubkey, body: "" });
		},
	);

	it.each([undefined, "Bearer abc", "Nostr !!!", "Nostr e30="])(
		"rejects missing or malformed credentials: %s",
		async (header) => {
			await unauthorized(await request(header));
		},
	);

	it.each(["id", "sig"] as const)("rejects an invalid event %s", async (field) => {
		const event = signedEvent();
		event[field] = "0".repeat(field === "id" ? 64 : 128);
		await unauthorized(await request(token(event)));
	});

	it.each([
		{ kind: 1 },
		{ createdAt: now - 60 },
		{ createdAt: now + 60 },
		{ url: "https://example.com/subscriptions" },
		{ url: "https://example.com/subscriptions?client=2" },
		{ method: "DELETE" },
		{ method: "post" },
	])("rejects invalid event metadata %o", async (options) => {
		await unauthorized(await request(token(signedEvent(options))));
	});

	it("accepts a correct hash of the original bytes and preserves the body", async () => {
		const body = '{ "message": "hello" }';
		const event = signedEvent({ payload: await digest(body) });
		const response = await request(token(event), { body });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ pubkey: event.pubkey, body });
	});

	it("rejects a missing payload tag for a non-empty body", async () => {
		await unauthorized(await request(token(signedEvent()), { body: "hello" }));
	});

	it("rejects body changes even when JSON values are equivalent", async () => {
		const event = signedEvent({ payload: await digest('{"a":1}') });
		await unauthorized(await request(token(event), { body: '{ "a": 1 }' }));
	});

	it("requires and validates a payload hash for an empty JSON object", async () => {
		await unauthorized(await request(token(signedEvent()), { body: "{}" }));
		const response = await request(token(signedEvent({ payload: await digest("{}") })), {
			body: "{}",
		});
		expect(response.status).toBe(200);
	});

	it("rejects a validly signed event with a mismatched payload", async () => {
		await unauthorized(
			await request(token(signedEvent({ payload: await digest("other") })), { body: "body" }),
		);
	});

	it("does not turn downstream errors into authentication failures", async () => {
		const errorApp = new Hono<Nip98Env>();
		errorApp.use("*", nip98Auth);
		errorApp.onError(() => new Response("downstream", { status: 503 }));
		errorApp.post("*", () => {
			throw new Error("failure");
		});
		const response = await errorApp.request(url, {
			method: "POST",
			headers: { Authorization: token(signedEvent()) },
		});
		expect(response.status).toBe(503);
		expect(response.headers.get("WWW-Authenticate")).toBeNull();
	});
});
