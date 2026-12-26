import { process } from "../lib/core.js";
import zipScript from "../lib/zip-script.js";

export { createFixture, PNG, PDF, SVG, COMBINATIONS, PAGE_URL };

const PAGE_URL = "https://example.com/a?b=1&c=\"é\"";
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg=="), character => character.charCodeAt(0));
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"30\"><rect width=\"40\" height=\"30\" fill=\"blue\"/></svg>";
const FACES = [{}, { embeddedImage: true }, { embeddedPdf: true }, { embeddedImage: true, embeddedPdf: true }];
const FORMATS = [
	{},
	{ selfExtractingArchive: true },
	{ selfExtractingArchive: true, extractDataFromPage: true },
	{ selfExtractingArchive: true, extractDataFromPage: true, preventAppendedData: true },
	{ selfExtractingArchive: true, preventAppendedData: true },
	{ selfExtractingArchive: true, extractDataFromPage: true, declareAppendedData: true }
];
const DETAILS = [
	{},
	{ password: "s3cret" },
	{ removeSavedDate: true },
	{ insertCanonicalLink: true, insertMetaNoIndex: true, insertMetaCSP: true },
	{ insertMetaCSP: true, blockImages: true, linkBlockedImages: true, includeBOM: true, createRootDirectory: true, disableCompression: true }
];
const COMBINATIONS = FACES.flatMap(face => FORMATS.flatMap(format => DETAILS.map(detail => ({ ...face, ...format, ...detail }))));

async function createFixture(options, lastModDate) {
	const text = "x".repeat(300) + " --> </script> ".repeat(options.disableCompression ? 1 : 0);
	const pageData = {
		doctype: "<!DOCTYPE html>",
		title: "Titre \"é\" <b> & 日本",
		comment: "\n Page saved with SingleFile \n url: " + PAGE_URL + " \n",
		viewport: "width=device-width, initial-scale=1",
		content: "<!DOCTYPE html><html><meta charset=utf-8><title>Titre</title><link rel=stylesheet href=stylesheet_0.css><body><h1>Bonjour</h1>" +
			"<img id=i1 src=images/1.png><img id=i10 src=images/10.svg><div id=d style=\"background:url(images/10.svg)\">images/1.png is a name" + text + "</div><iframe id=f src=frames/0/index.html></iframe></body></html>",
		resources: {
			stylesheets: [{ name: "stylesheet_0.css", extension: ".css", content: "@font-face{font-family:a;src:url(fonts/3.woff2)}body{font-family:a}h1{background:url(images/1.png)}", url: "https://example.com/s.css" }],
			images: [
				{ name: "images/1.png", extension: ".png", content: Array.from(PNG), url: "https://example.com/i.png" },
				{ name: "images/10.svg", extension: ".svg", content: SVG, url: "https://example.com/i.svg", contentType: "image/svg+xml" }],
			fonts: [{ name: "fonts/3.woff2", extension: ".woff2", content: Array.from({ length: 4000 }, (_, index) => index * 7919 >> 3 & 255), url: "https://example.com/f.woff2" }],
			frames: [{
				name: "frames/0/", url: "https://example.com/frame", title: "frame",
				content: "<!DOCTYPE html><html><body><p>cadre</p><img src=images/0.png></body></html>",
				resources: { images: [{ name: "images/0.png", extension: ".png", content: Array.from(PNG), url: "https://example.com/i0.png" }] }
			}]
		}
	};
	const processOptions = { ...options, url: PAGE_URL, zipScript };
	if (options.embeddedImage) {
		processOptions.embeddedImage = PNG;
	}
	if (options.embeddedPdf) {
		processOptions.embeddedPdf = PDF;
	}
	return new Uint8Array(await (await process(pageData, processOptions, lastModDate)).arrayBuffer());
}
