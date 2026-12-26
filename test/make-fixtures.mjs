import { createFixture } from "./fixtures.js";

const directory = Deno.args[0];
Deno.mkdirSync(directory, { recursive: true });
for (const [name, options] of Object.entries({
	"universal.u.zip.html": { selfExtractingArchive: true, extractDataFromPage: true, insertMetaCSP: true },
	"faces.u.zip.html": { selfExtractingArchive: true, extractDataFromPage: true, embeddedImage: true, embeddedPdf: true },
	"password.u.zip.html": { selfExtractingArchive: true, extractDataFromPage: true, password: "s3cret" }
})) {
	Deno.writeFileSync(directory + "/" + name, await createFixture(options));
}
