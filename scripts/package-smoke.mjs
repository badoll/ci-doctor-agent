import { spawnSync } from "node:child_process";
import { access, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = fileURLToPath(new URL("..", import.meta.url));
const localSmokeRoot = "/private/tmp";
const packDirectory = await mkdtemp(join(localSmokeRoot, "ci-doctor-pack-smoke-"));
const installDirectory = await mkdtemp(join(localSmokeRoot, "ci-doctor-install-smoke-"));

const workspacePackages = [
  "@ci-doctor/core",
  "@ci-doctor/log-parser",
  "@ci-doctor/context-builder",
  "@ci-doctor/agent-core",
  "@ci-doctor/reporter",
  "@ci-doctor/github-client",
  "@ci-doctor/cli"
];

await assertBuilt();

const tarballs = new Map();
for (const packageName of workspacePackages) {
  tarballs.set(packageName, await packWorkspacePackage(packageName));
}

const commanderRoot = await findPackageRoot("commander");
const packageJson = {
  name: "ci-doctor-package-smoke",
  version: "0.0.0",
  private: true,
  type: "module",
  dependencies: {
    "@ci-doctor/cli": fileDependency(tarballs.get("@ci-doctor/cli"))
  },
  pnpm: {
    overrides: Object.fromEntries([
      ...Array.from(tarballs.entries()).map(([name, tarball]) => [name, fileDependency(tarball)]),
      ["commander", fileDependency(commanderRoot)]
    ])
  }
};

await writeFile(join(installDirectory, "package.json"), `${JSON.stringify(packageJson, null, 2)}\n`, "utf8");
run("pnpm", ["install", "--offline", "--ignore-scripts", "--config.registry=http://127.0.0.1:9"], installDirectory);

const version = run("pnpm", ["exec", "ci-doctor", "--version"], installDirectory).stdout.trim();
if (version !== "0.1.0") {
  throw new Error(`Expected packaged ci-doctor version 0.1.0, got "${version}".`);
}

const markdown = run(
  "pnpm",
  [
    "exec",
    "ci-doctor",
    "analyze",
    "--logs",
    resolve(workspaceRoot, "examples/fixtures/pytest-failure.log"),
    "--diff",
    resolve(workspaceRoot, "examples/fixtures/pr-auth.diff"),
    "--format",
    "markdown"
  ],
  installDirectory
).stdout;

if (!markdown.includes("# CI Doctor Report") || !markdown.includes("Failure Kind: Test")) {
  throw new Error("Packaged ci-doctor did not produce the expected markdown diagnosis.");
}
if (markdown.includes("sk-abcdefghijklmnopqrstuvwxyz123456")) {
  throw new Error("Packaged ci-doctor smoke output exposed a fixture secret.");
}

console.log(`Packed workspace packages into ${packDirectory}`);
console.log(`Installed packaged CLI in ${installDirectory}`);
console.log("Packaged ci-doctor smoke passed.");

async function assertBuilt() {
  const requiredFiles = [
    "packages/core/dist/index.js",
    "packages/log-parser/dist/index.js",
    "packages/context-builder/dist/index.js",
    "packages/agent-core/dist/index.js",
    "packages/reporter/dist/index.js",
    "packages/github-client/dist/index.js",
    "apps/cli/dist/index.js"
  ];

  for (const file of requiredFiles) {
    try {
      await access(resolve(workspaceRoot, file));
    } catch {
      throw new Error(`Missing ${file}. Run pnpm build before pnpm package-smoke.`);
    }
  }
}

async function packWorkspacePackage(packageName) {
  const before = new Set(await listTarballs());
  run("pnpm", ["--filter", packageName, "pack", "--pack-destination", packDirectory], workspaceRoot);
  const after = await listTarballs();
  const created = after.filter((file) => !before.has(file));
  if (created.length !== 1) {
    throw new Error(`Expected one tarball for ${packageName}, found ${created.length}.`);
  }
  return join(packDirectory, created[0]);
}

async function listTarballs() {
  return (await readdir(packDirectory)).filter((file) => file.endsWith(".tgz")).sort();
}

async function findPackageRoot(packageName) {
  const require = createRequire(import.meta.url);
  try {
    return await findPackageRootFromPath(packageName, dirname(require.resolve(packageName)));
  } catch (error) {
    if (!isModuleNotFound(error)) {
      throw error;
    }
  }

  const packagePathParts = packageName.split("/");
  const directPnpmLink = resolve(workspaceRoot, "node_modules/.pnpm/node_modules", ...packagePathParts);
  try {
    return await findPackageRootFromPath(packageName, directPnpmLink);
  } catch {
    // Fall back to scanning the virtual store below.
  }

  const virtualStore = resolve(workspaceRoot, "node_modules/.pnpm");
  const packagePrefix = packageName.replace("/", "+");
  for (const entry of await readdir(virtualStore)) {
    if (!entry.startsWith(`${packagePrefix}@`)) {
      continue;
    }
    const candidate = join(virtualStore, entry, "node_modules", ...packagePathParts);
    try {
      return await findPackageRootFromPath(packageName, candidate);
    } catch {
      // Keep scanning in case another peer-qualified entry is the usable package root.
    }
  }

  throw new Error(`Unable to find installed package root for ${packageName}.`);
}

async function findPackageRootFromPath(packageName, startDirectory) {
  let directory = startDirectory;
  while (directory !== dirname(directory)) {
    const manifestPath = join(directory, "package.json");
    try {
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      if (manifest.name === packageName) {
        return directory;
      }
    } catch {
      // Keep walking upward until the package manifest is found.
    }
    directory = dirname(directory);
  }

  throw new Error(`Unable to find installed package root for ${packageName}.`);
}

function isModuleNotFound(error) {
  return typeof error === "object" && error !== null && error.code === "MODULE_NOT_FOUND";
}

function fileDependency(path) {
  return `file:${path}`;
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      CI: "1",
      npm_config_registry: "http://127.0.0.1:9"
    }
  });

  if (result.status !== 0) {
    throw new Error(
      [
        `Command failed: ${command} ${args.join(" ")}`,
        `cwd: ${cwd}`,
        result.stdout.trim(),
        result.stderr.trim()
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  return result;
}
