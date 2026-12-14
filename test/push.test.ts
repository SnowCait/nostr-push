import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { encodeBase64Url } from "hono/utils/encode";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { VapidKeys } from "@block65/webcrypto-web-push";
import app from "../src/index";
import { sendPush } from "../src/push";
import { getSubscriptions, saveSubscription } from "../src/subscriptions";

const secret = generateSecretKey();
const pubkey = getPublicKey(secret);
const otherPubkey = getPublicKey(generateSecretKey());
const url = "https://example.com/subscriptions";
const origin = "https://client.example";
let p256dh: string;
let vapid: VapidKeys;
const auth = "AQEBAQEBAQEBAQEBAQEBAQ";

async function register(endpoint: string, padded: boolean) {
	const body = JSON.stringify({
		endpoint,
		keys: {
			p256dh: padded ? p256dh : p256dh.replace(/=+$/, ""),
			auth: padded ? auth + "==" : auth,
		},
	});
	const hash = new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)),
	);
	const payload = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
	const event = finalizeEvent(
		{
			kind: 27235,
			created_at: Math.round(Date.now() / 1000),
			content: "",
			tags: [
				["u", url],
				["method", "POST"],
				["payload", payload],
			],
		},
		secret,
	);
	return app.request(
		url,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: origin,
				Authorization: `Nostr ${btoa(JSON.stringify(event))}`,
			},
			body,
		},
		{ ...env, ALLOWED_ORIGIN: origin },
	);
}

describe("Web Push delivery", () => {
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
		const privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
		vapid = {
			subject: "mailto:push@example.com",
			publicKey: encodeBase64Url(
				(await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
			).replace(/=+$/, ""),
			privateKey: privateJwk.d,
		};
	});
	beforeEach(async () => {
		await env.DB.prepare("DELETE FROM subscriptions").run();
	});
	afterEach(() => vi.unstubAllGlobals());

	it("delivers subscriptions registered with padded and unpadded keys, without following redirects", async () => {
		const first = "https://fcm.googleapis.com/fcm/send/1";
		const second = "https://fcm.googleapis.com/fcm/send/2";
		expect((await register(first, true)).status).toBe(204);
		expect((await register(second, false)).status).toBe(204);
		await saveSubscription(env.DB, otherPubkey, {
			endpoint: "https://fcm.googleapis.com/other",
			p256dh,
			auth,
		});
		const fetchMock = vi.fn(
			async (_target: string, _init: RequestInit) => new Response(null, { status: 201 }),
		);
		vi.stubGlobal("fetch", fetchMock);
		expect(await sendPush(env.DB, pubkey, { data: { message: "hello" } }, vapid)).toEqual({
			delivered: 2,
			expired: 0,
			failed: 0,
		});
		expect(fetchMock.mock.calls.map(([target]) => target).sort()).toEqual([first, second].sort());
		for (const [, init] of fetchMock.mock.calls) {
			expect(init).toMatchObject({
				method: "post",
				redirect: "manual",
				headers: { "content-encoding": "aes128gcm" },
			});
			expect(init.body).toBeInstanceOf(Uint8Array);
		}
		expect(await getSubscriptions(env.DB, otherPubkey)).toHaveLength(1);
	});

	it("removes expired subscriptions, preserves other failures, and continues delivery", async () => {
		const statuses = [404, 410, 500, 302, 201];
		for (const status of statuses)
			await saveSubscription(env.DB, pubkey, {
				endpoint: `https://fcm.googleapis.com/${status}`,
				p256dh,
				auth,
			});
		await saveSubscription(env.DB, pubkey, {
			endpoint: "https://fcm.googleapis.com/0network",
			p256dh,
			auth,
		});
		await saveSubscription(env.DB, pubkey, {
			endpoint: "https://fcm.googleapis.com/1invalid",
			p256dh: "bad",
			auth,
		});
		await saveSubscription(env.DB, otherPubkey, {
			endpoint: "https://fcm.googleapis.com/404",
			p256dh,
			auth,
		});
		const canceled: string[] = [];
		const fetchMock = vi.fn(async (target: string) => {
			const code = target.split("/").at(-1);
			if (code === "0network") throw new Error("network error");
			return new Response(
				new ReadableStream({
					cancel() {
						canceled.push(code!);
						if (code === "404" || code === "201") throw new Error("cancel failed");
					},
				}),
				{ status: Number(code) },
			);
		});
		vi.stubGlobal("fetch", fetchMock);
		expect(await sendPush(env.DB, pubkey, { data: "hello" }, vapid)).toEqual({
			delivered: 1,
			expired: 2,
			failed: 4,
		});
		expect(fetchMock).toHaveBeenCalledTimes(6);
		expect(canceled.sort()).toEqual(["201", "302", "404", "410", "500"]);
		expect((await getSubscriptions(env.DB, pubkey)).map((item) => item.endpoint).sort()).toEqual(
			["201", "302", "500", "0network", "1invalid"]
				.map((id) => `https://fcm.googleapis.com/${id}`)
				.sort(),
		);
		expect(await getSubscriptions(env.DB, otherPubkey)).toHaveLength(1);
	});

	it("does not send when there are no subscriptions", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		expect(await sendPush(env.DB, pubkey, { data: "hello" }, vapid)).toEqual({
			delivered: 0,
			expired: 0,
			failed: 0,
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
