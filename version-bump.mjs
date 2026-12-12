// `npm version` hook: copies the new version from package.json into
// manifest.json and adds it to versions.json (version → minAppVersion).
import { readFileSync, writeFileSync } from "fs";

const version = process.env.npm_package_version;
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
manifest.version = version;
writeFileSync("manifest.json", JSON.stringify(manifest, null, "\t") + "\n");

let versions = {};
try {
	versions = JSON.parse(readFileSync("versions.json", "utf8"));
} catch {}
versions[version] = manifest.minAppVersion;
writeFileSync("versions.json", JSON.stringify(versions, null, "\t") + "\n");
