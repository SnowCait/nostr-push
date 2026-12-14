import { createECDH } from "node:crypto";
import { buildPushPayload, type PushMessage, type VapidKeys } from "@block65/webcrypto-web-push";
import { deleteSubscription, getSubscriptions } from "./subscriptions";

export function deriveVapidPublicKey(privateKey: string): string {
	const ecdh = createECDH("prime256v1");
	ecdh.setPrivateKey(privateKey, "base64url");
	return ecdh.getPublicKey("base64url");
}

export async function sendPush(
	db: D1Database,
	pubkey: string,
	message: PushMessage,
	vapid: VapidKeys,
) {
	const subscriptions = await getSubscriptions(db, pubkey);
	const result = { delivered: 0, expired: 0, failed: 0 };

	for (const subscription of subscriptions) {
		try {
			const payload = await buildPushPayload(
				message,
				{
					endpoint: subscription.endpoint,
					expirationTime: null,
					keys: { p256dh: subscription.p256dh, auth: subscription.auth },
				},
				vapid,
			);
			payload.headers.ttl = (message.options?.ttl ?? 86400).toString();
			const response = await fetch(subscription.endpoint, { ...payload, redirect: "manual" });
			try {
				await response.body?.cancel();
			} catch {
				// The HTTP status still determines the delivery result.
			}
			if (response.ok) {
				result.delivered++;
			} else if (response.status === 404 || response.status === 410) {
				await deleteSubscription(db, pubkey, subscription.endpoint);
				result.expired++;
			} else {
				result.failed++;
			}
		} catch {
			result.failed++;
		}
	}

	return result;
}
