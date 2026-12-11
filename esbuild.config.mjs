import esbuild from "esbuild";
import builtins from "builtin-modules";
import { readdirSync } from "fs";

const mode = process.argv[2];

if (mode === "test") {
	// Pure modules only: tests run in Node without Obsidian.
	await esbuild.build({
		entryPoints: readdirSync("test")
			.filter((f) => f.endsWith(".test.ts"))
			.map((f) => `test/${f}`),
		bundle: true,
		platform: "node",
		format: "esm",
		outdir: "build-test",
		outExtension: { ".js": ".mjs" },
		logLevel: "info"
	});
	process.exit(0);
}

const prod = mode === "production";
const context = await esbuild.context({
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtins],
	format: "cjs",
	target: "es2020",
	logLevel: "info",
	sourcemap: prod ? false : "inline",
	treeShaking: true,
	outfile: "main.js"
});
if (prod) {
	await context.rebuild();
	process.exit(0);
} else {
	await context.watch();
}
