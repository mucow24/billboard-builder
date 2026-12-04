// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { END, NOTICES, packagesPart, productionPackages, START, withPackagesPart } from "./third-party-notices.mjs";

const root = resolve(import.meta.dirname, "..");
const notices = readFileSync(resolve(root, NOTICES), "utf8").replace(/\r\n/g, "\n");
const part = notices.slice(notices.indexOf(START), notices.indexOf(END) + END.length + 1);

describe("the npm packages part of the third-party notices", () => {
  it("lists every production dependency of the lock file, at its version, and nothing else", () => {
    const listed = [...part.matchAll(/^(\S+) (\d\S*)\n-+\nLicence: /gm)].map((match) => `${match[1]} ${match[2]}`);
    const locked = productionPackages(root).map(({ name, version }) => `${name} ${version}`);
    expect(listed, `${NOTICES} is out of step with package-lock.json: run npm run notices`).toEqual(locked);
  });

  it("is what npm run notices writes from the installed packages", () => {
    expect(part, `${NOTICES} is out of date: run npm run notices`).toBe(packagesPart(root));
  });

  it("is written in place, keeping the rest of the file as it is", () => {
    expect(withPackagesPart(notices, packagesPart(root))).toBe(notices);
    const rest = notices.replace(part, "");
    expect(rest).toContain("harfbuzzjs 1.6.4\n");
    expect(rest).toContain("HarfBuzz 15.0.0\n");
  });
});
