import { createServer } from "node:http";
import { copyFile, readFile, readdir, mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, extname, dirname, basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import process from "node:process";
import playwright from "playwright";

const project = join(dirname(fileURLToPath(import.meta.url)), "..");
// a removed font, and a script of the page in the preview
const EXPECTED_MESSAGES = /font load failed|Blocked script execution in 'blob:/;
const PREVIEW_TIMEOUT = 15000;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const [engines = "chromium,firefox,webkit", ...realFiles] = process.argv.slice(2);
const directory = await mkdtemp(join(tmpdir(), "sfz-editor-"));
execFileSync("deno", ["run", "-A", "--no-check", join(project, "test/make-fixtures.mjs"), directory]);
const JPEG_NAME = join(directory, "new.svg");
await writeFile(JPEG_NAME, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"77\" height=\"33\"><rect width=\"77\" height=\"33\" fill=\"red\"/></svg>");
await writeFile(join(directory, "report.md"), "# report");
const PNG_URI = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
await writeFile(join(directory, "plain.html"), "<html><meta charset=utf-8><title>Été</title><style>h1{background:url(" + PNG_URI + ")}</style><h1>Bonjour</h1><img id=a src=" + PNG_URI + "><img id=b src='" + PNG_URI + "'><img id=c src=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='9' height='9'%3E%3Cpath/%3E%3C/svg%3E\"><script>document.documentElement.dataset.script = \"run\";</script></html>");
await writeFile(join(directory, "unknown.zip.html"), Buffer.concat([await readFile(join(directory, "universal.u.zip.html")), Buffer.from("<p>unknown</p>")]));
const server = createServer(async (request, response) => {
	try {
		const path = new URL(request.url, "http://localhost").pathname;
		const data = await readFile(path.startsWith("/saved/") ? join(directory, decodeURIComponent(path.slice(7))) : join(project, path == "/" ? "index.html" : path));
		response.writeHead(200, { "content-type": TYPES[extname(path)] || "text/html" }).end(data);
	} catch {
		response.writeHead(404).end();
	}
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const editorURL = "http://127.0.0.1:" + server.address().port + "/";
const results = await Promise.allSettled(engines.split(",").map(testEngine));
server.close();
results.forEach((result, index) => console.log(engines.split(",")[index], result.status == "fulfilled" ? "ok " + result.value : result.reason)); // eslint-disable-line no-console
process.exitCode = results.every(({ status }) => status == "fulfilled") ? 0 : 1;

async function testEngine(engine) {
	const output = join(directory, engine);
	await mkdir(output);
	const browser = await playwright[engine].launch();
	try {
		const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1100, height: 800 } });
		const page = await context.newPage();
		page.setDefaultTimeout(15000);
		const errors = [];
		page.on("pageerror", error => errors.push(error.message));
		page.on("console", message => message.type() == "error" && !EXPECTED_MESSAGES.test(message.text()) && errors.push(message.text()));

		for (const name of ["universal.u.zip.html", "faces.u.zip.html", "password.u.zip.html"]) {
			await page.goto(editorURL);
			await openFile(page, join(directory, name));
			if (name.startsWith("password")) {
				await page.fill("#password", "wrong");
				await page.keyboard.press("Enter");
				await page.waitForSelector("#password-error:visible");
				await page.fill("#password", "s3cret");
				await page.click("#password-dialog button.primary");
			}
			await page.waitForSelector("#archive:visible");
			await page.click("[title='Remove images/1.png']");
			await page.click("[title='Remove fonts/3.woff2']");
			await chooseFiles(page, "[title='Replace images/10.svg']", JPEG_NAME);
			await chooseFiles(page, "#add", join(directory, "report.md"));
			await page.click("[title='Edit index.html']");
			await page.waitForSelector("#text-dialog[open]");
			const text = await page.inputValue("#text");
			await page.fill("#text", text.replace("Bonjour", "Bonsoir"));
			await page.click("#text-apply");
			assert.equal(await page.textContent("#summary"), "5 changes");
			await page.click("#preview");
			await page.waitForSelector("#preview-dialog[open]");
			assert.deepEqual((await getPreviewState(page)).slice(0, 2), ["Bonsoir", "a"], name);
			await page.screenshot({ path: join(output, name + ".preview.png") });
			await page.click("#preview-close");
			await page.screenshot({ path: join(output, name + ".png"), fullPage: true });
			const path = await save(page, output);
			const viewer = await context.newPage();
			viewer.on("dialog", dialog => dialog.accept("s3cret"));
			await viewer.goto(pathToFileURL(path).href);
			await viewer.waitForFunction(() => document.querySelector("#i10") && document.querySelector("#i10").naturalWidth);
			const state = await viewer.evaluate(() => ({
				title: document.querySelector("h1").textContent,
				replaced: document.querySelector("#i10").naturalWidth,
				removed: document.querySelector("#i1").getBoundingClientRect().width,
				mode: document.compatMode,
				text: document.querySelector("#d").textContent.startsWith("images/1.png is a name"),
				frame: document.querySelector("#f").getAttribute("src").split(/[:;,]/)[0]
			}));
			assert.deepEqual(state, { title: "Bonsoir", replaced: 77, removed: 2, mode: name.startsWith("faces") ? state.mode : "CSS1Compat", text: true, frame: state.frame }, name);
			await viewer.close();
		}
		const oldArchives = join(project, "test/old-archives");
		for (const name of await readdir(oldArchives)) {
			await page.goto(editorURL);
			await openFile(page, join(oldArchives, name));
			if (name.includes(".pw.")) {
				await page.fill("#password", "s3cret");
				await page.click("#password-dialog button.primary");
			}
			await page.waitForSelector("#archive:visible");
			await page.click("[title='Edit index.html']");
			await page.waitForSelector("#text-dialog[open]");
			await page.fill("#text", (await page.inputValue("#text")).replace("Bonjour", "Bonsoir"));
			await page.click("#text-apply");
			const path = join(output, name.replace(/bin$/, "html"));
			await copyFile(await save(page, output), path);
			if (name.includes(".zip.")) {
				continue;
			}
			const viewer = await context.newPage();
			viewer.on("dialog", dialog => dialog.accept("s3cret"));
			for (const url of [editorURL + "saved/" + engine + "/" + encodeURIComponent(basename(path)), ...(/core.*\.(?:uni|pw|pdf|both|png)\./.test(name) ? [pathToFileURL(path).href] : [])]) {
				await viewer.goto(url);
				await viewer.waitForFunction(() => document.querySelector("#i") && document.querySelector("#i").naturalWidth && getComputedStyle(document.querySelector("h1")).color == "rgb(1, 2, 3)", undefined, { timeout: 10000 }).catch(() => assert.fail(name + " is not displayed: " + url));
				assert.equal(await viewer.evaluate(() => document.querySelector("h1").textContent), "Bonsoir été", name);
			}
			await viewer.close();
		}
		await page.goto(editorURL);
		await openFile(page, join(directory, "unknown.zip.html"));
		await page.waitForSelector("#message.error:visible");
		await page.click("[title='Remove images/1.png']");
		assert.deepEqual([await page.isDisabled("#save"), await page.isDisabled("#preview")], [true, true]);
		await page.click("#reset");
		await page.goto(editorURL);
		await openFile(page, join(directory, "plain.html"));
		await page.waitForSelector("#archive:visible");
		assert.equal(await page.isVisible("#add"), false);
		assert.equal(await page.locator("[title='Replace index.html']").count(), 0);
		await chooseFiles(page, "[title='Replace images/1.png']", JPEG_NAME);
		await page.click("[title='Edit index.html']");
		await page.waitForSelector("#text-dialog[open]");
		const plainText = await page.inputValue("#text");
		assert.ok(!plainText.includes("base64") && plainText.includes("<img id=a src=images/1.png>"), plainText);
		await page.fill("#text", plainText.replace("Bonjour", "Bonsoir").replace("id=c src=\"images/2.svg\"", "id=c src=\"images/1.png\""));
		await page.screenshot({ path: join(output, "plain-text.png") });
		await page.click("#text-apply");
		await page.click("#preview");
		const plainPreview = await getPreviewState(page);
		assert.deepEqual([plainPreview[0], ...plainPreview.slice(2)], ["Bonsoir", "BackCompat", null], "the preview, whose scripts must not run");
		await page.click("#preview-close");
		const plainPath = await save(page, output);
		const plainViewer = await context.newPage();
		await plainViewer.goto(pathToFileURL(plainPath).href);
		await plainViewer.waitForFunction(() => [...document.images].every(image => image.complete));
		assert.deepEqual(await plainViewer.evaluate(() => [document.querySelector("h1").textContent, document.documentElement.dataset.script, ...[...document.images].map(image => image.naturalWidth)]), ["Bonsoir", "run", 77, 77, 77]);
		await plainViewer.close();
		let summary = "";
		for (const realFile of realFiles) {
			await page.goto(editorURL);
			const before = await getRenderedState(context, realFile);
			await openFile(page, realFile);
			await page.waitForSelector("#archive:visible");
			await page.screenshot({ path: join(output, "real.png") });
			await page.click("[title='Edit index.html']");
			await page.waitForSelector("#text-dialog[open]");
			const pageScroll = await page.evaluate(() => document.scrollingElement.scrollTop);
			for (const position of [[550, 400], [5, 400]]) {
				await page.mouse.move(...position);
				await page.mouse.wheel(0, 300);
				await page.waitForTimeout(300);
			}
			assert.ok(await page.evaluate(() => document.querySelector("#text").scrollTop) > 0, "the text must scroll");
			await page.evaluate(() => document.querySelector("#text").scrollTop = 1e9);
			await page.mouse.move(550, 400);
			await page.mouse.wheel(0, 300);
			await page.waitForTimeout(300);
			assert.equal(await page.evaluate(() => document.scrollingElement.scrollTop), pageScroll, "the page behind must not scroll");
			await page.click("#text-cancel");
			await page.click("[title='Remove all: Fonts']");
			const path = await save(page, output);
			summary += (await page.textContent("#message")).trim() + " ";
			const after = await getRenderedState(context, path);
			await page.screenshot({ path: join(output, "real-saved.png") });
			assert.equal(after.text, before.text);
			assert.deepEqual(after.images, before.images);
			assert.ok(before.fonts > 0 && after.fonts == 0, JSON.stringify([before.fonts, after.fonts]));
		}
		assert.deepEqual(errors, []);
		return summary + " " + output;
	} finally {
		await browser.close();
	}
}

async function getRenderedState(context, path) {
	const viewer = await context.newPage();
	await viewer.goto(pathToFileURL(path).href);
	await viewer.waitForFunction(() => !document.querySelector("#sfz-wait-message") && document.readyState == "complete" && getComputedStyle(document.body).display != "none" && document.images.length);
	await viewer.waitForTimeout(1500);
	const state = await viewer.evaluate(() => ({
		text: document.body.innerText.replace(/\s+/g, " "),
		images: [...document.images].map(image => image.naturalWidth),
		fonts: [...document.fonts].filter(font => font.status == "loaded").length
	}));
	await viewer.close();
	return state;
}

async function getPreviewState(page) {
	const start = Date.now();
	let state;
	await page.waitForSelector("#preview-dialog[open]");
	while (!state && Date.now() - start < PREVIEW_TIMEOUT) {
		await page.waitForTimeout(100);
		const frame = page.frames().find(frame => frame.url().startsWith("blob:"));
		state = frame && await frame.evaluate(() => {
			const title = document.querySelector("h1");
			return title && [title.textContent, getComputedStyle(document.body).fontFamily, document.compatMode, document.documentElement.dataset.script || null];
		});
	}
	assert.ok(state, "the preview is empty: " + page.frames().map(frame => frame.url()).join());
	return state;
}

async function openFile(page, path) {
	await chooseFiles(page, "#open", path);
}

async function chooseFiles(page, selector, path) {
	const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.click(selector)]);
	await chooser.setFiles(path);
}

async function save(page, output) {
	const [download] = await Promise.all([page.waitForEvent("download"), page.click("#save")]);
	const path = join(output, download.suggestedFilename());
	await download.saveAs(path);
	await page.waitForFunction(() => document.querySelector("#summary").textContent == "No change");
	return path;
}
