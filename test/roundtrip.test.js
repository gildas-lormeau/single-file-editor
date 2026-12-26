import { openArchive, saveArchive } from "../src/archive-editor.js";
import { createFixture, COMBINATIONS } from "./fixtures.js";

const OPTION_NAMES = ["selfExtractingArchive", "extractDataFromPage", "preventAppendedData", "insertCanonicalLink", "insertMetaNoIndex", "insertMetaCSP", "password", "disableCompression", "removeSavedDate"];

Deno.test("an archive saved without any change is identical to the original", async context => {
	for (const options of COMBINATIONS) {
		await context.step(Object.keys(options).join(" ") || "zip", async () => {
			const original = await createFixture(options, new Date(2024, 4, 6, 7, 8, 10));
			const archive = await openArchive(original, options);
			if (options.selfExtractingArchive) {
				OPTION_NAMES.forEach(name => {
					if (Boolean(archive.options[name]) != Boolean(options[name])) {
						throw new Error("wrong option " + name + ": " + archive.options[name]);
					}
				});
			}
			["embeddedImage", "embeddedPdf"].forEach(name => {
				if (Boolean(archive.options[name]) != Boolean(options[name])) {
					throw new Error("wrong face " + name);
				}
			});
			const { data, warnings } = await saveArchive(archive);
			if (warnings.length) {
				throw new Error(JSON.stringify(warnings));
			}
			const offsets = data.length == original.length ? [...data.keys()].filter(index => data[index] != original[index]) : undefined;
			if (!offsets || offsets.length) {
				throw new Error("different bytes: " + original.length + " " + data.length + " " + (offsets ? offsets.slice(0, 10) + " count " + offsets.length : ""));
			}
		});
	}
});
