import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { deleteSubscription, getSubscriptions, saveSubscription } from "../src/subscriptions";

declare global {
	namespace Cloudflare {
		interface Env {
			TEST_MIGRATIONS: D1Migration[];
		}
	}
}

const alice = "ab".repeat(32);
const bob = "cd".repeat(32);
const first = { endpoint: "https://push.example/first", p256dh: "key_1", auth: "auth_1" };
const second = { endpoint: "https://push.example/second", p256dh: "key_2", auth: "auth_2" };

describe("subscription storage", () => {
	beforeAll(async () => applyD1Migrations(env.DB, env.TEST_MIGRATIONS));
	beforeEach(async () => {
		await env.DB.prepare("DELETE FROM subscriptions").run();
	});

	it("stores a subscription with a 32-byte public key and retrieves it", async () => {
		await saveSubscription(env.DB, alice, first);
		expect(await getSubscriptions(env.DB, alice)).toEqual([first]);
		expect(
			await env.DB.prepare(
				"SELECT typeof(pubkey) AS type, length(pubkey) AS length FROM subscriptions",
			).first(),
		).toEqual({ type: "blob", length: 32 });
	});

	it("upserts keys without duplicating a subscription", async () => {
		await saveSubscription(env.DB, alice, first);
		await saveSubscription(env.DB, alice, first);
		const updated = { ...first, p256dh: "updated_key", auth: "updated_auth" };
		await saveSubscription(env.DB, alice, updated);
		expect(await getSubscriptions(env.DB, alice)).toEqual([updated]);
	});

	it("isolates subscriptions by public key and endpoint through updates and deletion", async () => {
		await saveSubscription(env.DB, alice, first);
		await saveSubscription(env.DB, alice, second);
		await saveSubscription(env.DB, bob, first);
		expect(await getSubscriptions(env.DB, alice)).toEqual(expect.arrayContaining([first, second]));
		expect(await getSubscriptions(env.DB, alice)).toHaveLength(2);
		const updated = { ...first, p256dh: "bob_key", auth: "bob_auth" };
		await saveSubscription(env.DB, bob, updated);
		expect(await getSubscriptions(env.DB, bob)).toEqual([updated]);
		expect(await getSubscriptions(env.DB, alice)).toEqual(expect.arrayContaining([first, second]));
		await deleteSubscription(env.DB, alice, first.endpoint);
		expect(await getSubscriptions(env.DB, alice)).toEqual([second]);
		expect(await getSubscriptions(env.DB, bob)).toEqual([updated]);
		await deleteSubscription(env.DB, bob, first.endpoint);
		expect(await getSubscriptions(env.DB, bob)).toEqual([]);
		expect(await getSubscriptions(env.DB, alice)).toEqual([second]);
	});

	it("allows deleting a missing subscription and returns no results", async () => {
		await deleteSubscription(env.DB, alice, first.endpoint);
		expect(await getSubscriptions(env.DB, alice)).toEqual([]);
	});
});
