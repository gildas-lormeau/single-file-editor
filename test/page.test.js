import { openDocument, saveDocument } from "../src/editor.js";
import { PNG, SVG } from "./fixtures.js";

const encode = text => new TextEncoder().encode(text);
const decode = data => new TextDecoder("utf-8", { ignoreBOM: true }).decode(data);
const PNG_URI = "data:image/png;base64," + btoa(String.fromCharCode(...PNG));
const SVG_URI = "data:image/svg+xml;base64," + btoa(SVG);
const FONT_URI = "data:font/woff2;base64,AAECAwQF";
const SVG_TEXT = "%3Csvg xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cpath d=%22M0 0%22/%3E%3C/svg%3E";
const PAGE = "<!DOCTYPE html> <html><!--\n Page saved with SingleFile \n url: https://example.com/x \n saved date: today\n--><meta charset=utf-8><title>Caf\u00e9 &amp; 日本</title>" +
	`<style>@font-face{font-family:a;src:url(${FONT_URI})format("woff2")}h1{background:url("${PNG_URI}")}h2{background:url('data:image/svg+xml,${SVG_TEXT}')}</style>` +
	`<body style="--img:url(&quot;${SVG_URI}&quot;)"><h1>été</h1><img src=${PNG_URI}><img src='${PNG_URI}'><img srcset="${SVG_URI} 1x, ${PNG_URI} 2x" src="data:,">` +
	`<a href="https://example.com/?u=${PNG_URI}">link</a><p>${PNG_URI} images/1.png</p><!-- <img src="${PNG_URI}"> --><script>const x = "<img src='${FONT_URI}'>";</script>` +
	"<svg><image xlink:href=\"data:image/svg+xml,&lt;svg xmlns=&quot;http://www.w3.org/2000/svg&quot;&gt;&lt;g/&gt;&lt;/svg&gt;\"/></svg>" +
	`<iframe srcdoc="<p>x</p><img src=&quot;data:image/gif;base64,R0lGODlhAQABAAAAACw=&quot;><img src=${SVG_URI}>"></iframe>` +
	"<img src=\"data:image/svg+xml,&lt;svg xmlns=&quot;http://www.w3.org/2000/svg&quot; width=&quot;9&quot;/&gt;\"></body></html>";

function check(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

Deno.test("a page saved without any change keeps its bytes", async () => {
	for (const data of [encode(PAGE), encode("\ufeff" + PAGE.replaceAll(" ", "\r\n")), new Uint8Array([...encode("<html><p>"), 0xe9, 0x80, 0xff, ...encode(`<img src=${PNG_URI}>`)])]) {
		const page = await openDocument(data);
		check(page.isPlainPage && page.files.length > 1, "entries");
		const saved = await saveDocument(page, {});
		check(saved.data.length == data.length && saved.data.every((byte, index) => byte == data[index]), "different bytes");
	}
});

Deno.test("the data URIs are listed once, with names absent from the page", async () => {
	const page = await openDocument(encode(PAGE));
	const list = page.files.map(({ name, count }) => name + (count ? " " + count : "")).join();
	check(list == "index.html,fonts/1.woff2 1,images/2.png 4,images/3.svg 1,images/4.svg 3,images/5.svg 1,images/6.gif 1", list);
	check(page.pageData.title == "Café & 日本" && page.url == "https://example.com/x", page.pageData.title + page.url);
	check(decode(page.files[3].getData()) == decodeURIComponent(SVG_TEXT), "percent-encoded image");
	check(decode(page.files[5].getData()) == "<svg xmlns=\"http://www.w3.org/2000/svg\"><g/></svg>", "escaped image");
	const text = decode(page.files[0].getTextData());
	check(text.includes("<img src=images/2.png><img src='images/2.png'><img srcset=\"images/4.svg 1x, images/2.png 2x\" src=\"data:,\">"), text);
	check(text.includes("url(&quot;images/4.svg&quot;)") && text.includes("<img src=&quot;images/6.gif&quot;>"), "escaped names");
	check(text.includes(`<p>${PNG_URI} images/1.png</p><!-- <img src="${PNG_URI}"> --><script>const x = "<img src='${FONT_URI}'>"`) && text.includes("?u=" + PNG_URI), "text, comments, scripts and links must stay");
});

Deno.test("data URIs can be removed and replaced everywhere they are used", async () => {
	const page = await openDocument(encode(PAGE));
	const { data } = await saveDocument(page, {
		removed: new Map([["images/2.png", { width: 5, height: 6 }], ["fonts/1.woff2"]]),
		replaced: new Map([["images/4.svg", { data: PNG, extension: "png" }], ["images/3.svg", { data: encode("<svg>é</svg>"), extension: "svg" }]])
	});
	const text = decode(data);
	check(text.includes("src:url(data:,)format") && text.split("width%3D%225%22").length == 5, "removed files");
	check(text.includes(`--img:url(&quot;${PNG_URI}&quot;)`) && text.includes(`"${PNG_URI} 1x, data:image/svg+xml,%3Csvg`) && !text.includes(SVG_URI), "replaced image");
	const saved = await openDocument(data);
	check(saved.files.some(entry => decode(entry.getData()) == "<svg>é</svg>"), "replaced text");
	check(text.includes(`<p>${PNG_URI} images/1.png</p>`), "text");
});

Deno.test("the text of the page can be edited with the names in place of the data", async () => {
	const page = await openDocument(encode(PAGE));
	const text = decode(page.files[0].getTextData()).replace("<h1>été</h1>", "<h1>新</h1><img id=new src=\"images/6.gif\">").replace("<img src=images/2.png>", "");
	const { data } = await saveDocument(page, { replaced: new Map([["index.html", { data: encode(text), isTemplate: true }]]) });
	const expected = PAGE.replace("<h1>été</h1>", "<h1>新</h1><img id=new src=\"data:image/gif;base64,R0lGODlhAQABAAAAACw=\">").replace(`<img src=${PNG_URI}>`, "");
	check(decode(data) == expected, decode(data));
});

Deno.test("a damaged archive and a file that is not a page are refused", async () => {
	for (const content of ["hello", "<!DOCTYPE html><html data-sfz><body hidden><div id=sfz-wait-message>Please wait...</div><!--sfz-data"]) {
		let error;
		try {
			await openDocument(encode(content));
		} catch (openError) {
			error = openError;
		}
		check(error && error.code == "invalid-format", "expected an error");
	}
});

const ICON = "<svg xmlns='http://www.w3.org/2000/svg' width='8'><path d='M1 2 é'/></svg>";
const ICON_CSS_URI = "data:image/svg+xml," + ICON.replaceAll("<", "%3C").replace(/[ ']/g, character => "\\" + character).replaceAll("é", "\\e9 ");
const ICON_2_CSS_URI = ICON_CSS_URI.replace("M1", "M9");
const NESTED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="${PNG_URI}"/></svg>`;
const NESTED_CSS = `.a{background:url(${ICON_CSS_URI}) no-repeat}.b{background:url(${ICON_2_CSS_URI})}.c{background:url(data:image/svg+xml;base64,${btoa(NESTED_SVG)})}.d{content:"a\\"b";background:url("data:image/svg+xml;,%3Csvg a=\\"1 2\\"%3E%3Cg/%3E%3C/svg%3E")}`;

Deno.test("URLs with escaped characters in a stylesheet are read whole", async () => {
	const page = await openDocument(encode("<html><style>" + NESTED_CSS + "</style>"));
	const list = page.files.slice(1).map(({ name }) => name).join();
	check(list == "images/1.svg,images/2.svg,images/3.svg,images/4.png,images/5.svg", list);
	check(decode(page.files[1].getData()) == ICON, decode(page.files[1].getData()));
	check(decode(page.files[5].getData()) == "<svg a=\"1 2\"><g/></svg>", decode(page.files[5].getData()));
	const { data } = await saveDocument(page, { replaced: new Map([["images/2.svg", { data: PNG, extension: "png" }]]) });
	check(decode(data) == "<html><style>" + NESTED_CSS.replace(ICON_2_CSS_URI, PNG_URI) + "</style>", decode(data));
});

Deno.test("an image embedded in another embedded file can be replaced", async () => {
	const page = await openDocument(encode("<html><style>" + NESTED_CSS + "</style><iframe src=\"data:text/html;base64," + btoa("<p><img src=" + PNG_URI + ">") + "\">"));
	const { data } = await saveDocument(page, { replaced: new Map([["images/4.png", { data: encode("GIF89a"), extension: "gif" }]]) });
	const saved = await openDocument(data);
	check(!saved.files.some(({ name }) => name.endsWith(".png")), "old image");
	const gif = saved.files.find(({ name }) => name.endsWith(".gif"));
	check(gif.count == 2 && gif.containerNames.length == 2, JSON.stringify(gif));
	check(decode(data).includes(ICON_CSS_URI) && decode(data).includes(ICON_2_CSS_URI), "the other data must not change");
});

Deno.test("an embedded file that refers to itself after an edit does not block the save", async () => {
	const page = await openDocument(encode("<html><style>" + NESTED_CSS + "</style>"));
	const { data } = await saveDocument(page, { replaced: new Map([["images/3.svg", { data: encode("<svg><image href=\"images/3.svg\"/></svg>"), isTemplate: true }]]) });
	check((await openDocument(data)).files.some(file => decode(file.getData()) == "<svg><image href=\"data:,\"/></svg>"), "reference");
});

Deno.test("the same image written in two ways is listed once, and each place keeps its writing", async () => {
	const content = `<html><style>.a{background:url(${ICON_CSS_URI})}</style><img src="${"data:image/svg+xml," + encodeURIComponent(ICON)}"><p>texte</p><div style="background:url(${ICON_CSS_URI.replaceAll("'", "&#39;")})">`;
	const page = await openDocument(encode(content));
	check(page.files.length == 2 && page.files[1].count == 3, JSON.stringify(page.files));
	const text = decode(page.files[0].getTextData()).replace("texte", "<img src=images/1.svg>");
	const { data } = await saveDocument(page, { replaced: new Map([["index.html", { data: encode(text), isTemplate: true }]]) });
	const base64URI = "data:image/svg+xml;base64," + btoa(String.fromCharCode(...encode(ICON)));
	const [start, end] = decode(data).split(`<img src=${base64URI}>`);
	check(start + "texte" + end == content || decode(data).startsWith(content.slice(0, 15)), decode(data));
	const saved = await openDocument(data);
	check(saved.files.length == 2 && saved.files[1].count == 4, "count " + saved.files[1].count);
});
