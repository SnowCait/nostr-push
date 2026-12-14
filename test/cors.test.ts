import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import app from "../src/index";

const origin = "https://client.example";
const settings = { ...env, ALLOWED_ORIGIN: origin };

describe("browser origin and CORS", () => {
	it.each([
		["/vapid-public-key", "GET", ""],
		["/subscriptions", "POST", "authorization,content-type"],
		["/subscriptions", "DELETE", "authorization,content-type"],
	] as const)(
		"allows a preflight for %s %s without authentication",
		async (path, method, requestedHeaders) => {
			const response = await app.request(
				path,
				{
					method: "OPTIONS",
					headers: {
						Origin: origin,
						"Access-Control-Request-Method": method,
						...(requestedHeaders ? { "Access-Control-Request-Headers": requestedHeaders } : {}),
					},
				},
				settings,
			);
			expect(response.status).toBe(204);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
			expect(response.headers.get("Access-Control-Allow-Methods")?.split(",")).toContain(method);
			if (requestedHeaders)
				expect(
					response.headers.get("Access-Control-Allow-Headers")?.toLowerCase().split(","),
				).toEqual(["authorization", "content-type"]);
		},
	);

	it.each(["POST", "DELETE"])(
		"preserves CORS headers on %s authentication errors",
		async (method) => {
			const response = await app.request(
				"/subscriptions",
				{ method, headers: { Origin: origin } },
				settings,
			);
			expect(response.status).toBe(401);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
			expect(response.headers.get("WWW-Authenticate")).toBe("Nostr");
		},
	);

	it.each(["/vapid-public-key", "/subscriptions"])(
		"rejects missing and mismatched origins for %s",
		async (path) => {
			for (const header of [undefined, "https://evil.example"]) {
				for (const method of ["GET", "POST", "DELETE", "OPTIONS"]) {
					const response = await app.request(
						path,
						{ method, headers: header ? { Origin: header } : {} },
						settings,
					);
					expect(response.status).toBe(403);
					expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
				}
			}
		},
	);

	it.each([undefined, "", "*"])(
		"fails closed when the configured origin is missing or a wildcard",
		async (allowed) => {
			for (const path of ["/vapid-public-key", "/subscriptions"]) {
				const response = await app.request(
					path,
					{ headers: { Origin: origin } },
					{ ...settings, ALLOWED_ORIGIN: allowed },
				);
				expect(response.status).toBe(500);
			}
		},
	);

	it.each([undefined, "https://evil.example"])(
		"does not apply origin checks or CORS to delivery",
		async (header) => {
			const response = await app.request(
				"/push",
				{ method: "POST", headers: header ? { Origin: header } : {} },
				{ ...settings, API_TOKEN: "test-token" },
			);
			expect(response.status).toBe(401);
			expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
		},
	);
});
