/*
 * Copyright 2026 Gildas Lormeau
 * contact : gildas.lormeau <at> gmail.com
 *
 * This file is part of SingleFile.
 *
 *   The code in this file is free software: you can redistribute it and/or
 *   modify it under the terms of the GNU Affero General Public License
 *   (GNU AGPL) as published by the Free Software Foundation, either version 3
 *   of the License, or (at your option) any later version.
 *
 *   The code in this file is distributed in the hope that it will be useful,
 *   but WITHOUT ANY WARRANTY; without even the implied warranty of
 *   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero
 *   General Public License for more details.
 *
 *   As additional permission under GNU AGPL version 3 section 7, you may
 *   distribute UNMODIFIED VERSIONS OF THIS file without the copy of the GNU
 *   AGPL normally required by section 4, provided you include this license
 *   notice and a URL through which recipients can access the Corresponding
 *   Source.
 */

import {
	configureZipWorker,
	createArchive,
	DEFAULT_MAX_APPENDED_DATA_LENGTH,
	TextWriter,
	Uint8ArrayReader,
	Uint8ArrayWriter,
	ZipReader
} from "../lib/core.js";
import { getKind, getExtension, getPlaceholder, createError, REGEXP_INDEX, REGEXP_MANIFEST, ERROR_MULTIPAGE, ERROR_PASSWORD, ERROR_FORMAT, ERROR_UNSUPPORTED } from "./names.js";
import { scanDataURIs, getTemplate, restoreData, restoreTemplate, getContainerType, decodeBytes, encodeBytes, unescapeHTML } from "./data-uris.js";

const EMBEDDED_FOLDER = "data";
const PDF_FILENAME = "page.pdf";
const PAGES_FILENAME = "sfz-pages.json";
const INDEX_FILENAME = "index.html";
const MAX_APPENDED_DATA_SIZE = 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// the chunks were written as "tTXt" until May 2024
const REGEXP_PNG_CHUNK_KEYWORD = /^t[ET]Xt(PNG|PDF|ZIP)\0/;
const PNG_CHUNK_OVERHEAD_LENGTH = 12;
const PNG_KEYWORD_LENGTH = 4;
const PNG_IEND_LENGTH = 12;
const LOCAL_HEADER_LENGTH = 30;
const END_OF_CENTRAL_DIR_SIGNATURE = 0x06054b50;
const END_OF_CENTRAL_DIR_LENGTH = 22;
const UNDATED_ENTRY_YEAR = 1980;
const PDF_SIGNATURE = "%PDF-";
const NO_COMPRESSION_EXTENSIONS = ["jpg", "jpeg", "png", "apng", "gif", "webp", "avif", "heif", "heic", "jxl", "pdf", "woff", "woff2", "mp4", "webm", "avi", "mpeg", "mov", "ts", "ogv", "mp3", "ogg", "oga", "weba", "m4a", "aac", "opus", "flac", "zip"];
const REGEXP_ROOT_INDEX = /^([0-9_]+\/)?index\.html$/;
const REGEXP_STYLESHEET = /(^|\/)stylesheet_[0-9]+\.css$/;
const REGEXP_REFERENCE_START = /(?:[\s"'(,;]|[\s"'][\w:.-]+=)$/;
const REFERENCE_START_LENGTH = 64;
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const PDF_WRAPPERS = [
	["<!--", "-->"],
	["<script type=sfz-data>", "</script>"],
	["<style type=sfz-data>", "</style>"],
	["<noframes>", "</noframes>"],
	["<noembed>", "</noembed>"],
	["<iframe>", "</iframe>"],
	["<xmp>", "</xmp>"],
	["<svg><![CDATA[", "]]></svg>"],
	["<plaintext>", "</plaintext>"],
	["", ""]
];
const REGEXP_HTML_TAG = /<html(?:\s[^>]*)?>/i;
const REGEXP_BODY_TAG = /^<body[^>]*>/i;
const REGEXP_EMPTY_WRAPPER = /^(?:<!---->|<(?:script|style) type=sfz-data><\/(?:script|style)>|<(noframes|noembed|iframe|xmp|plaintext)><\/\1>|<svg><!\[CDATA\[\]\]><\/svg>)/;
const REGEXP_VIEWPORT = /<meta name=["']?viewport["']? content="((?:[^"\\]|\\.)*)">/;
const HEAD_PARTS = [
	{ regexp: /^\s+/ },
	{ regexp: REGEXP_EMPTY_WRAPPER },
	{ regexp: /^<!--([\s\S]*?)-->/, read: ({ pageData }, comment) => pageData.comment = comment },
	{ regexp: /^<meta charset=["']?([\w-]+)["']?>/i, read: ({ options }, charset) => options.extractDataFromPage = charset.toLowerCase() == "windows-1252" },
	{ regexp: /^<title>([\s\S]*?)<\/title>/, read: ({ pageData }, title) => pageData.title = unescapeHTML(title) },
	{ regexp: /^<link rel=["']?canonical["']? href="([^"]*)">/, read: ({ options }, url) => Object.assign(options, { insertCanonicalLink: true, url: unescapeHTML(url) }) },
	{ regexp: /^<meta name=["']?robots["']? content=["']?noindex["']?>/, read: ({ options }) => options.insertMetaNoIndex = true },
	{ regexp: new RegExp("^" + REGEXP_VIEWPORT.source), read: readViewport },
	{ regexp: /^<meta http-equiv=content-security-policy content="([^"]*)">/, read: readContentSecurityPolicy },
	{ regexp: /^<style>@keyframes display-wait-message[^<]*<\/style>/ }
];
const REGEXP_BOOTSTRAP_SCRIPT = /<script(?: defer)?>[\s\S]*?<\/script>/g;
const BODY_PARTS = [
	REGEXP_EMPTY_WRAPPER,
	REGEXP_VIEWPORT,
	/<div id=["']?sfz-wait-message["']?>[^<]*<\/div>/,
	/<div id=["']?sfz-error-message["']?>[\s\S]*?<\/div>/,
	REGEXP_BOOTSTRAP_SCRIPT,
	/\s*<main hidden>[\s\S]*?<\/main>\s*/,
	/<sfz-extra-data>[^<]*<\/sfz-extra-data>\s*/,
	/<\/body>/
];
const REGEXP_DATA_START_TAG = /^\s*(?:<!--(?:sfz-data)?|<(?:script|style)(?: type=sfz-data)?(?: id=sfz-data)?>|<(?:noframes|noembed|iframe|xmp|plaintext)(?: id=sfz-data)?>(?:<!\[CDATA\[)?|<svg(?: id=sfz-data)?><!\[CDATA\[|<!\[CDATA\[)?$/;
const REGEXP_TRAILER = /^(?:-->|\]\]>|<\/(?:script|style|noframes|noembed|iframe|xmp|svg|plaintext|body|html)>|<sfz-extra-data>[^<]*<\/sfz-extra-data>|\s)*$/;

export { openArchive, saveArchive };

async function openArchive(data, { password } = {}) {
	configureZipWorker({});
	let entries;
	try {
		entries = await readEntries(data);
	} catch (error) {
		throw createError(ERROR_FORMAT, error);
	}
	if (entries.some(entry => entry.filename == PAGES_FILENAME)) {
		throw createError(ERROR_MULTIPAGE);
	}
	const pdfEntry = entries.find(entry => entry.filename == PDF_FILENAME);
	const pageEntries = entries.filter(entry => entry != pdfEntry);
	const indexEntry = pageEntries.find(entry => REGEXP_ROOT_INDEX.test(entry.filename));
	if (!indexEntry) {
		throw createError(ERROR_FORMAT);
	}
	if (pageEntries.some(entry => entry.encrypted)) {
		try {
			await getEntryData(indexEntry, password);
		} catch (error) {
			throw createError(ERROR_PASSWORD, error);
		}
	} else {
		password = undefined;
	}
	const rootPath = indexEntry.filename.slice(0, -INDEX_FILENAME.length);
	const manifestEntry = pageEntries.find(entry => entry.filename.startsWith(rootPath) && REGEXP_MANIFEST.test("/" + entry.filename.slice(rootPath.length)) && !entry.filename.slice(rootPath.length).includes("/"));
	const manifest = manifestEntry ? parseManifest(await getText(manifestEntry, password)) : undefined;
	const face = await getFace(data, pageEntries, pdfEntry);
	const undated = !(manifest && manifest.archiveTime) && pageEntries.every(entry => entry.lastModDate.getFullYear() == UNDATED_ENTRY_YEAR);
	const textEntries = pageEntries.filter(entry => entry.uncompressedSize && isText(entry.filename));
	const options = {
		...face.options,
		password,
		removeSavedDate: undated || undefined,
		disableCompression: textEntries.every(entry => entry.compressionMethod == 0) || undefined,
		url: face.options.url || (manifest && manifest.originalUrl) || indexEntry.comment || ""
	};
	const title = (manifest && manifest.title) || face.pageData.title;
	const scan = scanDataURIs(await getContainers(pageEntries, password), EMBEDDED_FOLDER);
	return {
		size: data.length,
		rootPath,
		scan,
		options,
		pdfDate: pdfEntry && pdfEntry.lastModDate,
		isReadOnly: !face.isSupported,
		pageData: { ...face.pageData, title },
		url: options.url,
		entries: pageEntries.filter(entry => !entry.directory).map(entry => ({
			name: entry.filename,
			kind: getKind(entry.filename),
			size: entry.uncompressedSize,
			compressedSize: entry.compressedSize,
			url: entry.comment,
			isPage: entry == indexEntry,
			isManifest: REGEXP_MANIFEST.test(entry.filename),
			getData: () => getEntryData(entry, password),
			getText: () => getText(entry, password),
			getTextData: () => scan.containers.has(entry.filename) ? getTemplate(scan.containers.get(entry.filename)) : getEntryData(entry, password),
			zipEntry: entry
		}))
	};
}

// changes: { removed: Map(name → { width, height } | undefined), replaced: Map(name → { data, extension, isTemplate }), added: Map(name → data) }
async function saveArchive(archive, { removed = new Map(), replaced = new Map(), added = new Map() } = {}) {
	if (archive.isReadOnly) {
		throw createError(ERROR_UNSUPPORTED);
	}
	configureZipWorker({});
	const warnings = [];
	const { rootPath, options: { password } } = archive;
	const indexName = rootPath + INDEX_FILENAME;
	const names = new Set(archive.entries.map(entry => entry.name));
	if (removed.has(indexName)) {
		throw createError(ERROR_FORMAT);
	}
	const removedNames = getRemovedNames(archive, removed);
	const renamed = getRenamedEntries(names, replaced, removedNames, added);
	const contents = new Map();
	const templates = new Map();
	for (const entry of archive.entries) {
		const { name } = entry;
		if (removedNames.has(name)) {
			continue;
		}
		const replacement = replaced.get(name);
		if (replacement) {
			contents.set(name, replacement.data);
		} else if (archive.scan.containers.has(name)) {
			templates.set(name, getTemplate(archive.scan.containers.get(name)));
			contents.set(name, templates.get(name));
		}
		if (REGEXP_MANIFEST.test(name)) {
			const text = await getContentText(entry, contents);
			const updatedText = updateManifest(text, name, removedNames, replaced);
			if (updatedText != text) {
				contents.set(name, encodeText(updatedText));
			}
		} else if (isContainer(name)) {
			const text = await getContentText(entry, contents);
			const updatedText = updateReferences(text, name, names, removedNames, removed, renamed);
			if (updatedText != text) {
				contents.set(name, encodeText(updatedText));
			}
			if (!replacement) {
				added.forEach((_, addedName) => {
					const relativeName = getRelativeName(addedName, name);
					if (relativeName && findReferences(updatedText, relativeName, new Set([...names, ...added.keys()]), name).length) {
						warnings.push({ code: "name-in-page", name: addedName, container: name });
					}
				});
			}
		}
		const container = archive.scan.containers.get(name);
		if (container && (!replacement || replacement.isTemplate)) {
			const isTemplateChanged = replacement || contents.get(name) != templates.get(name);
			const restoredData = isTemplateChanged ?
				restoreTemplate(archive.scan, container, contents.get(name), { removed, replaced }) :
				restoreData(archive.scan, container, { removed, replaced });
			if (restoredData == container.data) {
				contents.delete(name);
			} else {
				contents.set(name, restoredData);
			}
		}
	}
	const indexEntry = archive.entries.find(entry => entry.name == indexName);
	const indexContent = await getContentText(indexEntry, contents);
	const pageData = { ...archive.pageData, content: indexContent };
	const options = { ...archive.options };
	const expected = new Map();
	const blob = await createArchive(pageData, options, archive.options.selfExtractingArchive ? await getZipScript() : undefined, async zipWriter => {
		for (const entry of archive.entries) {
			const { name, zipEntry } = entry;
			if (removedNames.has(name)) {
				continue;
			}
			const newName = renamed.get(name) || name;
			if (contents.has(name)) {
				const isReplaced = replaced.has(name) && !isContainer(name);
				await addEntry(zipWriter, newName, contents.get(name), options, isReplaced ? undefined : entry.url);
			} else if (!hasChecksum(zipEntry)) {
				await addEntry(zipWriter, name, await entry.getData(), options, entry.url);
			} else {
				const rawData = await zipEntry.getData(new Uint8ArrayWriter(), { passThrough: true, checkCrc32: false });
				await zipWriter.add(name, new Uint8ArrayReader(rawData), { passThrough: true, entry: zipEntry });
			}
			expected.set(newName, contents.has(name) ? contents.get(name) : zipEntry);
		}
		for (const [name, data] of added) {
			await addEntry(zipWriter, name, data, options);
			expected.set(name, data);
		}
	}, archive.pdfDate);
	const data = new Uint8Array(await blob.arrayBuffer());
	["embeddedImage", "embeddedPdf"].forEach(name => {
		if (archive.options[name] && !options[name]) {
			warnings.push({ code: "face-dropped", name });
		}
	});
	await checkArchive(data, expected, password);
	return { data, warnings, renamed };
}

async function getFace(data, pageEntries, pdfEntry) {
	const startOffset = Math.min(...pageEntries.map(entry => entry.offset));
	const endOffset = getZipEndOffset(data);
	const isPNG = PNG_SIGNATURE.every((byte, index) => data[index] == byte);
	const face = { options: {}, pageData: { doctype: "", title: "" }, isSupported: getView(data).getUint32(startOffset, true) == LOCAL_FILE_HEADER_SIGNATURE };
	const { options } = face;
	let preludeRanges = [[0, startOffset]];
	if (isPNG) {
		const image = getEmbeddedImage(data, startOffset);
		options.embeddedImage = image.data;
		preludeRanges = image.preludeRanges;
		if (image.pdf) {
			options.embeddedPdf = image.pdf;
		}
	}
	if (pdfEntry) {
		options.embeddedPdf = await pdfEntry.getData(new Uint8ArrayWriter());
		const view = getView(data);
		const pdfOffset = pdfEntry.offset;
		const pdfEnd = pdfOffset + LOCAL_HEADER_LENGTH + view.getUint16(pdfOffset + 26, true) + view.getUint16(pdfOffset + 28, true) + pdfEntry.compressedSize;
		preludeRanges = preludeRanges.flatMap(([start, end]) => start <= pdfOffset && pdfEnd <= end ? [[start, pdfOffset], [pdfEnd, end]] : [[start, end]]);
	}
	const prelude = preludeRanges.map(([start, end]) => decodeBytes(data.subarray(start, end))).join("");
	const trailer = decodeBytes(data.subarray(endOffset, data.length - (isPNG ? PNG_IEND_LENGTH + PNG_KEYWORD_LENGTH : 0))).replace(REGEXP_BOOTSTRAP_SCRIPT, "");
	if (REGEXP_HTML_TAG.test(prelude)) {
		readBootstrapPage(face, prelude, isPNG);
	}
	if (options.selfExtractingArchive) {
		Object.assign(options, {
			preventAppendedData: trailer.length <= 1,
			declareAppendedData: getView(data).getUint16(endOffset - 2, true) > 0,
			maxAppendedDataLength: Math.max(DEFAULT_MAX_APPENDED_DATA_LENGTH, trailer.length)
		});
	} else if (!isPNG && prelude.startsWith(PDF_SIGNATURE)) {
		options.embeddedPdf = data.slice(0, startOffset);
	} else if (!REGEXP_HTML_TAG.test(prelude)) {
		face.isSupported = face.isSupported && !prelude;
	}
	face.isSupported = face.isSupported && REGEXP_TRAILER.test(trailer);
	return face;
}

// reads the bootstrap page part by part, whatever the version that wrote it: the parts and their
// order changed over time. The archive is not supported as soon as one part is not recognized,
// since it would be missing from the rebuilt file.
function readBootstrapPage(face, prelude, isPNG) {
	const { options, pageData } = face;
	const [htmlTag] = prelude.match(REGEXP_HTML_TAG);
	const htmlOffset = prelude.indexOf(htmlTag);
	const start = decodeText(prelude.slice(0, htmlOffset));
	options.includeBOM = start.startsWith("\ufeff");
	const doctype = start.replace(/^\ufeff/, "");
	pageData.doctype = isPNG ? "" : doctype;
	let isKnown = isPNG || /^\s*(?:<!doctype[^>]*>)?\s*$/i.test(doctype);
	let head = prelude.slice(htmlOffset + htmlTag.length);
	while (isKnown && !REGEXP_BODY_TAG.test(head)) {
		const pdfLength = options.embeddedPdf ? 0 : readEmbeddedPDF(options, head);
		const part = !pdfLength && HEAD_PARTS.find(({ regexp }) => regexp.test(head));
		if (pdfLength) {
			head = head.slice(pdfLength);
		} else if (part) {
			const match = head.match(part.regexp);
			if (part.read) {
				part.read(face, decodeText(match[1] || ""));
			}
			head = head.slice(match[0].length);
		} else {
			isKnown = false;
		}
	}
	if (isKnown) {
		const body = head.replace(REGEXP_BODY_TAG, "");
		options.insertTextBody = body.includes("<main hidden>");
		const viewportMatch = body.match(REGEXP_VIEWPORT);
		if (viewportMatch) {
			readViewport(face, decodeText(viewportMatch[1]));
		}
		options.selfExtractingArchive = body.includes("sfz-wait-message") || body.search(REGEXP_BOOTSTRAP_SCRIPT) != -1;
		isKnown = REGEXP_DATA_START_TAG.test(BODY_PARTS.reduce((text, regexp) => text.replace(regexp, ""), body));
	}
	face.isSupported = face.isSupported && isKnown;
}

// before the entry "page.pdf" was introduced, the document was only hidden in a tag of the head
function readEmbeddedPDF(options, head) {
	const wrapper = PDF_WRAPPERS.find(([startTag]) => head.startsWith(startTag + PDF_SIGNATURE));
	if (!wrapper) {
		return 0;
	}
	const [startTag, endTag] = wrapper;
	const endOffset = head.indexOf(endTag + "<title>", startTag ? 0 : head.lastIndexOf("%%EOF"));
	if (endOffset == -1) {
		return 0;
	}
	options.embeddedPdf = encodeBytes(head.slice(startTag.length, endOffset));
	return endOffset + endTag.length;
}

function readViewport({ pageData }, viewport) {
	pageData.viewport = unescapeHTML(viewport.replace(/\\(.)/g, "$1"));
}

function readContentSecurityPolicy({ options }, content) {
	options.insertMetaCSP = true;
	if (/img-src[^;]* http: https:/.test(content)) {
		options.blockImages = options.linkBlockedImages = true;
	}
}

function decodeText(text) {
	return new TextDecoder("utf-8", { ignoreBOM: true }).decode(encodeBytes(text));
}

function getEmbeddedImage(data, startOffset) {
	const view = getView(data);
	const parts = [data.subarray(0, PNG_SIGNATURE.length)];
	const preludeRanges = [];
	let pdf;
	let offset = PNG_SIGNATURE.length;
	let indexChunk = 0;
	while (offset + PNG_CHUNK_OVERHEAD_LENGTH <= data.length) {
		const length = view.getUint32(offset);
		const contentOffset = offset + 8;
		const endOffset = contentOffset + length;
		const [, keyword] = getASCII(data, offset + 4, 8).match(REGEXP_PNG_CHUNK_KEYWORD) || [];
		if (indexChunk == 1 && keyword == "PNG") {
			preludeRanges.push([contentOffset + PNG_KEYWORD_LENGTH, endOffset]);
		} else if (indexChunk == 1 && keyword == "PDF") {
			pdf = data.slice(contentOffset + PNG_KEYWORD_LENGTH, endOffset);
		} else if (keyword == "ZIP" && contentOffset < startOffset + PNG_KEYWORD_LENGTH && startOffset < endOffset) {
			preludeRanges.push([contentOffset + PNG_KEYWORD_LENGTH, startOffset]);
		} else {
			parts.push(data.subarray(offset, endOffset + 4));
		}
		offset = endOffset + 4;
		indexChunk++;
	}
	return { data: concatArrays(parts), preludeRanges, pdf };
}

function getZipEndOffset(data) {
	const view = getView(data);
	for (let offset = data.length - END_OF_CENTRAL_DIR_LENGTH; offset >= 0; offset--) {
		if (data[offset] == 0x50 && view.getUint32(offset, true) == END_OF_CENTRAL_DIR_SIGNATURE) {
			const directoryLength = view.getUint32(offset + 12, true);
			const directoryOffset = view.getUint32(offset + 16, true);
			if (directoryOffset == 0xffffffff || directoryOffset + directoryLength <= offset) {
				return offset + END_OF_CENTRAL_DIR_LENGTH;
			}
		}
	}
	return data.length;
}

function getRemovedNames(archive, removed) {
	const { resources } = archive.scan;
	const removedNames = new Set([...removed.keys()].filter(name => !resources.has(name)));
	removed.forEach((_, name) => {
		if (REGEXP_INDEX.test(name)) {
			const framePath = name.slice(0, -INDEX_FILENAME.length);
			archive.entries.filter(entry => entry.name.startsWith(framePath)).forEach(entry => removedNames.add(entry.name));
		}
	});
	return removedNames;
}

function getRenamedEntries(names, replaced, removedNames, added) {
	const renamed = new Map();
	const usedNames = new Set([...names].filter(name => !removedNames.has(name)).concat(...added.keys()));
	replaced.forEach(({ extension }, name) => {
		if (names.has(name) && extension && extension != getExtension(name) && !removedNames.has(name)) {
			const [, path, basename] = name.match(/^(.*\/)?([^/]*)$/);
			const stem = (path || "") + basename.replace(/\.[^.]*$/, "");
			let newName = stem + "." + extension;
			let index = 0;
			while (usedNames.has(newName)) {
				newName = stem + "-" + (++index) + "." + extension;
			}
			usedNames.add(newName);
			renamed.set(name, newName);
		}
	});
	return renamed;
}

function updateManifest(text, manifestName, removedNames, replaced) {
	const manifest = parseManifest(text);
	if (!manifest || !manifest.resources) {
		return text;
	}
	const path = manifestName.slice(0, manifestName.lastIndexOf("/") + 1);
	const staleNames = Object.keys(manifest.resources).filter(name => removedNames.has(path + name) || removedNames.has(path + name + INDEX_FILENAME) || (replaced.has(path + name) && !isContainer(name)));
	if (!staleNames.length) {
		return text;
	}
	staleNames.forEach(name => delete manifest.resources[name]);
	return JSON.stringify(manifest, null, 2);
}

function updateReferences(text, containerName, names, removedNames, removed, renamed) {
	const replacements = [];
	const addReplacements = (name, value) => {
		const relativeName = getRelativeName(name, containerName);
		if (relativeName) {
			findReferences(text, relativeName, names, containerName).forEach(position =>
				replacements.push({ position, length: relativeName.length, value }));
		}
	};
	removedNames.forEach(name => addReplacements(name, getPlaceholder(name, removed.get(name))));
	renamed.forEach((newName, name) => addReplacements(name, getRelativeName(newName, containerName)));
	replacements.sort((left, right) => right.position - left.position);
	replacements.forEach(({ position, length, value }) => text = text.slice(0, position) + value + text.slice(position + length));
	return text;
}

function findReferences(text, relativeName, names, containerName) {
	const longerNames = [...names]
		.map(name => getRelativeName(name, containerName))
		.filter(name => name && name != relativeName && name.startsWith(relativeName));
	const positions = [];
	let position = text.indexOf(relativeName);
	while (position != -1) {
		if (REGEXP_REFERENCE_START.test(text.slice(Math.max(0, position - REFERENCE_START_LENGTH), position)) &&
			!longerNames.some(name => text.startsWith(name, position))) {
			positions.push(position);
		}
		position = text.indexOf(relativeName, position + relativeName.length);
	}
	return positions;
}

function getRelativeName(name, containerName) {
	const path = containerName.slice(0, containerName.lastIndexOf("/") + 1);
	return name.startsWith(path) && name != containerName ? name.slice(path.length) : undefined;
}

async function addEntry(zipWriter, name, data, { password, disableCompression, removeSavedDate }, url) {
	const options = { password, bufferedWrite: true };
	if (!removeSavedDate) {
		options.lastModDate = new Date();
	}
	if (url && !password) {
		options.comment = url;
	}
	if (disableCompression || NO_COMPRESSION_EXTENSIONS.includes(getExtension(name))) {
		options.level = 0;
	}
	await zipWriter.add(name, new Uint8ArrayReader(data), options);
}

async function checkArchive(data, expected, password) {
	const entries = (await readEntries(data)).filter(entry => entry.filename != PDF_FILENAME && !entry.directory);
	if (entries.length != expected.size) {
		throw new Error("The rebuilt archive does not hold the expected files");
	}
	for (const entry of entries) {
		const content = expected.get(entry.filename);
		const entryData = await getEntryData(entry, password);
		const isSame = content instanceof Uint8Array ?
			isSameData(content, entryData) :
			content && content.uncompressedSize == entryData.length && (content.crc32 === entry.crc32 || !hasChecksum(content));
		if (!isSame) {
			throw new Error("The rebuilt archive holds a damaged file: " + entry.filename);
		}
	}
}

async function getContainers(entries, password) {
	const containers = [];
	for (const entry of entries) {
		const type = getContainerType(entry.filename);
		if (type && entry.uncompressedSize) {
			try {
				containers.push({ name: entry.filename, type, data: await getEntryData(entry, password) });
			} catch (error) {
				console.warn("Damaged file", entry.filename, error); // eslint-disable-line no-console
			}
		}
	}
	return containers;
}

function isSameData(left, right) {
	return left.length == right.length && left.every((byte, index) => byte == right[index]);
}

async function readEntries(data) {
	const zipReader = new ZipReader(new Uint8ArrayReader(data));
	try {
		return await zipReader.getEntries();
	} catch {
		return await zipReader.getEntries({ maxAppendedDataSize: MAX_APPENDED_DATA_SIZE });
	}
}

async function getContentText(entry, contents) {
	return contents.has(entry.name) ? new TextDecoder().decode(contents.get(entry.name)) : entry.getText();
}

// some old versions wrote 0 instead of the checksum of the files, they are written again
function hasChecksum(entry) {
	return entry.crc32 !== 0 || !entry.uncompressedSize;
}

function getEntryData(entry, password) {
	return entry.getData(new Uint8ArrayWriter(), { password, checkCrc32: hasChecksum(entry) });
}

async function getText(entry, password) {
	return entry.uncompressedSize ? entry.getData(new TextWriter(), { password, checkCrc32: hasChecksum(entry) }) : "";
}

async function getZipScript() {
	return (await import("../lib/zip-script.js")).default;
}

function parseManifest(text) {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function isContainer(name) {
	return REGEXP_INDEX.test(name) || REGEXP_STYLESHEET.test(name);
}

function isText(name) {
	return ["html", "css", "js", "json", "svg"].includes(getExtension(name));
}

function encodeText(text) {
	return new TextEncoder().encode(text);
}

function getASCII(data, offset, length) {
	return String.fromCharCode(...data.subarray(offset, offset + length));
}

function getView(data) {
	return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function concatArrays(arrays) {
	const result = new Uint8Array(arrays.reduce((length, array) => length + array.length, 0));
	let offset = 0;
	arrays.forEach(array => {
		result.set(array, offset);
		offset += array.length;
	});
	return result;
}

