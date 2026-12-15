// Schreibt die Version aus package.json nach src/version.ts (einzige Quelle der Wahrheit).
import fs from "node:fs";
const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const file = new URL("../src/version.ts", import.meta.url);
const content = `// Automatisch erzeugt von scripts/write-version.mjs. Nicht von Hand ändern.\nexport const VERSION = "${version}";\n`;
if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== content) fs.writeFileSync(file, content);
