/// The whole plugin runtime contract, in one file.
///
/// A preview plugin is a single HTML page inside `sandbox="allow-scripts"`. The
/// host posts the file bytes once and then waits for exactly one report. Three
/// details decide whether that works, and all three are invisible to the author:
///
/// 1. the token from the host must come back untouched — the host drops any
///    report whose token does not match, so a missing echo looks like a hang;
/// 2. `qbird:ready` must be sent after the first paint, not before, or the
///    skeleton panel is torn down over an empty pane;
/// 3. a crash that happens before the bytes arrive has no token yet, so it
///    cannot be reported immediately. The host then waits out its 20 s timeout
///    and shows "no response" instead of the real error. We hold the message and
///    flush it the moment the token exists.
///
/// `definePreview` exists for those three things. It renders nothing.

const PREVIEW = "qbird:preview";
const READY = "qbird:ready";
const ERROR = "qbird:error";
const MAX_DETAIL = 400;

const isArrayBuffer = (value) =>
  value instanceof ArrayBuffer || Object.prototype.toString.call(value) === "[object ArrayBuffer]";

const describe = (error) => {
  const text =
    error instanceof Error && error.message
      ? error.message
      : typeof error === "string" && error
        ? error
        : "插件无法解析该文件";
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text;
};

const extensionOf = (name) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
};

/**
 * Registers the preview handler. Call it once, at the top level of the entry
 * script, before any work that might throw.
 *
 * @param {PreviewHandler | Record<string, PreviewHandler>} handler
 *   Either one function for every format, or a map of extension to function.
 *   A `"*"` key acts as the fallback for extensions not listed.
 * @param {{ onError?: (error: unknown, message: string) => void }} [options]
 *   `onError` runs before the report is sent, for drawing an in-plugin error
 *   state. The host shows its own panel regardless, so this is optional.
 * @returns {{ ready: Promise<void> }} settles when the first preview finishes,
 *   which is useful in tests; the page itself never needs it.
 */
export function definePreview(handler, options = {}) {
  if (typeof handler !== "function" && (handler === null || typeof handler !== "object")) {
    throw new TypeError("definePreview: pass a function or a map of extension to function");
  }

  const onError = options && typeof options.onError === "function" ? options.onError : null;
  const byExtension = typeof handler === "function" ? null : handler;

  let token = "";
  let accepted = false;
  let reported = false;
  let pendingError = "";
  let resolveReady = () => {};
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });

  /// Sends at most one report, and never before a token exists.
  const report = (type, message) => {
    if (reported || !token) return;
    reported = true;
    parent.postMessage(message ? { type, token, message } : { type, token }, "*");
  };

  const fail = (error) => {
    const message = describe(error);
    if (onError) {
      try {
        onError(error, message);
      } catch {
        // The author's error renderer is not allowed to break the report.
      }
    }
    if (token) report(ERROR, message);
    else if (!pendingError) pendingError = message;
    resolveReady();
  };

  // Registered before anything else so a throw at module scope is still caught.
  addEventListener("error", (event) => {
    if (!event.message) return; // Resource errors carry no message, and none can load.
    fail(event.error || event.message);
  });
  addEventListener("unhandledrejection", (event) => fail(event.reason));

  addEventListener("message", (event) => {
    if (accepted || event.source !== parent) return;
    const data = event.data;
    if (!data || data.type !== PREVIEW || !isArrayBuffer(data.bytes)) return;

    accepted = true;
    token = typeof data.token === "string" ? data.token : "";

    // A crash during startup has been waiting for this token; flush it now
    // instead of letting the host time out.
    if (pendingError) {
      report(ERROR, pendingError);
      resolveReady();
      return;
    }

    const name = typeof data.name === "string" ? data.name : "";
    const extension = extensionOf(name);
    const bytes = new Uint8Array(data.bytes);
    const run = byExtension ? byExtension[extension] || byExtension["*"] : handler;
    if (typeof run !== "function") {
      fail(new Error(`这个插件不处理 .${extension || "无扩展名"} 文件`));
      return;
    }

    try {
      const result = run({ name, extension, bytes, size: bytes.byteLength });
      if (result && typeof result.then === "function") {
        result.then(
          () => {
            report(READY);
            resolveReady();
          },
          (error) => fail(error),
        );
      } else {
        report(READY);
        resolveReady();
      }
    } catch (error) {
      fail(error);
    }
  });

  return { ready };
}
