import { extname, join, resolve } from "node:path";
import {
  importJsonFile,
  importJsonValue as importJsonValueFromData,
  type JsonImportOptions
} from "../capture/json/importer.js";
import {
  importHarFile,
  importHarValue as importHarValueFromData,
  type HarImportOptions
} from "../capture/har/importer.js";
import {
  exportJsonFile,
  type JsonExportOptions
} from "../capture/json/exporter.js";
import {
  parseConfig,
  type ReproKitConfig,
  type ResolvedReproKitConfig
} from "../config/config.js";
import {
  sanitize,
  sanitizeExchange as sanitizeExchangeWithOptions,
  sanitizeExchanges as sanitizeExchangesWithOptions,
  type SanitizeExchangeOptions,
  type SanitizeOptions
} from "../sanitizer/sanitize.js";
import type { CapturedExchange } from "../types/exchange.js";
import type {
  CaptureImportResult,
  ImportWarning
} from "../types/fixtures.js";
import type {
  SanitizationReport,
  SanitizationResult
} from "../types/sanitization.js";

export interface CreateReproKitOptions {
  config?: ReproKitConfig;
}

export interface ImportAndSanitizeResult<T> extends SanitizationResult<T> {
  importWarnings: readonly ImportWarning[];
}

export interface ReproKit {
  readonly config: ResolvedReproKitConfig;

  importJson(filePath: string): Promise<CaptureImportResult>;

  importJsonValue(value: unknown, options?: JsonImportOptions): CaptureImportResult;

  importHar(filePath: string): Promise<CaptureImportResult>;

  importHarValue(value: unknown, options?: HarImportOptions): CaptureImportResult;

  /**
   * Export fixtures. If outputPath ends with `.json`, it is used as the file
   * path; otherwise `fixtures.json` is created inside that directory.
   * Returns the absolute file path.
   */
  exportJson(
    exchanges: readonly CapturedExchange[],
    outputPath: string,
    options?: JsonExportOptions
  ): Promise<string>;

  sanitize<T>(data: T): SanitizationResult<T>;

  sanitizeExchange(exchange: CapturedExchange): SanitizationResult<CapturedExchange>;

  sanitizeExchanges(
    exchanges: readonly CapturedExchange[]
  ): SanitizationResult<CapturedExchange[]>;

  importAndSanitize(
    filePath: string
  ): Promise<ImportAndSanitizeResult<CapturedExchange[]>>;
}

export function resolveJsonOutputPath(outputPath: string): string {
  const absolutePath = resolve(outputPath);
  return extname(absolutePath).toLowerCase() === ".json"
    ? absolutePath
    : join(absolutePath, "fixtures.json");
}

function disabledReport(): SanitizationReport {
  return {
    scannedValues: 0,
    transformedValues: 0,
    unclassifiedKeys: [],
    reviewItems: [],
    warnings: [
      "Sanitization is disabled in configuration. Raw captured values will be exported unchanged."
    ]
  };
}

/**
 * Create a ReproKit instance. Every method is a closure over its own resolved
 * configuration, so methods can be destructured without losing `this`.
 */
export function createReproKit(options: CreateReproKitOptions = {}): ReproKit {
  const config = parseConfig(options.config ?? {});

  const sanitizeOptions: SanitizeOptions = {
    deterministic: config.sanitization.deterministic,
    fields: config.sanitization.fields,
    ...(config.sanitization.secret === undefined
      ? {}
      : { secret: config.sanitization.secret })
  };

  const exchangeSanitizeOptions: SanitizeExchangeOptions = {
    ...sanitizeOptions,
    headers: config.sanitization.headers,
    query: config.sanitization.query,
    cookies: config.sanitization.cookies
  };

  const sanitizeWithConfig = <T>(data: T): SanitizationResult<T> => {
    if (!config.sanitization.enabled) {
      return { data, report: disabledReport() };
    }
    return sanitize(data, sanitizeOptions);
  };

  const sanitizeExchangeWithConfig = (
    exchange: CapturedExchange
  ): SanitizationResult<CapturedExchange> => {
    if (!config.sanitization.enabled) {
      return { data: exchange, report: disabledReport() };
    }
    return sanitizeExchangeWithOptions(exchange, exchangeSanitizeOptions);
  };

  const sanitizeExchangesWithConfig = (
    exchanges: readonly CapturedExchange[]
  ): SanitizationResult<CapturedExchange[]> => {
    if (!config.sanitization.enabled) {
      return { data: [...exchanges], report: disabledReport() };
    }
    return sanitizeExchangesWithOptions(exchanges, exchangeSanitizeOptions);
  };

  const importJson = async (filePath: string): Promise<CaptureImportResult> =>
    importJsonFile(filePath, {
      maxBytes: config.limits.maxImportBytes,
      maxExchanges: config.limits.maxExchangesPerImport
    });

  const importHar = async (filePath: string): Promise<CaptureImportResult> =>
    importHarFile(filePath, {
      maxBytes: config.limits.maxImportBytes,
      maxExchanges: config.limits.maxExchangesPerImport,
      maxBodyBytes: config.limits.maxBodyBytes
    });

  return {
    config,

    importJson,

    importJsonValue(value, importOptions = {}) {
      return importJsonValueFromData(value, {
        maxExchanges: config.limits.maxExchangesPerImport,
        ...importOptions
      });
    },

    importHar,

    importHarValue(value, harOptions = {}) {
      return importHarValueFromData(value, {
        maxExchanges: config.limits.maxExchangesPerImport,
        maxBodyBytes: config.limits.maxBodyBytes,
        ...harOptions
      });
    },

    exportJson(exchanges, outputPath, exportOptions = {}) {
      return exportJsonFile(exchanges, resolveJsonOutputPath(outputPath), exportOptions);
    },

    sanitize: sanitizeWithConfig,

    sanitizeExchange: sanitizeExchangeWithConfig,

    sanitizeExchanges: sanitizeExchangesWithConfig,

    async importAndSanitize(filePath) {
      const imported = await importJson(filePath);
      const result = sanitizeExchangesWithConfig(imported.exchanges);
      return { ...result, importWarnings: imported.warnings };
    }
  };
}
