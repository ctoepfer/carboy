// Module boundaries (ADR 0001, OVERVIEW §2 and §3), checked instead of
// remembered. Each package may import only what is listed here, by its public
// entry point, and must declare it. Domain code also takes the time, ids and
// randomness from its caller, so results are the same every time (invariant 6).
// The compiler already refuses DOM and Node APIs, as long as each package keeps
// `lib` and `types` as they are, so that is checked too.
//
//   node tools/boundaries/check.mjs [repository root]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const home = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ts = createRequire(join(home, "package.json"))("typescript");

/** What each package may import. Adding a line is an architecture decision: change OVERVIEW §2 with it. */
const ALLOWED = {
  "recipe-core": ["@noble/hashes/sha2.js"],
  "recipe-format": ["@carboy/recipe-core"],
  "editor-commands": ["@carboy/recipe-core"],
  "ingredient-catalog": ["@carboy/recipe-core"],
  "equipment-profiles": ["@carboy/recipe-core"],
  "recipe-library": ["@carboy/recipe-core", "@carboy/recipe-format"],
  "recipe-session": ["@carboy/recipe-core", "@carboy/editor-commands", "@carboy/recipe-library"],
};

export function check(root) {
  const problems = [];
  const packages = join(root, "packages");
  const names = readdirSync(packages, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const name of Object.keys(ALLOWED)) if (!names.includes(name)) problems.push(`packages/${name}: listed in tools/boundaries/check.mjs but not there`);
  for (const name of names) {
    const dir = join(packages, name);
    const allowed = ALLOWED[name];
    if (!allowed) {
      problems.push(`packages/${name}: not listed in tools/boundaries/check.mjs; say what it may import`);
      continue;
    }
    const declared = Object.keys(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies ?? {});
    const imported = new Set();
    for (const path of sources(join(dir, "src"))) {
      const text = readFileSync(path, "utf8");
      const file = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true);
      const say = (node, what) => problems.push(`${relative(root, path).split(sep).join("/")}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${what}`);
      const imports = (node, specifier) => {
        if (specifier.startsWith(".")) {
          if (relative(join(dir, "src"), join(dirname(path), specifier)).startsWith("..")) say(node, `"${specifier}" reaches outside the package's src`);
          return;
        }
        imported.add(packageOf(specifier));
        if (!allowed.includes(specifier)) say(node, `${name} may not import "${specifier}"`);
      };
      const visit = (node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) imports(node, node.moduleSpecifier.text);
        else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) imports(node, node.argument.literal.text);
        else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(file) === "require")) say(node, "loads a module at run time; import it at the top");
        else if (ts.isPropertyAccessExpression(node) && ["Date.now", "Math.random"].includes(node.getText(file))) say(node, `${node.getText(file)}: take it from the caller`);
        else if (ts.isNewExpression(node) && node.expression.getText(file) === "Date" && !node.arguments?.length) say(node, "new Date() reads the clock: take the time from the caller");
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    for (const p of imported) if (!declared.includes(p)) problems.push(`packages/${name}/package.json: uses ${p} without declaring it`);
    for (const p of declared) if (!imported.has(p)) problems.push(`packages/${name}/package.json: declares ${p} but doesn't use it`);
    const { options, errors } = config(join(dir, "tsconfig.json"));
    if (errors.length > 0) problems.push(`packages/${name}/tsconfig.json: can't be read`);
    if (options.lib?.join() !== "lib.es2022.d.ts" || options.types?.length !== 0) problems.push(`packages/${name}/tsconfig.json: keep "lib": ["ES2022"] and "types": [], or browser and Node APIs compile`);
    if (options.strict !== true) problems.push(`packages/${name}/tsconfig.json: keep "strict"`);
  }
  return problems;
}

const packageOf = (specifier) => specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
const sources = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((f) => /\.[cm]?tsx?$/.test(f)).map((f) => join(dir, f)) : []);
const config = (path) => ts.getParsedCommandLineOfConfigFile(path, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }) ?? { options: {}, errors: [path] };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = check(process.argv[2] ?? home);
  for (const p of problems) console.log(p);
  console.log(problems.length ? `${problems.length} boundary problems` : "module boundaries hold");
  if (problems.length) process.exitCode = 1;
}
