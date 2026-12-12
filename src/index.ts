import { Hono } from "hono";
import { validator } from "hono/validator";
import { nip98Auth, type Nip98Env } from "./nip98";
import { deleteSubscription, saveSubscription } from "./subscriptions";

const app = new Hono<Nip98Env & { Bindings: Cloudflare.Env }>();

function validEndpoint(value: unknown): value is string {
	if (typeof value !== "string") return false;
	try {
		const url = new URL(value);
		const hostname = url.hostname;
		return (
			url.protocol === "https:" &&
			url.port === "" &&
			!url.username &&
			!url.password &&
			!url.href.includes("#") &&
			(hostname === "fcm.googleapis.com" ||
				hostname === "updates.push.services.mozilla.com" ||
				(hostname.length > ".push.apple.com".length && hostname.endsWith(".push.apple.com")) ||
				(hostname.length > ".notify.windows.com".length &&
					hostname.endsWith(".notify.windows.com")))
		);
	} catch {
		return false;
	}
}

function decodeBase64Url(value: unknown): Uint8Array | undefined {
	if (typeof value !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return;
	try {
		return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) =>
			char.charCodeAt(0),
		);
	} catch {
		return;
	}
}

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
		const key = decodeBase64Url(p256dh);
		const secret = decodeBase64Url(auth);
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

export default app;
