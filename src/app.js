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

import { openDocument, saveDocument, getCurrentData, getCurrentTextData } from "./editor.js";
import { getKind, getExtension, ERROR_MULTIPAGE, ERROR_PASSWORD } from "./names.js";
import { isValidUTF8 } from "./data-uris.js";
import * as core from "../lib/core.js";

const GROUPS = [["page", "Pages"], ["image", "Images"], ["font", "Fonts"], ["stylesheet", "Stylesheets"], ["script", "Scripts"], ["media", "Audio and video"], ["other", "Other files"]];
const FORBIDDEN_NAMES = ["page.pdf", "sfz-pages.json"];
const EXTENSION_ALIASES = { jpeg: "jpg" };
const URL_REVOCATION_DELAY = 60000;
const REGEXP_ARCHIVE_EXTENSION = /((?:\.u)?\.zip(?:\.html?)?|\.[^.]*)$/i;
const READ_ONLY_MESSAGE = "Part of this file is not recognized and would be lost in a copy. You can extract its files, but not save it.";
const ERROR_MESSAGES = {
	[ERROR_MULTIPAGE]: "This file holds several pages. Only files holding one page can be edited for now.",
	"invalid-format": "This file is not an HTML page, or not a page saved by SingleFile as a self-extracting or ZIP file."
};

const elements = Object.fromEntries([...document.querySelectorAll("[id]")].map(element => [element.id, element]));
let archive, filename, changes, previewURL, thumbnailURLs = [];

globalThis.zip = core;
elements.open.addEventListener("click", async () => {
	const [file] = await pickFiles();
	await openFile(file);
});
elements.add.addEventListener("click", async () => addFiles(await pickFiles({ multiple: true })));
elements.reset.addEventListener("click", () => {
	resetChanges();
	showMessage();
	render();
});
elements.save.addEventListener("click", () => run(save));
elements.preview.addEventListener("click", () => run(preview));
elements["preview-close"].addEventListener("click", () => elements["preview-dialog"].close());
elements["preview-dialog"].addEventListener("close", () => {
	elements["preview-content"].replaceChildren();
	URL.revokeObjectURL(previewURL);
});
addEventListener("dragover", event => {
	event.preventDefault();
	document.body.classList.add("dragging");
});
addEventListener("dragleave", event => {
	if (!event.relatedTarget) {
		document.body.classList.remove("dragging");
	}
});
addEventListener("drop", event => {
	event.preventDefault();
	document.body.classList.remove("dragging");
	const [file] = event.dataTransfer.files;
	if (file && !document.querySelector("dialog[open]")) {
		openFile(file);
	}
});
addEventListener("beforeunload", event => {
	if (changes && countChanges()) {
		event.preventDefault();
	}
});

async function openFile(file) {
	if (changes && countChanges() && !confirm("Your changes to the current file are not saved. Open another file?")) {
		return;
	}
	await run(async () => {
		const data = new Uint8Array(await file.arrayBuffer());
		const openedArchive = await openWithPassword(data);
		if (openedArchive) {
			archive = openedArchive;
			filename = file.name;
			resetChanges();
			showMessage(archive.isReadOnly ? READ_ONLY_MESSAGE : "", true);
			render();
		}
	});
}

async function openWithPassword(data) {
	let password;
	for (; ;) {
		try {
			return await openDocument(data, { password });
		} catch (error) {
			if (error.code != ERROR_PASSWORD) {
				throw error;
			}
			password = await askPassword(password !== undefined);
			if (password === undefined) {
				return;
			}
		}
	}
}

function askPassword(isRetry) {
	const dialog = elements["password-dialog"];
	elements["password-error"].hidden = !isRetry;
	elements.password.value = "";
	dialog.returnValue = "";
	dialog.querySelector("form").onkeydown = event => {
		if (event.key == "Enter") {
			event.preventDefault();
			dialog.close("open");
		}
	};
	dialog.showModal();
	return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue == "open" ? elements.password.value : undefined), { once: true }));
}

function resetChanges() {
	changes = { removed: new Map(), replaced: new Map(), added: new Map() };
}

function countChanges() {
	return changes.removed.size + changes.replaced.size + changes.added.size;
}

function render() {
	thumbnailURLs.forEach(url => URL.revokeObjectURL(url));
	thumbnailURLs = [];
	elements.welcome.hidden = true;
	elements.archive.hidden = elements.actions.hidden = false;
	elements.add.hidden = Boolean(archive.isPlainPage);
	elements.title.textContent = archive.pageData.title || filename;
	elements.details.textContent = [archive.url, formatSize(archive.size), ...getFormatLabels(archive)].filter(Boolean).join(" · ");
	const rows = archive.files
		.concat([...changes.added].map(([name, data]) => ({ name, kind: getKind(name), size: data.length, compressedSize: data.length, isAdded: true, getData: () => data, getTextData: () => data })));
	elements.groups.replaceChildren(...GROUPS.map(([kind, label]) => renderGroup(kind, label, rows.filter(row => row.kind == kind))).filter(Boolean));
	const count = countChanges();
	elements.summary.textContent = count ? count + (count == 1 ? " change" : " changes") : "No change";
	elements.reset.disabled = !count;
	elements.save.disabled = !count || Boolean(archive.isReadOnly);
	elements.preview.disabled = Boolean(archive.isReadOnly);
}

function renderGroup(kind, label, rows) {
	if (!rows.length) {
		return;
	}
	const size = rows.filter(row => !changes.removed.has(row.name)).reduce((total, row) => total + getNewSize(row), 0);
	const title = createElement("h3", {}, label + " ", createElement("span", {}, rows.length + " · " + formatSize(size)));
	const header = createElement("div", { className: "group-header" }, title);
	const removableRows = rows.filter(row => !row.isPage && !changes.removed.has(row.name));
	if (removableRows.length > 1 && kind != "page") {
		header.append(createButton("Remove all", async () => {
			for (const row of removableRows) {
				await removeEntry(row);
			}
			render();
		}, "Remove all: " + label));
	}
	rows.sort((left, right) => getNewSize(right) - getNewSize(left));
	return createElement("section", { className: "group" }, header, ...rows.map(renderEntry));
}

function renderEntry(row) {
	const { name, isPage, isAdded, kind } = row;
	const isRemoved = changes.removed.has(name);
	const isReplaced = changes.replaced.has(name);
	const actions = createElement("div", { className: "entry-actions" });
	if (isRemoved || isReplaced) {
		actions.append(createButton("Undo", () => {
			changes.removed.delete(name);
			changes.replaced.delete(name);
			render();
		}, "Undo the change of " + name));
	}
	if (!isRemoved) {
		if (["page", "stylesheet", "script"].includes(kind) || ["svg", "txt", "md", "json", "xml", "vtt"].includes(getExtension(name))) {
			actions.append(createButton("Edit", () => editText(row), "Edit " + name));
		}
		if (!isAdded && !isPage) {
			actions.append(createButton("Replace", () => replaceEntry(row), "Replace " + name));
		}
		actions.append(createButton("Extract", async () => download(await getCurrentData(archive, row, changes), name.split("/").pop()), "Extract " + name));
		if (!isPage) {
			actions.append(createButton("Remove", async () => {
				await removeEntry(row);
				render();
			}, "Remove " + name));
		}
	}
	const thumbnail = kind == "image" && !isRemoved ? createElement("img", { className: "thumbnail", alt: "" }) : createElement("span");
	if (kind == "image" && !isRemoved) {
		showThumbnail(thumbnail, row);
	}
	const className = "entry" + (isRemoved ? " removed" : isReplaced || isAdded ? " changed" : "");
	return createElement("div", { className },
		thumbnail,
		createElement("div", {},
			createElement("div", { className: "name", title: name }, name),
			createElement("div", { className: "source", title: row.url || "" }, isRemoved ? "Removed" : isReplaced ? "Replaced" : isAdded ? "Added" : getSource(row))),
		createElement("div", { className: "size" }, formatSize(getNewSize(row))),
		actions);
}

function getSource({ url, count, containerNames = [] }) {
	return [
		!archive.isPlainPage && containerNames.length && "Embedded in " + (containerNames.length > 1 ? containerNames.length + " files" : containerNames[0]),
		archive.isPlainPage && containerNames.length && containerNames[0] != "index.html" && "Embedded in " + containerNames[0],
		count > 1 && "used " + count + " times",
		url
	].filter(Boolean).join(", ");
}

async function showThumbnail(image, row) {
	try {
		const extension = (changes.replaced.get(row.name) || {}).extension || getExtension(row.name);
		const url = URL.createObjectURL(new Blob([await getCurrentData(archive, row, changes)], { type: extension == "svg" ? "image/svg+xml" : "" }));
		thumbnailURLs.push(url);
		image.src = url;
	} catch (error) {
		console.warn(error); // eslint-disable-line no-console
	}
}

async function removeEntry(row) {
	if (row.isAdded) {
		changes.added.delete(row.name);
	} else {
		const dimensions = row.kind == "image" ? await getDimensions(row) : undefined;
		changes.replaced.delete(row.name);
		changes.removed.set(row.name, dimensions);
	}
}

async function getDimensions(row) {
	const url = URL.createObjectURL(new Blob([await row.getData()], { type: getExtension(row.name) == "svg" ? "image/svg+xml" : "" }));
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return { width: image.naturalWidth, height: image.naturalHeight };
	} catch {
		return undefined;
	} finally {
		URL.revokeObjectURL(url);
	}
}

async function replaceEntry(row) {
	const [file] = await pickFiles();
	const newExtension = getExtension(file.name);
	const extension = EXTENSION_ALIASES[newExtension] || newExtension;
	if (getKind("file." + extension) != getKind("file." + getExtension(row.name))) {
		showMessage("“" + file.name + "” cannot take the place of “" + row.name + "”: it is another type of file.", true);
		return;
	}
	changes.replaced.set(row.name, { data: new Uint8Array(await file.arrayBuffer()), extension: row.kind == "image" || row.kind == "font" || row.kind == "media" ? extension : undefined });
	showMessage();
	render();
}

async function addFiles(files) {
	const messages = [];
	for (const file of files) {
		if (FORBIDDEN_NAMES.includes(file.name) || changes.added.has(file.name) || archive.entries.some(entry => entry.name == file.name)) {
			messages.push("“" + file.name + "” is already the name of a file of this archive.");
		} else {
			changes.added.set(file.name, new Uint8Array(await file.arrayBuffer()));
		}
	}
	showMessage(messages.join("\n"), true);
	render();
}

async function editText(row) {
	const { name } = row;
	const textData = await getCurrentTextData(archive, row, changes);
	if (!isValidUTF8(textData)) {
		showMessage("The text of “" + name + "” is not in UTF-8, it cannot be edited here.", true);
		return;
	}
	const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(textData);
	const hasCRLF = text.includes("\r\n") && !/[^\r]\n/.test(text);
	elements["text-name"].textContent = name;
	elements["text-help"].hidden = ![...archive.scan.resources.keys()].some(resourceName => text.includes(resourceName));
	elements.text.value = text;
	const initialValue = elements.text.value;
	elements["text-dialog"].showModal();
	elements.text.setSelectionRange(0, 0);
	elements["text-cancel"].onclick = () => elements["text-dialog"].close();
	elements["text-apply"].onclick = () => {
		elements["text-dialog"].close();
		if (elements.text.value != initialValue) {
			const data = new TextEncoder().encode(hasCRLF ? elements.text.value.replaceAll("\n", "\r\n") : elements.text.value);
			if (row.isAdded) {
				changes.added.set(name, data);
			} else {
				changes.replaced.set(name, { ...changes.replaced.get(name), data, isTemplate: true });
			}
			render();
		}
	};
}

async function save() {
	const { data, warnings } = await saveDocument(archive, changes);
	const newFilename = filename.replace(REGEXP_ARCHIVE_EXTENSION, " (edited)$1");
	download(data, newFilename);
	showMessage(["Saved as “" + newFilename + "”: " + formatSize(data.length) + " instead of " + formatSize(archive.size) + ".",
		...warnings.map(getWarningMessage)].join("\n"));
	archive = await openDocument(data, { password: archive.options.password });
	resetChanges();
	render();
}

async function preview() {
	const { data } = await saveDocument(archive, changes);
	const content = archive.isPlainPage ? data : new TextEncoder().encode(await getArchiveContent(data));
	const type = archive.isPlainPage && !isValidUTF8(data) ? "text/html" : "text/html;charset=utf-8";
	previewURL = URL.createObjectURL(new Blob([content], { type }));
	// the frame is a new one each time: Firefox sometimes stays on the empty page of a frame that
	// is already in the document when its URL is set
	const frame = createElement("iframe", { title: "Preview of the page", src: previewURL });
	frame.setAttribute("sandbox", "");
	elements["preview-content"].replaceChildren(frame);
	elements["preview-dialog"].showModal();
}

async function getArchiveContent(data) {
	const { docContent } = await core.extract(new Blob([data]), { password: archive.options.password, noBlobURL: true, zipOptions: { useWebWorkers: false } });
	return docContent;
}

async function run(action) {
	document.body.classList.add("busy");
	try {
		await action();
	} catch (error) {
		console.error(error); // eslint-disable-line no-console
		showMessage(ERROR_MESSAGES[error.code] || "Something went wrong, no file was saved: " + error.message, true);
	} finally {
		document.body.classList.remove("busy");
	}
}

function getNewSize(row) {
	const replacement = changes.replaced.get(row.name);
	return replacement ? row.count ? Math.ceil(replacement.data.length / 3) * 4 * row.count : replacement.data.length : row.compressedSize;
}

function getFormatLabels({ options, isPlainPage }) {
	return isPlainPage ? ["HTML"] : [
		options.selfExtractingArchive ? options.extractDataFromPage ? "Self-extracting (universal)" : "Self-extracting" : "ZIP",
		options.embeddedImage && "also a PNG image",
		options.embeddedPdf && "also a PDF document",
		options.password && "password protected"
	];
}

function getWarningMessage({ code, name, container }) {
	if (code == "face-dropped") {
		return "The " + (name == "embeddedPdf" ? "PDF document" : "PNG image") + " held by this file cannot be kept.";
	}
	return "The name “" + name + "” is already used as a link in “" + container + "”: the page may display this file instead.";
}

function pickFiles({ multiple = false } = {}) {
	const input = elements["file-input"];
	input.value = "";
	input.multiple = multiple;
	input.click();
	return new Promise(resolve => input.onchange = () => resolve([...input.files]));
}

function download(data, name) {
	const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
	createElement("a", { href: url, download: name }).click();
	setTimeout(() => URL.revokeObjectURL(url), URL_REVOCATION_DELAY);
}

function showMessage(text = "", isError = false) {
	elements.message.hidden = !text;
	elements.message.textContent = text;
	elements.message.classList.toggle("error", isError);
}

function formatSize(size) {
	return size < 1000 ? size + " B" : size < 1e6 ? (size / 1e3).toFixed(1) + " kB" : (size / 1e6).toFixed(1) + " MB";
}

function createButton(label, onclick, title) {
	return createElement("button", { type: "button", title, ariaLabel: title, onclick }, label);
}

function createElement(tagName, properties = {}, ...children) {
	const element = Object.assign(document.createElement(tagName), properties);
	element.append(...children);
	return element;
}
