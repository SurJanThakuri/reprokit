export {
  createReproKit,
  resolveJsonOutputPath,
  type CreateReproKitOptions,
  type ImportAndSanitizeResult,
  type ReproKit
} from "./engine/kit.js";

export {
  DEFAULT_LIMITS,
  DEFAULT_PROXY_HOST,
  DEFAULT_PROXY_PORT,
  defineConfig,
  parseConfig,
  type CaptureConfigInput,
  type ProxyConfigInput,
  type ReproKitConfig,
  type ReproKitLimits,
  type ResolvedCaptureConfig,
  type ResolvedProxyConfig,
  type ResolvedReproKitConfig,
  type ResolvedSanitizationConfig,
  type SanitizationConfigInput
} from "./config/config.js";

export {
  CONFIG_FILE_NAMES,
  DEFAULT_CONFIG_FILE_NAME,
  findConfigFile,
  loadConfigFile
} from "./config/load.js";

export {
  createFixtureFile,
  exportJsonFile,
  serializeFixtureFile,
  type JsonExportOptions
} from "./capture/json/exporter.js";

export {
  importJsonFile,
  importJsonValue,
  type JsonImportOptions
} from "./capture/json/importer.js";
export {
  importHarFile,
  importHarValue,
  type HarImportOptions
} from "./capture/har/importer.js";
export {
  startProxyCapture,
  type ProxyCaptureOptions,
  type ProxyCaptureSession
} from "./capture/proxy/proxy.js";
export {
  compareExchanges,
  type CompareOptions,
  type ComparisonResult,
  type Difference,
  type DifferenceKind
} from "./compare/compare.js";
export {
  generatePlaywrightRoute,
  generatePlaywrightTest,
  type PlaywrightGeneratorOptions
} from "./adapters/playwright.js";
export {
  generateMswHandler,
  generateMswHandlers,
  type MswGeneratorOptions
} from "./adapters/msw.js";

export {
  getHeader,
  getHeaderValues,
  isHeaderName,
  isHeaderValue,
  normalizeHeaders
} from "./capture/normalizers/headers.js";

export { collectImportWarnings } from "./capture/warnings.js";

export { FixtureCollection } from "./fixtures/collection.js";

export {
  createFixtureId,
  computeFixtureFingerprint,
  FIXTURE_ID_PREFIX,
  stableStringify
} from "./ids/index.js";

export {
  capturedBodySchema,
  capturedExchangeSchema,
  capturedRequestSchema,
  capturedResponseSchema,
  captureSourceSchema,
  jsonValueSchema,
  parseExchange,
  parseExchanges,
  validateExchange,
  type ExchangeValidationFailure,
  type ExchangeValidationResult,
  type ExchangeValidationSuccess,
  type ParsedCapturedBody,
  type ParsedCapturedRequest,
  type ParsedCapturedResponse
} from "./schema/exchange.js";

export {
  sanitize,
  sanitizeExchange,
  sanitizeExchanges,
  type SanitizeExchangeOptions,
  type SanitizeOptions
} from "./sanitizer/sanitize.js";

export {
  CaptureError,
  ConfigurationError,
  DuplicateFixtureError,
  ExportError,
  FixtureError,
  LimitExceededError,
  ReproKitError,
  ValidationError,
  type ReproKitErrorOptions,
  type SerializedReproKitError,
  type ValidationIssue
} from "./errors/index.js";

export {
  FIXTURE_FILE_FORMAT,
  FIXTURE_FILE_VERSION,
  type BinaryBody,
  type CaptureImportResult,
  type CapturedBody,
  type CapturedBodyMetadata,
  type CapturedExchange,
  type CapturedRequest,
  type CapturedResponse,
  type CaptureSource,
  type ExchangeHeaders,
  type FixtureFile,
  type FixtureFileMetadata,
  type FixtureFilter,
  type FixtureIdentityInput,
  type HeaderValue,
  type ImportWarning,
  type ImportWarningCode,
  type JsonBody,
  type JsonPrimitive,
  type JsonValue,
  type OmittedBody,
  type OmittedBodyReason,
  type SanitizationAction,
  type SanitizationReport,
  type SanitizationResult,
  type SseBody,
  type SseEvent,
  type TextBody,
  type WebSocketBody,
  type WebSocketFrame
} from "./types/index.js";
