import { readFile, writeFile } from "node:fs/promises";
import { dirname, normalize, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = "apps/action/dist-tsc/index.js";
const runtimeEntry = "apps/action/dist/index.js";
const output = resolve(root, runtimeEntry);
const moduleFiles = new Map();
const externalImports = new Map();

await collectModule(entry);
await writeFile(output, renderBundle(), "utf8");
await writeFile(
  `${output}.map`,
  `${JSON.stringify({ version: 3, file: "index.js", sources: [], names: [], mappings: "" })}\n`,
  "utf8"
);

async function collectModule(moduleId) {
  if (moduleFiles.has(moduleId)) {
    return;
  }

  const absolutePath = resolve(root, moduleId);
  const source = await readFile(absolutePath, "utf8");
  moduleFiles.set(moduleId, source);

  for (const specifier of findImportSpecifiers(source)) {
    const resolved = resolveSpecifier(moduleId, specifier);
    if (isNodeBuiltin(resolved)) {
      externalImports.set(resolved, externalName(resolved));
      continue;
    }
    await collectModule(resolved);
  }
}

function renderBundle() {
  const externalLines = Array.from(externalImports, ([specifier, variable]) => `import * as ${variable} from "${specifier}";`);
  const moduleLines = Array.from(moduleFiles, ([moduleId, source]) => {
    const transformed = transformModule(moduleId, source);
    return `__modules.set(${JSON.stringify(moduleId)}, (exports) => {\n${indent(transformed)}\n});`;
  });

  return stripTrailingWhitespace(`${externalLines.join("\n")}

const __modules = new Map();
const __cache = new Map();

function __require(moduleId) {
  const cached = __cache.get(moduleId);
  if (cached) {
    return cached;
  }
  const factory = __modules.get(moduleId);
  if (!factory) {
    throw new Error(\`Bundled module not found: \${moduleId}\`);
  }
  const exports = {};
  __cache.set(moduleId, exports);
  factory(exports);
  return exports;
}

${moduleLines.join("\n\n")}

__require(${JSON.stringify(entry)});
//# sourceMappingURL=index.js.map
`);
}

function transformModule(moduleId, source) {
  const exportedNames = [];
  let reexportIndex = 0;
  let code = source.replace(/\n\/\/# sourceMappingURL=.*$/u, "");

  code = code.replace(/^import\s+\{([^}]+)\}\s+from\s+"([^"]+)";$/gmu, (_match, importList, specifier) => {
    const resolved = resolveSpecifier(moduleId, specifier);
    const target = isNodeBuiltin(resolved) ? externalName(resolved) : `__require(${JSON.stringify(resolved)})`;
    return `const { ${formatImportList(importList)} } = ${target};`;
  });

  code = code.replace(/^export\s+\{([^}]+)\}\s+from\s+"([^"]+)";$/gmu, (_match, exportList, specifier) => {
    const resolved = resolveSpecifier(moduleId, specifier);
    const target = `__reexport${reexportIndex}`;
    reexportIndex += 1;
    return `const ${target} = __require(${JSON.stringify(resolved)});\n${formatExportAssignments(exportList, target)}`;
  });

  code = code.replace(/^export\s+class\s+([A-Za-z_$][\w$]*)/gmu, (_match, name) => {
    exportedNames.push([name, name]);
    return `class ${name}`;
  });

  code = code.replace(/^export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/gmu, (_match, asyncKeyword = "", name) => {
    exportedNames.push([name, name]);
    return `${asyncKeyword}function ${name}`;
  });

  code = code.replace(/^export\s+const\s+([A-Za-z_$][\w$]*)/gmu, (_match, name) => {
    exportedNames.push([name, name]);
    return `const ${name}`;
  });

  code = code.replace(/^export\s+\{([^}]+)\};$/gmu, (_match, exportList) => formatExportAssignments(exportList, undefined));
  code = code.replace(/^export\s+\{\};$/gmu, "");

  if (exportedNames.length === 0) {
    return code.trimEnd();
  }

  return `${code.trimEnd()}\n${exportedNames.map(([local, exported]) => `exports.${exported} = ${local};`).join("\n")}`;
}

function findImportSpecifiers(source) {
  const specifiers = [];
  for (const match of source.matchAll(/^import\s+\{[^}]+\}\s+from\s+"([^"]+)";$/gmu)) {
    specifiers.push(match[1]);
  }
  for (const match of source.matchAll(/^export\s+\{[^}]+\}\s+from\s+"([^"]+)";$/gmu)) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

function resolveSpecifier(fromModuleId, specifier) {
  if (isNodeBuiltin(specifier)) {
    return specifier;
  }
  if (specifier.startsWith("@ci-doctor/")) {
    return workspacePackageEntry(specifier);
  }
  if (specifier.startsWith(".")) {
    const resolved = normalize(posix.join(posix.dirname(fromModuleId), specifier)).replace(/\\/gu, "/");
    return resolved;
  }
  throw new Error(`Unsupported action bundle import "${specifier}" in ${fromModuleId}.`);
}

function workspacePackageEntry(specifier) {
  const packageName = specifier.slice("@ci-doctor/".length);
  return `packages/${packageName}/dist/index.js`;
}

function formatImportList(importList) {
  return importList
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [imported, local] = item.split(/\s+as\s+/u).map((part) => part.trim());
      return local ? `${imported}: ${local}` : imported;
    })
    .join(", ");
}

function formatExportAssignments(exportList, target) {
  return exportList
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [local, exported = local] = item.split(/\s+as\s+/u).map((part) => part.trim());
      return target ? `exports.${exported} = ${target}.${local};` : `exports.${exported} = ${local};`;
    })
    .join("\n");
}

function isNodeBuiltin(specifier) {
  return specifier.startsWith("node:");
}

function externalName(specifier) {
  return `__external_${specifier.replace(/[^A-Za-z0-9_$]/gu, "_")}`;
}

function indent(value) {
  return value
    .split("\n")
    .map((line) => (line ? `  ${line}` : ""))
    .join("\n");
}

function stripTrailingWhitespace(value) {
  return value.replace(/[ \t]+$/gmu, "");
}
