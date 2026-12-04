#!/usr/bin/env node
/**
 * Writes the npm packages part of public/THIRD-PARTY-NOTICES.txt, the
 * licences of every package the build ships: the production dependency tree
 * of package-lock.json (every package not marked dev), as installed in
 * node_modules. For each: its name, version and declared licence, and its
 * licence text from the package's own file, byte for byte but for line
 * endings, which are written as LF like the rest of the file. Line endings
 * are not part of the licence text, so licence files that ship CRLF are
 * written as LF. A package
 * that ships no licence file gets the standard MIT text with the holder its
 * package.json names. Identical texts are written once and referred to.
 *
 * The part sits between two marker lines; the rest of the file (its header,
 * the build-tool code that ships, the harfbuzzjs entry and HarfBuzz's
 * COPYING) is kept as it is, and harfbuzzjs is listed with a pointer to its
 * entry. The bundled fonts are not npm packages and are not covered here.
 *
 * Build tools are development dependencies, so none is in this part, but a
 * build ships some of their code. Checked in a production build of Vite
 * 7.3.3 (December 2026), by searching every emitted script for the helpers
 * the tools write: Vite's modulepreload polyfill and preload helper
 * (`__vite__mapDeps`, `vite:preloadError`), and its empty stand-in for a Node
 * module (the `__vite-browser-external` chunk, for harfbuzzjs's Node path),
 * are there; so is @rollup/plugin-commonjs's helper that reads a CommonJS
 * package's default export (`__esModule` and `"default"`), which Vite
 * includes. No Rollup namespace or interop helper (`Symbol.toStringTag`
 * "Module", merged namespaces) and nothing of @vitejs/plugin-react (React
 * Refresh is development only; JSX compiles to react/jsx-runtime, a
 * production dependency listed here) is. Vite's licence and the plugin's
 * stand under their own heading, by hand, and a test keeps Vite's in step
 * with the installed version.
 *
 * It refuses, naming the package, a licence other than MIT, ISC, BSD or
 * Apache-2.0, a licence file that is not the licence the package declares,
 * and a package without a licence file whose package.json names no holder.
 *
 * Usage:  npm run notices
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
export const NOTICES = "public/THIRD-PARTY-NOTICES.txt";
export const START = "==== npm packages: written by `npm run notices`, do not edit ====";
export const END = "==== end of the npm packages ====";
/** Listed, but with an entry of their own further down the file. */
const ENTRY_OF_ITS_OWN = new Set(["harfbuzzjs"]);

/** What each accepted licence's text says, to tell it from another. */
const LICENCE_MARKERS = {
  MIT: "Permission is hereby granted, free of charge",
  ISC: "Permission to use, copy, modify, and/or distribute this software for any",
  "BSD-3-Clause": "Neither the name",
  "BSD-2-Clause": "Redistribution and use in source and binary forms",
  "Apache-2.0": "Apache License",
};

/** The MIT licence's text below its copyright line, for a package that ships none. */
const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

/** The packages the build ships, from the lock file: name, version, declared licence and install path. */
export function productionPackages(dir = root) {
  const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
  return Object.entries(lock.packages)
    .filter(([path, entry]) => path !== "" && !entry.dev && !entry.devOptional)
    .map(([path, entry]) => ({
      name: path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length),
      version: entry.version,
      licence: entry.license,
      path,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
}

/** The holder a package's package.json names: its author, or its contributors. */
function holderOf(manifest) {
  const person = (who) => (typeof who === "string" ? who : who?.name ? `${who.name}${who.email ? ` <${who.email}>` : ""}` : null);
  return person(manifest.author) ?? ((manifest.contributors ?? []).map(person).filter(Boolean).join(", ") || null);
}

/** A package's licence text: its own file, as LF; or the MIT text with its holder. */
function licenceText(pkg, dir) {
  const installed = join(dir, pkg.path);
  const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  if (manifest.version !== pkg.version) {
    throw new Error(`${pkg.name}: the lock file says ${pkg.version}, ${pkg.path} holds ${manifest.version}. Run npm install.`);
  }
  if (manifest.license !== pkg.licence) {
    throw new Error(`${pkg.name}: the lock file says ${pkg.licence}, its package.json ${manifest.license}.`);
  }
  if (!(pkg.licence in LICENCE_MARKERS)) {
    throw new Error(`${pkg.name} ${pkg.version} is licensed ${pkg.licence}, which this file does not cover yet.`);
  }
  const file = readdirSync(installed).find((name) => /^licen[cs]e(\.(md|txt))?$/i.test(name));
  if (!file) {
    if (pkg.licence !== "MIT") throw new Error(`${pkg.name}: no licence file, and the licence is not MIT.`);
    const holder = holderOf(manifest);
    if (!holder) throw new Error(`${pkg.name}: no licence file, and its package.json names no holder.`);
    return { text: `MIT License\n\nCopyright (c) ${holder}\n\n${MIT_BODY}`, own: false };
  }
  const text = readFileSync(join(installed, file)).toString("utf8").replace(/\r\n?/g, "\n");
  if (!text.includes(LICENCE_MARKERS[pkg.licence])) {
    throw new Error(`${pkg.name}: its ${file} is not the ${pkg.licence} licence its package.json declares.`);
  }
  return { text: text.endsWith("\n") ? text : `${text}\n`, own: true };
}

/** The npm packages part of the notices, markers included, from the lock file and node_modules in `dir`. */
export function packagesPart(dir = root) {
  const packages = productionPackages(dir);
  const firstWithText = new Map();
  const lines = [
    START,
    "",
    `The ${packages.length} npm packages the build ships (the production dependencies in`,
    "package-lock.json), each with its licence: the text of its own licence file, or,",
    "where it ships none, the standard text of the licence its package.json declares",
    "with the holder its package.json names. A text that several packages share is",
    "written once, at the first of them.",
    "",
  ];
  for (const pkg of packages) {
    lines.push("", `${pkg.name} ${pkg.version}`, `${"-".repeat(pkg.name.length + pkg.version.length + 1)}`);
    lines.push(`Licence: ${pkg.licence}`);
    if (ENTRY_OF_ITS_OWN.has(pkg.name)) {
      lines.push("Its licence is in its own entry, below.");
      continue;
    }
    const { text, own } = licenceText(pkg, dir);
    const source = own ? "from its licence file" : "it ships no licence file; the standard text, holder from its package.json";
    const first = firstWithText.get(text);
    if (first) {
      lines.push(`The same text as for ${first}, above (${source}).`);
      continue;
    }
    firstWithText.set(text, `${pkg.name} ${pkg.version}`);
    lines.push(`Text (${source}):`, "", text.trimEnd());
  }
  lines.push("", END);
  return `${lines.join("\n")}\n`;
}

/**
 * The notices file with its npm packages part written: replaced between the
 * markers, or, the first time, put after the header, before the first entry.
 */
export function withPackagesPart(notices, part) {
  const start = notices.indexOf(START);
  const end = notices.indexOf(END);
  if (start >= 0 && end > start) {
    const after = notices.indexOf("\n", end) + 1;
    return `${notices.slice(0, start)}${part}${notices.slice(after)}`;
  }
  const firstEntry = notices.indexOf("\n\n\n");
  if (firstEntry < 0) throw new Error(`${NOTICES} has no place for the npm packages part.`);
  return `${notices.slice(0, firstEntry + 3)}${part}\n\n${notices.slice(firstEntry + 3)}`;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const file = join(root, NOTICES);
  const notices = readFileSync(file, "utf8");
  writeFileSync(file, withPackagesPart(notices, packagesPart()));
  console.log(`Wrote the npm packages part of ${NOTICES}: ${productionPackages().length} packages.`);
}
