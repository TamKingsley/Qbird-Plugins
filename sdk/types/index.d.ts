/// Types for the message the host sends and the report the plugin returns.
/// Runtime lives in `src/index.js`; nothing here is imported at runtime.

/** What the host hands to a preview plugin. */
export type PreviewContext = {
  /** Attachment file name, e.g. `report.xlsx`. Never a path. */
  name: string;
  /** Lowercase extension without the dot, or `""` when the name has none. */
  extension: string;
  /** The file itself. A fresh copy; mutating it affects nothing else. */
  bytes: Uint8Array;
  /** `bytes.byteLength`, for size checks without touching the buffer. */
  size: number;
};

/**
 * Renders one preview.
 *
 * Return a promise to keep the host waiting past the call; `qbird:ready` is sent
 * when it settles. Throwing — or rejecting — reports `qbird:error` with your
 * message, so make the message something a user can act on.
 */
export type PreviewHandler = (context: PreviewContext) => void | Promise<void>;

export type DefinePreviewOptions = {
  /**
   * Runs before the error is reported, for drawing an in-plugin error state.
   * The host shows its own panel regardless, so this is only needed if you want
   * the message visible when the user dismisses that panel.
   */
  onError?: (error: unknown, message: string) => void;
};

export type PreviewRegistration = {
  /** Settles after the first preview succeeds or fails. Useful in tests. */
  ready: Promise<void>;
};

/**
 * Registers the preview handler. Call once at the top level of the entry script.
 *
 * Pass a single function for every format, or a map of extension to function —
 * the host routes by extension anyway, so the map form removes a dispatch step.
 * A `"*"` key is the fallback for extensions you did not list.
 */
export function definePreview(
  handler: PreviewHandler | Record<string, PreviewHandler>,
  options?: DefinePreviewOptions,
): PreviewRegistration;
