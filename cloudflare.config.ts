import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "nostr-push",
		compatibilityDate: "2026-12-01",
		workersDev: false,
		previewUrls: false,
		entrypoint,
		env: {
			ALLOWED_ORIGIN: bindings.text(process.env.ALLOWED_ORIGIN ?? ""),
			API_TOKEN: bindings.secret(),
			VAPID_PRIVATE_KEY: bindings.secret(),
			VAPID_SUBJECT: bindings.secret(),
			DB: bindings.d1({
				name: "nostr-push",
				...(mode === "development" && { id: "00000000-0000-4000-8000-000000000002" }),
			}),
		},
	},
}));
