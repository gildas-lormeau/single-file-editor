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

import { getExtension, getKind, getPlaceholder } from "./names.js";

const BYTE_ENCODING = "x-user-defined";
const REGEXP_TAG_NAME = /[^\s/>]+/y;
const REGEXP_SPACES = /[\s/]*/y;
const REGEXP_ATTRIBUTE_NAME = /[^\s/>][^\s/>=]*/y;
const REGEXP_ATTRIBUTE_VALUE = /\s*=\s*/y;
const REGEXP_UNQUOTED_VALUE_END = /[\s>]/g;
const REGEXP_BASE64_END = /[^A-Za-z0-9+/=%]/g;
const REGEXP_DATA_URI = /data:/i;
const REGEXP_DATA_URI_START = /data:/gi;
const REGEXP_CSS_URL = /url\(\s*(&quot;|&#34;|&#39;|&apos;|"|')?(?=data:)/gi;
const REGEXP_EMPTY_SVG = /^\s*<svg[^>]*(?:\/>|>\s*<\/svg>)\s*$/;
const REGEXP_NAME_PRECEDING = /[\w/.-]/;
const REGEXP_URI_PRECEDING = /[\s"'(,;]/;
const REGEXP_ESCAPED_URI_PRECEDING = /[\s"'(,;=]/;
const URL_ATTRIBUTE_NAMES = ["src", "href", "xlink:href", "poster", "data", "background"];
const SRCSET_ATTRIBUTE_NAMES = ["srcset", "imagesrcset"];
const RAW_TEXT_TAG_NAMES = ["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"];
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const MIME_TYPES = {
	png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", ico: "image/x-icon", bmp: "image/bmp", tiff: "image/tiff", heic: "image/heic", heif: "image/heif", jxl: "image/jxl", apng: "image/apng",
	woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf", eot: "application/vnd.ms-fontobject",
	mp4: "video/mp4", webm: "video/webm", ogv: "video/ogg", mov: "video/quicktime", mp3: "audio/mpeg", oga: "audio/ogg", wav: "audio/wav", weba: "audio/webm", m4a: "audio/mp4", aac: "audio/aac", opus: "audio/opus", flac: "audio/flac",
	css: "text/css", js: "text/javascript", html: "text/html", pdf: "application/pdf", json: "application/json", txt: "text/plain", xml: "text/xml", vtt: "text/vtt"
};
const MIME_TYPE_ALIASES = {
	"image/jpg": "jpg", "image/pjpeg": "jpg", "image/vnd.microsoft.icon": "ico", "image/tif": "tiff",
	"application/font-woff2": "woff2", "application/x-font-woff2": "woff2", "application/font-woff": "woff", "application/x-font-woff": "woff", "font/x-woff": "woff", "application/x-font-ttf": "ttf", "application/font-ttf": "ttf", "application/x-font-truetype": "ttf", "font/truetype": "ttf", "font/sfnt": "ttf", "application/font-sfnt": "ttf", "application/x-font-opentype": "otf", "application/x-font-otf": "otf", "font/opentype": "otf",
	"audio/mp3": "mp3", "audio/ogg": "oga", "audio/x-wav": "wav", "audio/x-m4a": "m4a",
	"application/javascript": "js", "application/x-javascript": "js", "application/xhtml+xml": "html", "application/xml": "xml"
};
const REGEXP_NAME = /(?:images|fonts|media|stylesheets|scripts|frames|files|data)\/\d+\.\w+/g;
const REGEXP_CSS_ESCAPE_OR_END = /\\(?:[0-9a-f]{1,6}(?:\r\n|\s)?|[\s\S])|[\s)]/gi;
const REGEXP_DATA_URI_HEADER = /data:([\w.+-]+\/[\w.+-]+)?((?:;(?!base64,)[^;,"'\s)&]*)*)(;base64)?,/iy;
const FOLDERS = { image: "images", font: "fonts", media: "media", stylesheet: "stylesheets", script: "scripts", page: "frames" };
const EMPTY_RESOURCE = "data:,";
const CONTEXT_LENGTH = 16;
const CONTAINER_TYPES = { svg: "svg", css: "css", html: "html" };

export { scanDataURIs, getTemplate, restoreData, restoreTemplate, getContainerType, decodeBytes, encodeBytes, isValidUTF8, unescapeHTML };

// containers: [{ name, type, data }], names are given in the order of the document, and none of
// them is already present in the text of a container
function scanDataURIs(containers, folder) {
	const resources = new Map();
	const existingNames = new Set();
	const scannedContainers = new Map(containers.map(({ name, type, data }) => [name, scanContainer(name, type, data)]));
	const indexes = {};
	const names = new Map();
	resources.forEach(resource => {
		resource.name = getResourceName(resource, folder || FOLDERS[resource.kind] || "files", indexes, existingNames);
		names.set(resource.name, resource);
	});
	resources.forEach(resource => resource.containerNames = [...new Set(resource.parents.map(parent => parent.name))]);
	return { containers: scannedContainers, resources: names };

	function scanContainer(name, type, data) {
		const container = { name, data, text: decodeBytes(data) };
		scan(container, type);
		return container;
	}

	function scan(container, type) {
		const { text } = container;
		(text.match(REGEXP_NAME) || []).forEach(name => existingNames.add(name));
		container.references = [];
		for (const { start, end, isAttribute, isCSS } of findDataURIs(text, type)) {
			const uri = text.slice(start, end);
			let resource = parseDataURI(uri, isAttribute, isCSS);
			if (!resource) {
				continue;
			}
			const key = resource.header + "," + resource.text;
			if (resources.has(key)) {
				resource = resources.get(key);
			} else {
				resources.set(key, resource);
				if (CONTAINER_TYPES[resource.extension]) {
					scan(resource, CONTAINER_TYPES[resource.extension]);
				}
			}
			resource.count++;
			resource.storedSize += uri.length;
			resource.parents.push(container);
			container.references.push({ start, end, resource, uri });
		}
	}
}

function getTemplate({ text, data, references }) {
	if (!references.length) {
		return data;
	}
	let template = "";
	let offset = 0;
	references.forEach(({ start, end, resource }) => {
		template += text.slice(offset, start) + resource.name;
		offset = end;
	});
	return encodeBytes(template + text.slice(offset));
}

// the data of a container with the changes applied, every other byte is kept
function restoreData(scan, container, changes) {
	return createRestorer(scan, changes).restoreContainer(container);
}

// the same from a template whose text was edited: the names are replaced wherever they are, and a
// data URI keeps its original writing where the text before it did not change
function restoreTemplate(scan, container, data, changes) {
	return createRestorer(scan, changes).restoreTemplate(container, data);
}

function createRestorer(scan, { removed = new Map(), replaced = new Map() } = {}) {
	const updatedURIs = new Map();
	return {
		restoreContainer: container => restoreContainer(container, []),
		restoreTemplate: (container, data) => restoreEditedTemplate(container, data, [])
	};

	function restoreContainer({ text, data, references }, openNames) {
		let restoredText = "";
		let offset = 0;
		references.forEach(({ start, end, resource }) => {
			const uri = getUpdatedURI(resource, openNames);
			if (uri !== undefined) {
				restoredText += text.slice(offset, start) + uri;
				offset = end;
			}
		});
		return offset ? encodeBytes(restoredText + text.slice(offset)) : data;
	}

	function restoreEditedTemplate(container, data, openNames) {
		const originalURIs = getOriginalURIs(container);
		return encodeBytes(decodeBytes(data).replace(REGEXP_NAME, (name, offset, text) => {
			const resource = scan.resources.get(name);
			if (!resource || REGEXP_NAME_PRECEDING.test(text.charAt(offset - 1))) {
				return name;
			}
			const uri = getUpdatedURI(resource, openNames);
			return uri === undefined ? originalURIs.get(getContextKey(name, text, offset)) || getBase64URI(resource) : uri;
		}));
	}

	function getUpdatedURI(resource, openNames) {
		const { name } = resource;
		if (openNames.includes(name)) {
			return EMPTY_RESOURCE;
		}
		if (!updatedURIs.has(name)) {
			updatedURIs.set(name, createUpdatedURI(resource, openNames.concat(name)));
		}
		return updatedURIs.get(name);
	}

	function createUpdatedURI(resource, openNames) {
		const { name, header, mimeType, data } = resource;
		if (removed.has(name)) {
			return getPlaceholder(name, removed.get(name));
		}
		const replacement = replaced.get(name);
		if (replacement) {
			const { extension, isTemplate } = replacement;
			const newData = isTemplate ? restoreEditedTemplate(resource, replacement.data, openNames) : replacement.data;
			const newMimeType = extension && extension != getExtension(name) && MIME_TYPES[extension];
			return getBase64URI({ header: newMimeType && newMimeType != mimeType ? "data:" + newMimeType : header, data: newData });
		}
		const newData = restoreContainer(resource, openNames);
		return newData == data ? undefined : getBase64URI({ header, data: newData });
	}
}

function getOriginalURIs({ data, references }) {
	const uris = new Map();
	const template = decodeBytes(getTemplate({ text: decodeBytes(data), data, references }));
	let position = 0;
	references.forEach(({ resource, uri }) => {
		position = template.indexOf(resource.name, position);
		const key = getContextKey(resource.name, template, position);
		uris.set(key, uris.has(key) && uris.get(key) != uri ? undefined : uri);
		position += resource.name.length;
	});
	return uris;
}

function getContextKey(name, text, offset) {
	return name + " " + text.slice(Math.max(0, offset - CONTEXT_LENGTH), offset);
}

function getBase64URI({ header, data }) {
	return header + ";base64," + encodeBase64(data);
}

function getContainerType(name) {
	return CONTAINER_TYPES[getExtension(name)];
}

function findDataURIs(html, type) {
	const uris = [];
	const addRange = (start, end, isCSS = false) => {
		if (end > start && (!uris.length || start >= uris[uris.length - 1].end)) {
			uris.push({ start, end, isCSS, isAttribute: false });
		}
	};
	if (type == "css") {
		scanStylesheet(0, html.length);
		return uris;
	}
	let offset = html.indexOf("<");
	while (offset != -1) {
		if (html.startsWith("<!--", offset)) {
			offset = findEnd(html, "-->", offset + 2);
		} else if (/[a-z]/i.test(html.charAt(offset + 1))) {
			offset = scanTag(offset + 1);
		} else if (/[!?/]/.test(html.charAt(offset + 1))) {
			offset = findEnd(html, ">", offset + 1);
		} else {
			offset++;
		}
		offset = html.indexOf("<", offset);
	}
	return uris;

	function containsDataURI(start, end) {
		return end - start >= 5 && REGEXP_DATA_URI.test(html.slice(start, end));
	}

	function scanTag(start) {
		const tagName = matchAt(REGEXP_TAG_NAME, html, start)[0].toLowerCase();
		let offset = start + tagName.length;
		for (; ;) {
			offset += matchAt(REGEXP_SPACES, html, offset)[0].length;
			if (offset >= html.length) {
				return offset;
			}
			if (html.charAt(offset) == ">") {
				offset++;
				break;
			}
			const name = matchAt(REGEXP_ATTRIBUTE_NAME, html, offset)[0];
			offset += name.length;
			const valueMatch = matchAt(REGEXP_ATTRIBUTE_VALUE, html, offset);
			if (valueMatch) {
				offset += valueMatch[0].length;
				const quote = html.charAt(offset);
				let end;
				if (quote == "\"" || quote == "'") {
					offset++;
					end = html.indexOf(quote, offset);
					if (end == -1) {
						return html.length;
					}
				} else {
					end = searchFrom(REGEXP_UNQUOTED_VALUE_END, html, offset, html.length);
				}
				scanAttribute(name.toLowerCase(), offset, end);
				offset = end + (quote == "\"" || quote == "'" ? 1 : 0);
			}
		}
		if (tagName == "plaintext") {
			return html.length;
		}
		if (RAW_TEXT_TAG_NAMES.includes(tagName)) {
			const regexpEndTag = new RegExp("</" + tagName + "(?=[\\s/>])", "gi");
			const end = searchFrom(regexpEndTag, html, offset, html.length);
			if (tagName == "style") {
				scanStylesheet(offset, end);
			}
			return end;
		}
		return offset;
	}

	function scanAttribute(name, start, end) {
		if (!containsDataURI(start, end)) {
			return;
		}
		const firstURI = uris.length;
		if (URL_ATTRIBUTE_NAMES.includes(name)) {
			while (/\s/.test(html.charAt(start)) && start < end) {
				start++;
			}
			while (/\s/.test(html.charAt(end - 1)) && start < end) {
				end--;
			}
			if (/^data:/i.test(html.slice(start, start + 5))) {
				addRange(start, end);
			}
		} else if (SRCSET_ATTRIBUTE_NAMES.includes(name)) {
			scanBase64URIs(start, end, REGEXP_URI_PRECEDING);
		} else if (name == "srcdoc") {
			scanBase64URIs(start, end, REGEXP_ESCAPED_URI_PRECEDING);
		} else {
			scanStylesheet(start, end);
		}
		for (let index = firstURI; index < uris.length; index++) {
			uris[index].isAttribute = true;
		}
	}

	function scanStylesheet(start, end) {
		if (!containsDataURI(start, end)) {
			return;
		}
		const ranges = [];
		REGEXP_CSS_URL.lastIndex = start;
		let match;
		while ((match = REGEXP_CSS_URL.exec(html)) && match.index < end) {
			const [text, quote] = match;
			const uriStart = match.index + text.length;
			const uriEnd = quote ? findCSSStringEnd(quote, uriStart, end) : findCSSUnquotedEnd(uriStart, end);
			ranges.push([uriStart, uriEnd]);
			REGEXP_CSS_URL.lastIndex = uriEnd;
		}
		let offset = start;
		ranges.forEach(([uriStart, uriEnd]) => {
			scanBase64URIs(offset, uriStart, REGEXP_URI_PRECEDING);
			addRange(uriStart, uriEnd, true);
			offset = uriEnd;
		});
		scanBase64URIs(offset, end, REGEXP_URI_PRECEDING);
	}

	function findCSSUnquotedEnd(start, end) {
		let position = start;
		do {
			position = searchFrom(REGEXP_CSS_ESCAPE_OR_END, html, position, end);
			if (position == end || html.charAt(position) != "\\") {
				return position;
			}
			position = REGEXP_CSS_ESCAPE_OR_END.lastIndex;
		} while (position < end);
		return end;
	}

	function findCSSStringEnd(quote, start, end) {
		let position = html.indexOf(quote, start);
		while (position != -1 && position < end && isEscapedCharacter(position)) {
			position = html.indexOf(quote, position + 1);
		}
		return position == -1 || position > end ? end : position;
	}

	function isEscapedCharacter(position) {
		let count = 0;
		while (html.charAt(position - count - 1) == "\\") {
			count++;
		}
		return count % 2 == 1;
	}

	function scanBase64URIs(start, end, regexpPreceding) {
		if (!containsDataURI(start, end)) {
			return;
		}
		REGEXP_DATA_URI_START.lastIndex = start;
		let match;
		while ((match = REGEXP_DATA_URI_START.exec(html)) && match.index < end) {
			const header = matchAt(REGEXP_DATA_URI_HEADER, html, match.index);
			if (header && header[3] && (match.index == start || regexpPreceding.test(html.charAt(match.index - 1)))) {
				const uriEnd = searchFrom(REGEXP_BASE64_END, html, match.index + header[0].length, end);
				addRange(match.index, uriEnd);
				REGEXP_DATA_URI_START.lastIndex = uriEnd;
			}
		}
	}
}

function parseDataURI(uri, isAttribute, isCSS) {
	let value = isAttribute ? unescapeHTML(uri, encodeCodePoint) : uri;
	if (isCSS) {
		value = unescapeCSS(value);
	}
	const match = matchAt(REGEXP_DATA_URI_HEADER, value, 0);
	if (!match || !match[1]) {
		return;
	}
	const [prefix, mimeType, parameters, base64] = match;
	const payload = value.slice(prefix.length);
	let data;
	try {
		data = base64 ? decodeBase64(payload) : decodePercents(payload);
	} catch {
		return;
	}
	const type = mimeType.toLowerCase();
	const extension = MIME_TYPE_ALIASES[type] || Object.keys(MIME_TYPES).find(extension => MIME_TYPES[extension] == type) || "bin";
	if (!data.length || (extension == "svg" && data.length < 1024 && REGEXP_EMPTY_SVG.test(decodeBytes(data)))) {
		return;
	}
	const kind = getKind("file." + extension);
	return { header: "data:" + mimeType + parameters.replace(/;+$/, ""), mimeType: type, extension, kind: extension == "html" ? "page" : kind, data, text: decodeBytes(data), references: [], count: 0, storedSize: 0, parents: [] };
}

function getResourceName({ extension }, folder, indexes, existingNames) {
	let name;
	do {
		indexes[folder] = (indexes[folder] || 0) + 1;
		name = folder + "/" + indexes[folder] + "." + extension;
	} while (existingNames.has(name));
	return name;
}

function matchAt(regexp, text, offset) {
	regexp.lastIndex = offset;
	return regexp.exec(text);
}

function findEnd(text, terminator, offset) {
	const position = text.indexOf(terminator, offset);
	return position == -1 ? text.length : position + terminator.length;
}

function searchFrom(regexp, text, offset, end) {
	regexp.lastIndex = offset;
	const match = regexp.exec(text);
	return match && match.index < end ? match.index : end;
}

function decodeBytes(data) {
	return new TextDecoder(BYTE_ENCODING).decode(data);
}

function encodeBytes(text) {
	const data = new Uint8Array(text.length);
	for (let index = 0; index < text.length; index++) {
		data[index] = text.charCodeAt(index);
	}
	return data;
}

function isValidUTF8(data) {
	try {
		new TextDecoder("utf-8", { fatal: true }).decode(data);
		return true;
	} catch {
		return false;
	}
}

function decodeBase64(payload) {
	const text = atob(payload.includes("%") ? decodeURIComponent(payload) : payload);
	return encodeBytes(text);
}

function encodeBase64(data) {
	let text = "";
	for (let offset = 0; offset < data.length; offset += 8190) {
		text += btoa(String.fromCharCode(...data.subarray(offset, offset + 8190)));
	}
	return text;
}

function decodePercents(payload) {
	return encodeBytes(payload.replace(/%([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))));
}

function unescapeHTML(value, getCharacter = String.fromCodePoint) {
	return value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_, decimal, hexadecimal, name) =>
		name ? ENTITIES[name.toLowerCase()] : getCharacter(decimal ? Number(decimal) : parseInt(hexadecimal, 16)));
}

function unescapeCSS(value) {
	return value.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|\s)?|\r\n|([\s\S]))/gi, (_, code, character) =>
		code ? encodeCodePoint(parseInt(code, 16)) : character && !/[\n\r\f]/.test(character) ? character : "");
}

function encodeCodePoint(codePoint) {
	return String.fromCharCode(...new TextEncoder().encode(String.fromCodePoint(codePoint)));
}
