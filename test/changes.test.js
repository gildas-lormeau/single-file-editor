import { openArchive, saveArchive } from "../src/archive-editor.js";
import { openDocument, saveDocument } from "../src/editor.js";
import { createFixture, PNG, COMBINATIONS } from "./fixtures.js";

const encode = text => new TextEncoder().encode(text);

function check(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

async function apply(options, changes) {
	const root = archive => archive.rootPath;
	const archive = await openArchive(await createFixture(options), options);
	const result = await saveArchive(archive, changes(root(archive)));
	const saved = await openArchive(result.data, options);
	const read = async name => await saved.entries.find(entry => entry.name == saved.rootPath + name).getText();
	return { archive, saved, read, ...result };
}

Deno.test("files can be removed, replaced and added, whatever the options are", async context => {
	for (const options of COMBINATIONS) {
		await context.step(Object.keys(options).join(" ") || "zip", async () => {
			const { archive, saved, read } = await apply(options, root => ({
				removed: new Map([[root + "images/1.png", { width: 20, height: 10 }], [root + "fonts/3.woff2"]]),
				replaced: new Map([[root + "images/10.svg", { data: PNG, extension: "png" }]]),
				added: new Map([[root + "notes/report.md", encode("# report")]])
			}));
			const names = saved.entries.map(entry => entry.name.slice(saved.rootPath.length)).sort().join();
			check(names == "frames/0/images/0.png,frames/0/index.html,frames/0/manifest.json,images/10.png,index.html,manifest.json,notes/report.md,stylesheet_0.css", names);
			const page = await read("index.html");
			check(page.includes("<img id=i1 src=data:image/svg+xml,%3Csvg"), "removed image");
			check(page.includes("<img id=i10 src=images/10.png>") && page.includes("url(images/10.png)"), "renamed image");
			check(page.includes(">images/1.png is a name"), "the text of the page must not change");
			const stylesheet = await read("stylesheet_0.css");
			check(stylesheet.includes("src:url(data:,)") && !stylesheet.includes("images/1.png"), stylesheet);
			const manifest = JSON.parse(await read("manifest.json"));
			check(Object.keys(manifest.resources).join() == "stylesheet_0.css,frames/0/", JSON.stringify(manifest.resources));
			check(await read("notes/report.md") == "# report", "added file");
			["selfExtractingArchive", "extractDataFromPage", "insertMetaCSP", "password", "removeSavedDate", "disableCompression"].forEach(name =>
				check(Boolean(saved.options[name]) == Boolean(archive.options[name]), "option " + name));
			["embeddedImage", "embeddedPdf"].forEach(name =>
				check(String(saved.options[name]) == String(archive.options[name]), "face " + name));
		});
	}
});

Deno.test("a removed frame leaves with its files, and the image of the same name in a frame is not touched", async () => {
	const { saved, read } = await apply({ selfExtractingArchive: true }, () => ({ removed: new Map([["frames/0/index.html"]]) }));
	check(!saved.entries.some(entry => entry.name.startsWith("frames/")), "frame files");
	check(!("frames/0/" in JSON.parse(await read("manifest.json")).resources), "frame in the manifest");
	check((await read("index.html")).includes("<iframe id=f src=data:,>"), "frame reference");
});

Deno.test("an edited page is saved as it was typed", async () => {
	const { read } = await apply({ selfExtractingArchive: true, extractDataFromPage: true }, () => ({
		replaced: new Map([["index.html", { data: encode("<!DOCTYPE html><p>nouveau 日本</p><img src=images/10.svg>") }]])
	}));
	check(await read("index.html") == "<!DOCTYPE html><p>nouveau 日本</p><img src=images/10.svg>", "page");
});

Deno.test("adding a file whose name is already used as a reference in the page gives a warning", async () => {
	const { warnings } = await apply({}, () => ({ added: new Map([["is", encode("x")]]) }));
	check(warnings.length == 1 && warnings[0].code == "name-in-page", JSON.stringify(warnings));
});

Deno.test("a wrong password and a file that is not an archive are reported", async () => {
	const data = await createFixture({ selfExtractingArchive: true, password: "a" });
	for (const [content, options, code] of [[data, { password: "b" }, "invalid-password"], [data, {}, "invalid-password"], [encode("<html>hello</html>"), {}, "invalid-format"]]) {
		let error;
		try {
			await openArchive(content, options);
		} catch (openError) {
			error = openError;
		}
		check(error && error.code == code, "expected " + code + ", got " + (error && error.message));
	}
});

Deno.test("data URIs embedded in the files of an archive can be changed", async () => {
	const icon = "data:image/svg+xml,%3Csvg\\ a=\\'1\\'%3E%3Cg/%3E%3C/svg%3E";
	const gif = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
	const options = { selfExtractingArchive: true, extractDataFromPage: true, password: "s3cret" };
	const { data } = await apply(options, () => ({ replaced: new Map([
		["stylesheet_0.css", { data: encode(`.a{background:url(${icon})}.b{background:url(images/1.png)}.c{background:url(${gif})}`) }],
		["index.html", { data: encode(`<!DOCTYPE html><p>data/1.gif</p><img src=${gif}><img src=images/1.png>`) }]
	]) }));
	const archive = await openDocument(data, options);
	const embedded = archive.files.filter(({ isEmbedded }) => isEmbedded);
	check(embedded.map(({ name, count, containerNames }) => name + " " + count + " " + containerNames).join() == "data/2.gif 2 index.html,stylesheet_0.css,data/3.svg 1 stylesheet_0.css", JSON.stringify(embedded));
	const unchanged = await saveDocument(archive, {});
	check(unchanged.data.length == data.length, "unchanged size");
	const { data: savedData } = await saveDocument(archive, {
		removed: new Map([["images/1.png", { width: 1, height: 1 }]]),
		replaced: new Map([["data/2.gif", { data: PNG, extension: "png" }]])
	});
	const saved = await openDocument(savedData, options);
	const read = async name => await saved.entries.find(entry => entry.name == name).getText();
	const png = "data:image/png;base64," + btoa(String.fromCharCode(...PNG));
	check((await read("index.html")).startsWith(`<!DOCTYPE html><p>data/1.gif</p><img src=${png}><img src=data:image/svg+xml,%3Csvg`), await read("index.html"));
	const stylesheet = await read("stylesheet_0.css");
	check(stylesheet.startsWith(`.a{background:url(${icon})}`) && stylesheet.endsWith(`.c{background:url(${png})}`), stylesheet);
});
