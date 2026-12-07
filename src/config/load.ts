import { readFile, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ConfigurationError } from "../errors/index.js";
import {
  parseConfig,
  type ResolvedReproKitConfig
} from "./config.js";

export const CONFIG_FILE_NAMES = [
  "reprokit.config.json",
  "reprokit.config.mjs",
  "reprokit.config.js",
  "reprokit.config.cjs",
  "reprokit.config.ts"
] as const;

export const DEFAULT_CONFIG_FILE_NAME = CONFIG_FILE_NAMES[0];

const MODULE_EXTENSIONS = new Set([".mjs", ".js", ".cjs", ".ts"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

/** Find the first supported config file in a directory. */
export async function findConfigFile(
  directory = process.cwd()
): Promise<string | undefined> {
  const root = resolve(directory);
  for (const name of CONFIG_FILE_NAMES) {
    const candidate = resolve(root, name);
    if (await isFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function stripBom(contents: string): string {
  return contents.charCodeAt(0) === 0xfeff ? contents.slice(1) : contents;
}

function extractModuleConfig(loaded: unknown): unknown {
  if (!isRecord(loaded)) {
    throw new ConfigurationError(
      "Config modules must export a configuration object as the default export or as a named `config` export."
    );
  }

  if ("default" in loaded) return loaded.default;
  if ("config" in loaded) return loaded.config;

  throw new ConfigurationError(
    "Config module did not export a configuration. Add `export default defineConfig({ ... })`."
  );
}

/**
 * Load and validate a configuration file.
 *
 * JSON is supported everywhere. JavaScript modules are imported using the
 * current Node.js loader. TypeScript config files require a TypeScript-aware
 * runtime; Node 22+ may support simple files through its type-stripping
 * support, otherwise use JSON or a compiled `.mjs` file.
 */
export async function loadConfigFile(
  filePath: string
): Promise<ResolvedReproKitConfig> {
  const absolutePath = resolve(filePath);

  if (!(await isFile(absolutePath))) {
    throw new ConfigurationError(
      `Config file not found: ${absolutePath}`,
      { details: { path: absolutePath } }
    );
  }

  const extension = extname(absolutePath).toLowerCase();

  if (extension === ".json") {
    let contents: string;
    try {
      contents = await readFile(absolutePath, "utf8");
    } catch (error) {
      throw new ConfigurationError(`Could not read config file: ${absolutePath}`, {
        cause: error,
        details: { path: absolutePath }
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripBom(contents));
    } catch (error) {
      const detail = error instanceof Error ? error.message : "unknown parse error";
      throw new ConfigurationError(
        `Invalid JSON in config file ${absolutePath}: ${detail}`,
        { details: { path: absolutePath } }
      );
    }

    return parseConfig(parsed);
  }

  if (!MODULE_EXTENSIONS.has(extension)) {
    throw new ConfigurationError(
      `Unsupported config file extension "${extension}" for ${absolutePath}. ` +
        "Use .json, .mjs, .js, .cjs, or .ts."
    );
  }

  let loaded: unknown;
  try {
    loaded = await import(pathToFileURL(absolutePath).href);
  } catch {
    const guidance =
      extension === ".ts"
        ? " TypeScript config files require a TypeScript-aware runtime such as tsx, or Node.js type stripping. Use reprokit.config.json for portable projects."
        : " Check the module for syntax or import errors.";
    throw new ConfigurationError(
      `Could not load config module ${absolutePath}.${guidance}`,
      { details: { path: absolutePath } }
    );
  }

  return parseConfig(extractModuleConfig(loaded));
}
