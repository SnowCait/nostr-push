import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflare()],
	server: { cors: false },
	fmt: { useTabs: true, ignorePatterns: ["ARCHITECTURE.md"] },
	lint: {
		options: { typeAware: true, typeCheck: true },
	},
});
