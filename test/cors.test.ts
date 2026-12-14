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

	it.each([
		["/vapid-public-key", "GET", ""],
		["/subscriptions", "POST", "authorization,content-type"],
		["/subscriptions", "DELETE", "authorization,content-type"],
	] as const)(
		"rejects missing and mismatched origins for %s %s and its preflight",
		async (path, method, requestedHeaders) => {
			for (const header of [undefined, "https://evil.example"]) {
				for (const preflight of [false, true]) {
					const response = await app.request(
						path,
						{
							method: preflight ? "OPTIONS" : method,
							headers: {
								...(header ? { Origin: header } : {}),
								...(preflight ? { "Access-Control-Request-Method": method } : {}),
								...(preflight && requestedHeaders
									? { "Access-Control-Request-Headers": requestedHeaders }
									: {}),
							},
						},
						settings,
					);
					expect(response.status).toBe(403);
					expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
				}
			}
		},
	);

	it.each([
		["/vapid-public-key", "GET"],
		["/subscriptions", "POST"],
		["/subscriptions", "DELETE"],
	] as const)(
		"fails closed for %s %s when the configured origin is missing or a wildcard",
		async (path, method) => {
			for (const allowed of [undefined, "", "*"]) {
				const response = await app.request(
					path,
					{ method, headers: { Origin: origin } },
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
