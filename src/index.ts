import { Hono } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { decodeBase64Url } from "hono/utils/encode";
import { validator } from "hono/validator";
import { nip98Auth, type Nip98Env } from "./nip98";
import { deriveVapidPublicKey, sendPush } from "./push";
import { deleteSubscription, saveSubscription } from "./subscriptions";

const app = new Hono<Nip98Env & { Bindings: Cloudflare.Env }>();

const allowedEndpoints = [
	"fcm.googleapis.com",
	"updates.push.services.mozilla.com",
	"(.+).push.apple.com",
	"(.+).notify.windows.com",
].map(
	(hostname) =>
		new URLPattern({ protocol: "https", hostname, port: "", username: "", password: "" }),
);

function validEndpoint(value: unknown): value is string {
	return (
		typeof value === "string" &&
		!value.includes("#") &&
		allowedEndpoints.some((pattern) => pattern.test(value))
	);
}

function decodeKey(value: string): Uint8Array | undefined {
	if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return;
	try {
		return decodeBase64Url(value);
	} catch {
		return;
	}
}

const requireOrigin = createMiddleware<Nip98Env & { Bindings: Cloudflare.Env }>(async (c, next) => {
	const allowed = c.env.ALLOWED_ORIGIN;
	if (!allowed || allowed === "*") return c.text("Internal Server Error", 500);
	if (c.req.header("Origin") !== allowed) return c.text("Forbidden", 403);
	await next();
});

app.use("/subscriptions", requireOrigin);
app.use("/vapid-public-key", requireOrigin);
app.use(
	"/subscriptions",
	cors({
		origin: (origin) => origin,
		allowMethods: ["POST", "DELETE"],
		allowHeaders: ["Authorization", "Content-Type"],
	}),
);
app.use("/vapid-public-key", cors({ origin: (origin) => origin, allowMethods: ["GET"] }));
app.use("/subscriptions", nip98Auth);
app.post(
	"/subscriptions",
	validator("json", async (value, c) => {
		if (
			!value ||
			typeof value !== "object" ||
			!validEndpoint(value.endpoint) ||
			!value.keys ||
			typeof value.keys !== "object"
		)
			return c.text("Bad Request", 400);
		const { p256dh, auth } = value.keys;
		if (typeof p256dh !== "string" || typeof auth !== "string") return c.text("Bad Request", 400);
		const key = decodeKey(p256dh);
		const secret = decodeKey(auth);
		if (!key || key.length !== 65 || key[0] !== 4 || !secret || secret.length !== 16)
			return c.text("Bad Request", 400);
		try {
			await crypto.subtle.importKey("raw", key, { name: "ECDH", namedCurve: "P-256" }, false, []);
		} catch {
			return c.text("Bad Request", 400);
		}
		return { endpoint: value.endpoint, p256dh, auth };
	}),
	async (c) => {
		await saveSubscription(c.env.DB, c.get("pubkey"), c.req.valid("json"));
		return c.body(null, 204);
	},
);
app.delete(
	"/subscriptions",
	validator("json", (value, c) => {
		if (!value || typeof value !== "object" || !validEndpoint(value.endpoint))
			return c.text("Bad Request", 400);
		return { endpoint: value.endpoint };
	}),
	async (c) => {
		await deleteSubscription(c.env.DB, c.get("pubkey"), c.req.valid("json").endpoint);
		return c.body(null, 204);
	},
);

app.get("/vapid-public-key", (c) => {
	try {
		return c.text(deriveVapidPublicKey(c.env.VAPID_PRIVATE_KEY));
	} catch {
		return c.text("Internal Server Error", 500);
	}
});

// RFC 8291 §4: 4096 bytes minus an 86-byte header, 1-byte delimiter, and 16-byte tag.
const MAX_PAYLOAD_BYTES = 3993;

app.post(
	"/push",
	(c, next) => {
		if (!c.env.API_TOKEN) return c.text("Internal Server Error", 500);
		return bearerAuth<Nip98Env & { Bindings: Cloudflare.Env }>({ token: c.env.API_TOKEN })(c, next);
	},
	validator("json", (value, c) => {
		if (
			!value ||
			typeof value !== "object" ||
			typeof value.pubkey !== "string" ||
			!/^[0-9a-f]{64}$/.test(value.pubkey) ||
			!value.payload ||
			typeof value.payload !== "object" ||
			Array.isArray(value.payload) ||
			new TextEncoder().encode(JSON.stringify(value.payload)).byteLength > MAX_PAYLOAD_BYTES ||
			(value.ttl !== undefined && (!Number.isSafeInteger(value.ttl) || value.ttl < 0))
		) {
			return c.text("Bad Request", 400);
		}
		return { pubkey: value.pubkey, payload: value.payload, ttl: value.ttl };
	}),
	async (c) => {
		const { VAPID_PRIVATE_KEY, VAPID_SUBJECT } = c.env;
		if (!VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return c.text("Internal Server Error", 500);
		const { pubkey, payload, ttl } = c.req.valid("json");
		try {
			const result = await sendPush(
				c.env.DB,
				pubkey,
				{ data: payload, ...(ttl === undefined ? {} : { options: { ttl } }) },
				{
					publicKey: deriveVapidPublicKey(VAPID_PRIVATE_KEY),
					privateKey: VAPID_PRIVATE_KEY,
					subject: VAPID_SUBJECT,
				},
			);
			return c.json(result);
		} catch {
			return c.text("Internal Server Error", 500);
		}
	},
);

export default app;
