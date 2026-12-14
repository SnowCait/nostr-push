import { encodeBase64Url } from "hono/utils/encode";
import { expect, it } from "vite-plus/test";
import app from "../src/index";

const origin = "https://client.example";

it("returns the derived VAPID public key without authentication", async () => {
	const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
		"sign",
		"verify",
	])) as CryptoKeyPair;
	const privateKey = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
	const publicKey = encodeBase64Url(
		(await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
	).replace(/=+$/, "");
	const response = await app.request(
		"/vapid-public-key",
		{ headers: { Origin: origin } },
		{
			ALLOWED_ORIGIN: origin,
			VAPID_PRIVATE_KEY: privateKey.d,
		},
	);
	expect(response.status).toBe(200);
	expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
	expect(response.headers.get("content-type")).toMatch(/^text\/plain(?:;|$)/);
	expect(await response.text()).toBe(publicKey);
});

it.each([undefined, "", "AA"])(
	"returns 500 for a missing or unusable private key",
	async (privateKey) => {
		const response = await app.request(
			"/vapid-public-key",
			{ headers: { Origin: origin } },
			{
				ALLOWED_ORIGIN: origin,
				VAPID_PRIVATE_KEY: privateKey,
			},
		);
		expect(response.status).toBe(500);
	},
);
