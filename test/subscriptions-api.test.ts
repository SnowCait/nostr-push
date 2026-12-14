import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { encodeBase64Url } from "hono/utils/encode";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import app from "../src/index";
import { getSubscriptions } from "../src/subscriptions";

const url = "https://example.com/subscriptions";
const origin = "https://client.example";
const endpoint = "https://fcm.googleapis.com/fcm/send/123";
const alice = generateSecretKey();
const bob = generateSecretKey();
const alicePubkey = getPublicKey(alice);
const bobPubkey = getPublicKey(bob);
let p256dh: string;
let otherKey: string;
const auth = "AQEBAQEBAQEBAQEBAQEBAQ";
const otherAuth = "AgICAgICAgICAgICAgICAg";

async function signedRequest(
	method: "POST" | "DELETE",
	body: string,
	secret = alice,
	signedBody = body,
	requestOrigin = origin,
) {
	const hash = new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signedBody)),
	);
	const payload = Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join("");
	const event = finalizeEvent(
		{
			kind: 27235,
			created_at: Math.round(Date.now() / 1000),
			content: "",
			tags: [
				["u", url],
				["method", method],
				["payload", payload],
			],
		},
		secret,
	);
	return app.request(
		url,
		{
			method,
			headers: {
				"Content-Type": "application/json",
				Origin: requestOrigin,
				Authorization: `Nostr ${btoa(JSON.stringify(event))}`,
			},
			body,
		},
		{ ...env, ALLOWED_ORIGIN: origin },
	);
}

function subscription(target = endpoint) {
	return { endpoint: target, expirationTime: null, keys: { p256dh, auth } };
}

describe("subscription API", () => {
	beforeAll(async () => {
		await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
		const key1 = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
			"deriveBits",
		])) as CryptoKeyPair;
		const key2 = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
			"deriveBits",
		])) as CryptoKeyPair;
		p256dh = encodeBase64Url(
			(await crypto.subtle.exportKey("raw", key1.publicKey)) as ArrayBuffer,
		).replace(/=+$/, "");
		otherKey = encodeBase64Url(
			(await crypto.subtle.exportKey("raw", key2.publicKey)) as ArrayBuffer,
		).replace(/=+$/, "");
	});
	beforeEach(async () => {
		await env.DB.prepare("DELETE FROM subscriptions").run();
	});

	it("registers, updates, and deletes only the authenticated owner's subscription", async () => {
		const body = JSON.stringify({ ...subscription(), pubkey: bobPubkey, ignored: "value" });
		const registration = await signedRequest("POST", body);
		expect(registration.status).toBe(204);
		expect(registration.headers.get("Access-Control-Allow-Origin")).toBe(origin);
		expect((await signedRequest("POST", body, bob)).status).toBe(204);
		const updated = JSON.stringify({
			...subscription(),
			keys: { p256dh: otherKey, auth: otherAuth },
		});
		expect((await signedRequest("POST", updated)).status).toBe(204);
		expect(await getSubscriptions(env.DB, alicePubkey)).toEqual([
			{ endpoint, p256dh: otherKey, auth: otherAuth },
		]);
		expect(await getSubscriptions(env.DB, bobPubkey)).toEqual([{ endpoint, p256dh, auth }]);
		expect((await signedRequest("DELETE", JSON.stringify({ endpoint }))).status).toBe(204);
		expect(await getSubscriptions(env.DB, alicePubkey)).toEqual([]);
		expect(await getSubscriptions(env.DB, bobPubkey)).toEqual([{ endpoint, p256dh, auth }]);
		expect((await signedRequest("DELETE", JSON.stringify({ endpoint }))).status).toBe(204);
	});

	it("does not alter subscriptions when a signed request has a disallowed origin", async () => {
		const body = JSON.stringify(subscription());
		expect((await signedRequest("POST", body)).status).toBe(204);
		const changed = JSON.stringify(subscription("https://fcm.googleapis.com/fcm/send/other"));
		expect(
			(await signedRequest("POST", changed, alice, changed, "https://evil.example")).status,
		).toBe(403);
		const remove = JSON.stringify({ endpoint });
		expect(
			(await signedRequest("DELETE", remove, alice, remove, "https://evil.example")).status,
		).toBe(403);
		expect(await getSubscriptions(env.DB, alicePubkey)).toEqual([{ endpoint, p256dh, auth }]);
	});

	it.each(["POST", "DELETE"] as const)(
		"requires authentication and a hash of the actual %s body",
		async (method) => {
			const body = JSON.stringify(subscription());
			if (method === "DELETE") {
				expect((await signedRequest("POST", body)).status).toBe(204);
			}
			const expected = method === "DELETE" ? [{ endpoint, p256dh, auth }] : [];
			const missingAuth = await app.request(
				url,
				{ method, headers: { "Content-Type": "application/json", Origin: origin }, body },
				{ ...env, ALLOWED_ORIGIN: origin },
			);
			expect(missingAuth.status).toBe(401);
			expect(missingAuth.headers.get("Access-Control-Allow-Origin")).toBe(origin);
			expect(missingAuth.headers.get("WWW-Authenticate")).toBe("Nostr");
			expect(await getSubscriptions(env.DB, alicePubkey)).toEqual(expected);
			const response = await signedRequest(method, body, alice, body + " ");
			expect(response.status).toBe(401);
			expect(response.headers.get("WWW-Authenticate")).toBe("Nostr");
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
			expect(await getSubscriptions(env.DB, alicePubkey)).toEqual(expected);
		},
	);

	it.each([
		"https://fcm.googleapis.com/x",
		"https://updates.push.services.mozilla.com/x",
		"https://web.push.apple.com/x",
		"https://a.b.push.apple.com/x",
		"https://a.notify.windows.com/x",
		"https://FCM.GOOGLEAPIS.COM:443/x",
	])("accepts a supported endpoint without rewriting it: %s", async (target) => {
		expect((await signedRequest("POST", JSON.stringify(subscription(target)))).status).toBe(204);
		expect((await getSubscriptions(env.DB, alicePubkey))[0].endpoint).toBe(target);
		expect((await signedRequest("DELETE", JSON.stringify({ endpoint: target }))).status).toBe(204);
	});

	it.each([
		"http://fcm.googleapis.com/x",
		"https://fcm.googleapis.com:444/x",
		"https://user:pass@fcm.googleapis.com/x",
		"https://fcm.googleapis.com/x#fragment",
		"https://fcm.googleapis.com/x#",
		"https://fcm.googleapis.com.evil.test/x",
		"https://evilpush.apple.com/x",
		"https://push.apple.com/x",
		"https://.push.apple.com/x",
		"https://notify.windows.com/x",
		"https://evil.test/x",
		"not a url",
	])("rejects an unsafe endpoint for registration and deletion: %s", async (target) => {
		await signedRequest("POST", JSON.stringify(subscription()));
		expect((await signedRequest("POST", JSON.stringify(subscription(target)))).status).toBe(400);
		expect((await signedRequest("DELETE", JSON.stringify({ endpoint: target }))).status).toBe(400);
		expect(await getSubscriptions(env.DB, alicePubkey)).toEqual([{ endpoint, p256dh, auth }]);
	});

	it.each([
		"{",
		"null",
		"[]",
		"{}",
		JSON.stringify({ endpoint: 1 }),
		JSON.stringify({ endpoint, keys: null }),
		JSON.stringify({ endpoint, keys: { p256dh: 1, auth: 2 } }),
	])("rejects malformed or incomplete JSON without changing data: %s", async (body) => {
		await signedRequest("POST", JSON.stringify(subscription()));
		expect((await signedRequest("POST", body)).status).toBe(400);
		expect(await getSubscriptions(env.DB, alicePubkey)).toEqual([{ endpoint, p256dh, auth }]);
	});

	it.each(["{", "{}", '{"endpoint":4}'])("rejects invalid deletion body: %s", async (body) => {
		await signedRequest("POST", JSON.stringify(subscription()));
		expect((await signedRequest("DELETE", body)).status).toBe(400);
		expect(await getSubscriptions(env.DB, alicePubkey)).toEqual([{ endpoint, p256dh, auth }]);
	});

	it("rejects malformed or invalid encryption keys", async () => {
		await signedRequest("POST", JSON.stringify(subscription()));
		const cases = [
			{ p256dh: "bad+key", auth },
			{ p256dh: encodeBase64Url(new Uint8Array(64).buffer).replace(/=+$/, ""), auth },
			{ p256dh: encodeBase64Url(new Uint8Array(65).buffer).replace(/=+$/, ""), auth },
			{ p256dh: encodeBase64Url(new Uint8Array(65).fill(4).buffer).replace(/=+$/, ""), auth },
			{ p256dh, auth: "bad/secret" },
			{ p256dh, auth: "AQ" },
		];
		for (const keys of cases) {
			expect((await signedRequest("POST", JSON.stringify({ endpoint, keys }))).status).toBe(400);
			expect(await getSubscriptions(env.DB, alicePubkey)).toEqual([{ endpoint, p256dh, auth }]);
		}
	});
});
