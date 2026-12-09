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
const THEME = "qbird:theme";
const MAX_DETAIL = 400;

/// Host token -> the custom property it is published as. The plugin writes
/// `var(--qb-surface, #fffdfa)` and stops caring which palette is active.
const THEME_VARS = {
  bg: "--qb-bg",
  surface: "--qb-surface",
  surfaceWarm: "--qb-surface-warm",
  surfaceSunken: "--qb-surface-sunken",
  surfaceHover: "--qb-surface-hover",
  line: "--qb-line",
  text: "--qb-text",
  text2: "--qb-text-2",
  text3: "--qb-text-3",
  accent: "--qb-accent",
  accentSoft: "--qb-accent-soft",
  accentWash: "--qb-accent-wash",
  accentTint: "--qb-accent-tint",
  onAccent: "--qb-on-accent",
  focusRing: "--qb-focus-ring",
};

let theme = null;
const themeListeners = new Set();

/// Publishes the host palette as CSS custom properties.
///
/// A value the host did not send is removed, not blanked: that lets the
/// plugin's own `var(--qb-surface, ...)` fallback win on an older host.
function setTheme(next) {
  if (!next || typeof next !== "object") return;
  theme = next;
  const tokens = next.tokens && typeof next.tokens === "object" ? next.tokens : {};
  const root = document.documentElement;
  for (const [key, name] of Object.entries(THEME_VARS)) {
    const value = tokens[key];
    if (typeof value === "string" && value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  const mode = next.mode === "dark" ? "dark" : "light";
  root.dataset.qbMode = mode;
  root.style.colorScheme = mode;
  for (const listener of themeListeners) {
    try {
      listener(theme);
    } catch {
      // A repaint hook must not break the preview it draws.
    }
  }
}

/**
 * Runs `listener` whenever the host reports a palette or brightness change.
 *
 * Needed by anything that paints outside the CSS engine — a canvas has already
 * resolved its colours and has to be redrawn by hand. Returns an unsubscribe
 * function. Does not fire for the theme that arrived with the handshake: by
 * then the custom properties are already set, so the first paint is correct.
 */
export function onTheme(listener) {
  if (typeof listener !== "function") return () => {};
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}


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
    if (event.source !== parent) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;

    // A palette swap while the preview is open. Same token as the handshake, so
    // a stale frame belonging to another tab cannot repaint this one.
    if (data.type === THEME) {
      if (!token || data.token !== token) return;
      setTheme(data.theme);
      return;
    }

    if (accepted || data.type !== PREVIEW || !isArrayBuffer(data.bytes)) return;

    accepted = true;
    token = typeof data.token === "string" ? data.token : "";

    // Before the handler runs, so the first paint already reads the right
    // colours instead of flashing the fallback palette for one frame.
    setTheme(data.theme);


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
      const result = run({ name, extension, bytes, size: bytes.byteLength, theme });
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
