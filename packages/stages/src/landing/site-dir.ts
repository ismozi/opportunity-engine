import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PAGE_LIMITS, pageFilesErrors, type PageFiles } from "@oe/core";

/**
 * Reads an agent's `site/` folder into page files (path → text) and checks the bundle format. Never follows a
 * symlink (a link to a file outside the workdir would publish that file) and never reads more than the limits allow.
 */
export function readSiteDir(dir: string): { files: PageFiles; errors: string[] } {
  const files: PageFiles = {};
  const errors: string[] = [];
  if (!existsSync(dir)) return { files, errors: ["site/ is missing: write the page into site/ (site/index.html first)"] };
  let seen = 0;
  const walk = (abs: string, rel: string, depth: number) => {
    for (const name of readdirSync(abs).sort()) {
      const childAbs = path.join(abs, name);
      const childRel = rel ? `${rel}/${name}` : name;
      const st = lstatSync(childAbs);
      if (st.isSymbolicLink()) {
        errors.push(`site/${childRel} is a link; write real files only`);
        continue;
      }
      if (st.isDirectory()) {
        if (depth >= PAGE_LIMITS.maxDepth) errors.push(`site/${childRel}/: at most ${PAGE_LIMITS.maxDepth} folders deep`);
        else walk(childAbs, childRel, depth + 1);
        continue;
      }
      if (!st.isFile()) continue;
      if (++seen > PAGE_LIMITS.maxFiles * 2) return; // the count error comes from pageFilesErrors
      if (st.size > PAGE_LIMITS.maxFileBytes) {
        errors.push(`site/${childRel} is ${Math.round(st.size / 1000)} KB; at most ${PAGE_LIMITS.maxFileBytes / 1000} KB per file`);
        continue;
      }
      files[childRel] = readFileSync(childAbs, "utf8");
    }
  };
  walk(dir, "", 0);
  return { files, errors: [...errors, ...pageFilesErrors(files)] };
}
