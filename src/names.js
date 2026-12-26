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

const REGEXP_INDEX = /(^|\/)index\.html$/;
// SingleFileZ named it "index.json" until 2021
const REGEXP_MANIFEST = /(^|\/)(?:manifest|index)\.json$/;
const EMPTY_RESOURCE = "data:,";
const KINDS = [
	["font", ["woff", "woff2", "ttf", "otf", "eot"]],
	["image", ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "ico", "bmp", "tif", "tiff", "heif", "heic", "jxl", "apng"]],
	["media", ["mp4", "webm", "ogv", "avi", "mpeg", "mov", "ts", "3gp", "3g2", "mp3", "oga", "ogg", "weba", "wav", "opus", "mid", "midi", "m4a", "aac"]],
	["stylesheet", ["css"]],
	["script", ["js"]]
];
const ERROR_MULTIPAGE = "multipage-archive";
const ERROR_PASSWORD = "invalid-password";
const ERROR_FORMAT = "invalid-format";
const ERROR_UNSUPPORTED = "unsupported-archive";

export { getKind, getExtension, getPlaceholder, createError, REGEXP_INDEX, REGEXP_MANIFEST, ERROR_MULTIPAGE, ERROR_PASSWORD, ERROR_FORMAT, ERROR_UNSUPPORTED };

function getKind(name) {
	if (REGEXP_INDEX.test(name)) {
		return "page";
	}
	if (REGEXP_MANIFEST.test(name)) {
		return "manifest";
	}
	const extension = getExtension(name);
	const kind = KINDS.find(([, extensions]) => extensions.includes(extension));
	return kind ? kind[0] : "other";
}

function getExtension(name) {
	const match = name.match(/\.([^./]+)$/);
	return match ? match[1].toLowerCase() : "";
}

function getPlaceholder(name, dimensions) {
	if (getKind(name) == "image" && dimensions && dimensions.width && dimensions.height) {
		const { width, height } = dimensions;
		return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`);
	}
	return EMPTY_RESOURCE;
}

function createError(code, cause) {
	const error = new Error(code, { cause });
	error.code = code;
	return error;
}
