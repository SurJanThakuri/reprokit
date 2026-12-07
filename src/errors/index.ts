export interface ValidationIssue {
  /** Path to the invalid value, for example `request.url`. */
  path: string[];
  message: string;
  code: string;
}

export interface ReproKitErrorOptions {
  code?: string;
  cause?: unknown;
  details?: Readonly<Record<string, unknown>>;
}

export interface SerializedReproKitError {
  name: string;
  code: string;
  message: string;
  details?: Readonly<Record<string, unknown>>;
  cause?: { name: string; message: string };
}

/** Base class for every error intentionally thrown by ReproKit. */
export class ReproKitError extends Error {
  readonly code: string;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(message: string, options: ReproKitErrorOptions = {}) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause }
    );
    this.name = new.target.name;
    this.code = options.code ?? "REPROKIT_ERROR";
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }

  toJSON(): SerializedReproKitError {
    const serialized: SerializedReproKitError = {
      name: this.name,
      code: this.code,
      message: this.message
    };

    if (this.details !== undefined) {
      serialized.details = this.details;
    }

    if (this.cause instanceof Error) {
      serialized.cause = {
        name: this.cause.name,
        message: this.cause.message
      };
    }

    return serialized;
  }
}

/** Invalid user configuration. */
export class ConfigurationError extends ReproKitError {
  constructor(message: string, options: Omit<ReproKitErrorOptions, "code"> = {}) {
    super(message, { ...options, code: "CONFIGURATION_ERROR" });
  }
}

/** Schema validation failed. `issues` contains path-aware details. */
export class ValidationError extends ReproKitError {
  readonly issues: readonly ValidationIssue[];

  constructor(
    message: string,
    issues: readonly ValidationIssue[],
    options: Omit<ReproKitErrorOptions, "code" | "details"> = {}
  ) {
    super(message, {
      ...options,
      code: "VALIDATION_ERROR",
      details: { issues }
    });
    this.issues = issues;
  }
}

/** A capture file could not be read or interpreted. */
export class CaptureError extends ReproKitError {
  constructor(
    message: string,
    options: Omit<ReproKitErrorOptions, "code"> & { code?: string } = {}
  ) {
    super(message, { ...options, code: options.code ?? "CAPTURE_ERROR" });
  }
}

/** A configured or requested limit would be exceeded. */
export class LimitExceededError extends ReproKitError {
  constructor(message: string, options: Omit<ReproKitErrorOptions, "code"> = {}) {
    super(message, { ...options, code: "LIMIT_EXCEEDED" });
  }
}

/** Fixture output could not be written. */
export class ExportError extends ReproKitError {
  constructor(
    message: string,
    options: Omit<ReproKitErrorOptions, "code"> & { code?: string } = {}
  ) {
    super(message, { ...options, code: options.code ?? "EXPORT_ERROR" });
  }
}

/** Fixture collection operation failed. */
export class FixtureError extends ReproKitError {
  constructor(
    message: string,
    options: Omit<ReproKitErrorOptions, "code"> & { code?: string } = {}
  ) {
    super(message, { ...options, code: options.code ?? "FIXTURE_ERROR" });
  }
}

/** Two exchanges with the same ID were added to one collection or file. */
export class DuplicateFixtureError extends FixtureError {
  readonly fixtureId: string;

  constructor(fixtureId: string, context?: string) {
    super(
      `Duplicate fixture id "${fixtureId}"${context === undefined ? "" : ` ${context}`}. ` +
        "Generate a new id with createFixtureId() or remove the duplicate.",
      { code: "DUPLICATE_FIXTURE_ID", details: { fixtureId } }
    );
    this.fixtureId = fixtureId;
  }
}
