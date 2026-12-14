import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { encodeBase64Url } from "hono/utils/encode";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import app from "../src/index";
import { saveSubscription } from "../src/subscriptions";

const pubkey = "ab".repeat(32);
const endpoint = "https://fcm.googleapis.com/1";
const token = "test-delivery-token";
let p256dh: string;
let vapidPublicKey: string;
let settings: {
	DELIVERY_API_TOKEN: string;
	VAPID_PRIVATE_KEY: string;
	VAPID_SUBJECT: string;
};

function request(
	body: string,
	authorization: string | null = `Bearer ${token}`,
	overrides: Partial<typeof settings> = {},
) {
	return app.request(
		"https://example.com/push",
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				...(authorization === null ? {} : { Authorization: authorization }),
			},
			body,
		},
		{ ...env, ...settings, ...overrides },
	);
}

const valid = () => JSON.stringify({ pubkey, payload: { title: "hello" } });

describe("push API", () => {
	beforeAll(async () => {
		await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
		const client = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
			"deriveBits",
		])) as CryptoKeyPair;
		p256dh = encodeBase64Url(
			(await crypto.subtle.exportKey("raw", client.publicKey)) as ArrayBuffer,
		);
		const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
			"sign",
			"verify",
		])) as CryptoKeyPair;
		const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
		vapidPublicKey = encodeBase64Url(
			(await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
		).replace(/=+$/, "");
		settings = {
			DELIVERY_API_TOKEN: token,
			VAPID_PRIVATE_KEY: jwk.d!,
			VAPID_SUBJECT: "mailto:test@example.com",
		};
	});
	beforeEach(async () => {
		await env.DB.prepare("DELETE FROM subscriptions").run();
	});
	afterEach(() => vi.unstubAllGlobals());

	it.each([
		[undefined, "86400"],
		[7200, "7200"],
		[0, "0"],
	] as const)("delivers with TTL %s", async (ttl, expected) => {
		await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
		const fetchMock = vi.fn(
			async (_target: string, _init: RequestInit) => new Response(null, { status: 201 }),
		);
		vi.stubGlobal("fetch", fetchMock);
		const response = await request(
			JSON.stringify({
				pubkey,
				payload: { title: "hello" },
				...(ttl === undefined ? {} : { ttl }),
			}),
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ delivered: 1, expired: 0, failed: 0 });
		expect(fetchMock.mock.calls[0][1]).toMatchObject({
			headers: { ttl: expected },
			redirect: "manual",
		});
		expect(new Headers(fetchMock.mock.calls[0][1].headers).get("authorization")).toMatch(
			new RegExp(`^vapid t=[^,]+, k=${vapidPublicKey}$`),
		);
	});

	it.each([
		[null, 401],
		["Bearer wrong", 401],
		["Basic bad", 400],
		["Bearer bad!", 400],
	] as const)("rejects authorization %s", async (header, status) => {
		await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const response = await request(valid(), header);
		expect(response.status).toBe(status);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		"{",
		"null",
		"[]",
		"{}",
		JSON.stringify({ pubkey: "AB".repeat(32), payload: {} }),
		JSON.stringify({ pubkey: "ab", payload: {} }),
	])("rejects malformed input or an invalid public key %s", async (body) => {
		expect((await request(body)).status).toBe(400);
	});

	it.each([
		...([null, [], "text", 1, false] as const).map((payload) =>
			JSON.stringify({ pubkey, payload }),
		),
		...([null, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1"] as const).map((ttl) =>
			JSON.stringify({ pubkey, payload: {}, ttl }),
		),
	])("rejects invalid payloads or TTL values without sending: %s", async (body) => {
		await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		expect((await request(body)).status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("checks the serialized UTF-8 payload size even without subscriptions", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const payload = { text: "あ".repeat(1327) + "a" };
		expect(new TextEncoder().encode(JSON.stringify(payload)).byteLength).toBe(3993);
		const ok = await request(JSON.stringify({ pubkey, payload }));
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual({ delivered: 0, expired: 0, failed: 0 });
		expect(
			(await request(JSON.stringify({ pubkey, payload: { text: payload.text + "a" } }))).status,
		).toBe(400);
		await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
		expect(
			(await request(JSON.stringify({ pubkey, payload: { text: payload.text + "a" } }))).status,
		).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
		fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
		const delivered = await request(JSON.stringify({ pubkey, payload }));
		expect(delivered.status).toBe(200);
		expect(await delivered.json()).toEqual({ delivered: 1, expired: 0, failed: 0 });
	});

	it.each([
		["DELIVERY_API_TOKEN", ""],
		["DELIVERY_API_TOKEN", undefined],
		["VAPID_PRIVATE_KEY", ""],
		["VAPID_PRIVATE_KEY", undefined],
		["VAPID_SUBJECT", ""],
		["VAPID_SUBJECT", undefined],
	] as const)("fails before sending when %s is missing", async (name, value) => {
		await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		expect((await request(valid(), `Bearer ${token}`, { [name]: value })).status).toBe(500);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("returns 500 without sending when the VAPID private key cannot be used", async () => {
		await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const response = await request(valid(), `Bearer ${token}`, { VAPID_PRIVATE_KEY: "AA" });
		expect(response.status).toBe(500);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("returns 500 without sending when subscription lookup fails", async () => {
		await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		await env.DB.prepare("ALTER TABLE subscriptions RENAME TO unavailable_subscriptions").run();
		try {
			expect((await request(valid())).status).toBe(500);
			expect(fetchMock).not.toHaveBeenCalled();
		} finally {
			await env.DB.prepare("ALTER TABLE unavailable_subscriptions RENAME TO subscriptions").run();
		}
	});

	it.each([
		[201, 500, { delivered: 1, expired: 0, failed: 1 }],
		[201, 410, { delivered: 1, expired: 1, failed: 0 }],
		[500, 500, { delivered: 0, expired: 0, failed: 2 }],
	] as const)(
		"returns counts after partial or complete delivery failure",
		async (first, second, expected) => {
			await saveSubscription(env.DB, pubkey, { endpoint, p256dh, auth: "AQEBAQEBAQEBAQEBAQEBAQ" });
			await saveSubscription(env.DB, pubkey, {
				endpoint: "https://fcm.googleapis.com/2",
				p256dh,
				auth: "AQEBAQEBAQEBAQEBAQEBAQ",
			});
			const fetchMock = vi
				.fn()
				.mockResolvedValueOnce(new Response(null, { status: first }))
				.mockResolvedValueOnce(new Response(null, { status: second }));
			vi.stubGlobal("fetch", fetchMock);
			const response = await request(valid());
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(expected);
		},
	);
});
