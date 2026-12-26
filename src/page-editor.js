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

import { createError, ERROR_FORMAT } from "./names.js";
import { scanDataURIs, getTemplate, restoreData, restoreTemplate, decodeBytes, isValidUTF8, unescapeHTML } from "./data-uris.js";

const PAGE_NAME = "index.html";
const HTML_DETECTION_LENGTH = 65536;
const REGEXP_HTML = /<(?:!doctype\s+html|html|head|body|meta|title|link|style|img|div|p)[\s>/]/i;
const REGEXP_ARCHIVE = /<div id=["']?sfz-wait-message/i;
const REGEXP_SAVED_URL = /<!--\s+Page saved with SingleFile\s+url: (\S+)/;
const REGEXP_TITLE = /<title(?:\s[^>]*)?>([^<]*)<\/title/i;

export { openPage, savePage };

function openPage(data) {
	const html = decodeBytes(data);
	if (!REGEXP_HTML.test(html.slice(0, HTML_DETECTION_LENGTH)) || REGEXP_ARCHIVE.test(html)) {
		throw createError(ERROR_FORMAT);
	}
	const scan = scanDataURIs([{ name: PAGE_NAME, type: "html", data }]);
	const templateData = getTemplate(scan.containers.get(PAGE_NAME));
	const text = isValidUTF8(templateData) ? new TextDecoder().decode(templateData) : decodeBytes(templateData);
	const titleMatch = text.match(REGEXP_TITLE);
	const urlMatch = text.match(REGEXP_SAVED_URL);
	return {
		isPlainPage: true,
		size: data.length,
		scan,
		options: {},
		pageData: { title: titleMatch ? unescapeHTML(titleMatch[1]).trim() : "" },
		url: urlMatch ? urlMatch[1] : "",
		entries: [{
			name: PAGE_NAME,
			kind: "page",
			size: data.length,
			compressedSize: templateData.length,
			isPage: true,
			getData: () => data,
			getTextData: () => templateData
		}]
	};
}

function savePage(page, { removed, replaced = new Map() } = {}) {
	const replacement = replaced.get(PAGE_NAME);
	if (replacement && !replacement.isTemplate) {
		return { data: replacement.data, warnings: [] };
	}
	const container = page.scan.containers.get(PAGE_NAME);
	const changes = { removed, replaced };
	return {
		data: replacement ? restoreTemplate(page.scan, container, replacement.data, changes) : restoreData(page.scan, container, changes),
		warnings: []
	};
}
