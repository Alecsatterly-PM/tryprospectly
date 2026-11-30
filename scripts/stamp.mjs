// Runs at deploy (netlify.toml build command): adds ?v=<build> to the site's own .js and
// .css links in every page, so a browser never pairs a new page with an older cached script.
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("public");
const v = (process.env.COMMIT_REF || "").slice(0, 10) || Date.now().toString(36);
const ASSET = /((?:src|href)=")((?!https?:|\/\/|data:)\/?[\w./-]+\.(?:js|css))(")/g;

async function pages(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "vendor") out.push(...(await pages(p))); }
    else if (e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

let n = 0;
for (const file of await pages(root)) {
  const html = await readFile(file, "utf8");
  const next = html.replace(ASSET, (_, a, url, b) => `${a}${url}?v=${v}${b}`);
  if (next !== html) { await writeFile(file, next); n++; }
}
console.log(`stamp: ${n} pages, v=${v}`);
