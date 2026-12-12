export type Subscription = {
	endpoint: string;
	p256dh: string;
	auth: string;
};

export async function saveSubscription(db: D1Database, pubkey: string, subscription: Subscription) {
	await db
		.prepare(`
		INSERT INTO subscriptions (pubkey, endpoint, p256dh, auth)
		VALUES (unhex(?), ?, ?, ?)
		ON CONFLICT (pubkey, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth
	`)
		.bind(pubkey, subscription.endpoint, subscription.p256dh, subscription.auth)
		.run();
}

export async function deleteSubscription(db: D1Database, pubkey: string, endpoint: string) {
	await db
		.prepare("DELETE FROM subscriptions WHERE pubkey = unhex(?) AND endpoint = ?")
		.bind(pubkey, endpoint)
		.run();
}

export async function getSubscriptions(db: D1Database, pubkey: string): Promise<Subscription[]> {
	const { results } = await db
		.prepare("SELECT endpoint, p256dh, auth FROM subscriptions WHERE pubkey = unhex(?)")
		.bind(pubkey)
		.all<Subscription>();
	return results;
}
