import { openDocument, saveDocument } from "../src/editor.js";
import { PNG } from "./fixtures.js";

// One file for each shape the bootstrap page had since May 2019. They were written by the code of
// the commit named in the file, SingleFileZ or single-file-core, with "/*zip*/" in place of the
// zip library to keep them small.
const DIRECTORY = new URL("./old-archives/", import.meta.url);
const FACES = { sfx: [], uni: [], zip: [], pw: [], pdf: ["embeddedPdf"], png: ["embeddedImage"], both: ["embeddedImage", "embeddedPdf"] };
const PASSWORD = "s3cret";

function check(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

Deno.test("the archives of the old versions keep their settings once edited", async context => {
	for (const { name } of [...Deno.readDirSync(DIRECTORY)].sort((left, right) => left.name.localeCompare(right.name))) {
		await context.step(name, async () => {
			const type = name.split(".")[1];
			const archive = await openDocument(Deno.readFileSync(new URL(name, DIRECTORY)), { password: PASSWORD });
			check(!archive.isPlainPage && !archive.isReadOnly, "the file is not recognized");
			const { options } = archive;
			check(Boolean(options.selfExtractingArchive) == (type != "zip"), "self-extracting");
			check(Boolean(options.extractDataFromPage) == (!["sfx", "zip"].includes(type) && !name.includes("2022")), "universal");
			["embeddedImage", "embeddedPdf"].forEach(face => check(Boolean(options[face]) == FACES[type].includes(face), face));
			check(!options.embeddedImage || String(options.embeddedImage) == String(PNG), "PNG image");
			check(!options.embeddedPdf || /^%PDF-1\.4[^]*%%EOF\n$/.test(new TextDecoder().decode(options.embeddedPdf)), "PDF document");
			options.insertTextBody = false;
			const { data, warnings } = await saveDocument(archive, { removed: new Map([["images/2.svg", { width: 4, height: 4 }]]) });
			check(!warnings.length, JSON.stringify(warnings));
			const saved = await openDocument(data, { password: PASSWORD });
			check(!saved.isReadOnly && saved.entries.length == archive.entries.length - 1, "files");
			check((await saved.entries.find(entry => entry.name == "index.html").getText()).includes("Bonjour été"), "page");
			const properties = type == "pw" ? ["title", "viewport"] : options.embeddedImage ? ["title", "viewport"] : ["title", "comment", "viewport"];
			properties.forEach(property => check((archive.pageData[property] || "") == (saved.pageData[property] || ""), property));
			["selfExtractingArchive", "extractDataFromPage", "insertCanonicalLink", "insertMetaNoIndex", "insertMetaCSP", "embeddedImage", "embeddedPdf", "url"].forEach(option =>
				check(String(options[option] || "") == String(saved.options[option] || ""), option));
		});
	}
});

Deno.test("an archive with an unknown part before or after the ZIP data is never saved", async () => {
	const data = new TextDecoder("x-user-defined").decode(Deno.readFileSync(new URL("core-20240411-08e5761.uni.bin", DIRECTORY)));
	const encode = text => Uint8Array.from(text, character => character.charCodeAt(0) & 0xff);
	const variants = {
		"in the head": data.replace("<title>", "<base x><title>"),
		"in the body": data.replace("<div id=sfz-error", "<p>hello</p><div id=sfz-error"),
		"at the end": data + "<p>hello</p>",
		"without a bootstrap": "<!DOCTYPE html><html><meta charset=utf-8><title>x</title><body><p>hello</p>" + data.slice(data.indexOf("PK\u0003\u0004"))
	};
	for (const [label, content] of Object.entries(variants)) {
		const archive = await openDocument(encode(content));
		let error;
		try {
			await saveDocument(archive, {});
		} catch (saveError) {
			error = saveError;
		}
		check(archive.isReadOnly && error && error.code == "unsupported-archive", label);
	}
});
