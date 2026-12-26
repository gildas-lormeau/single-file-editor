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

import { openArchive, saveArchive } from "./archive-editor.js";
import { openPage, savePage } from "./page-editor.js";
import { getTemplate, restoreData, restoreTemplate } from "./data-uris.js";
import { ERROR_FORMAT } from "./names.js";

export { openDocument, saveDocument, getCurrentData, getCurrentTextData };

async function openDocument(data, options) {
	let document;
	try {
		document = await openArchive(data, options);
	} catch (error) {
		if (error.code != ERROR_FORMAT) {
			throw error;
		}
		document = openPage(data);
	}
	document.files = document.entries.filter(entry => !entry.isManifest).concat([...document.scan.resources.values()].map(resource => ({
		name: resource.name,
		kind: resource.kind,
		size: resource.data.length,
		compressedSize: resource.storedSize,
		count: resource.count,
		containerNames: resource.containerNames,
		isEmbedded: true,
		getData: () => resource.data,
		getTextData: () => getTemplate(resource)
	})));
	return document;
}

async function saveDocument(document, changes) {
	return document.isPlainPage ? savePage(document, changes) : saveArchive(document, changes);
}

async function getCurrentData(document, file, changes) {
	const { scan } = document;
	const container = scan.containers.get(file.name) || scan.resources.get(file.name);
	const replacement = changes.replaced.get(file.name);
	if (replacement) {
		return replacement.isTemplate && container ? restoreTemplate(scan, container, replacement.data, changes) : replacement.data;
	}
	return container ? restoreData(scan, container, changes) : file.getData();
}

async function getCurrentTextData(document, file, changes) {
	const replacement = changes.replaced.get(file.name);
	return replacement ? replacement.data : file.getTextData();
}
