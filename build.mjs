import { build } from "esbuild";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

// "--dev" takes the working copy of single-file-core next to this folder instead of the released one
const isDev = process.argv.includes("--dev");
const core = join(import.meta.dirname, isDev ? "../single-file-core" : "node_modules/single-file-core");
const lib = join(import.meta.dirname, "lib");
const BANNER = "/* single-file-core, copyright Gildas Lormeau, GNU AGPL v3 or later. Holds zip.js (BSD-3-Clause) and fflate (MIT). Source: https://github.com/gildas-lormeau/single-file-core, licenses: ../THIRD-PARTY-LICENSES.txt */";

await build({
	stdin: {
		contents: "export * from './single-file-archive.js'; export { extract } from './processors/compression/compression-extract.js';",
		resolveDir: core
	},
	bundle: true,
	minify: true,
	outfile: join(lib, "core.js"),
	banner: { js: BANNER },
	platform: "neutral",
	format: "esm"
});
const { outputFiles } = await build({
	entryPoints: [join(core, "vendor/zip/zip.min.js")],
	bundle: true,
	minify: true,
	globalName: "zip",
	platform: "browser",
	format: "iife",
	write: false,
	outdir: lib
});
await writeFile(join(lib, "zip-script.js"), BANNER + "\nexport default " + JSON.stringify(outputFiles[0].text) + ";\n");
