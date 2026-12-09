/// Type of a plugin's `plugin.json`. The Rust validator in the Qbird repository
/// is authoritative; this only gives editors something to check against.
///
/// ```json
/// { "extends": "@qbird/plugin-sdk/plugin.json" }
/// ```
/// does not work for JSON, so point `$schema` at the published schema instead:
/// https://github.com/TamKingsley/Qbird/blob/main/docs/PLUGIN.schema.json

/** One `contributes.preview` entry: which extensions, which entry file. */
export type PreviewRule = {
  /** Lowercase, no dot, 1–16 chars, `[a-z0-9]+`. Unique across the manifest. */
  extensions: string[];
  /** Relative path to the HTML entry inside the plugin folder. Must be `.html`. */
  entry: string;
  /**
   * Attachment budget for this rule, in bytes. Defaults to the host cap of
   * 8 MiB and cannot be raised above it.
   */
  maxBytes?: number;
};

export type PluginManifest = {
  /** Globally unique, lowercase: `[a-z0-9][a-z0-9._-]{1,63}`. */
  id: string;
  /** Shown in the settings page. */
  name: string;
  version: string;
  /** Protocol version. Only `1` exists. */
  api: 1;
  /** Only `"sandbox-iframe"` exists. */
  runtime: "sandbox-iframe";
  contributes: {
    preview: PreviewRule[];
  };
  /** Must stay empty: any entry refuses the install. */
  capabilities: [];
  limits?: {
    /** Wait for `qbird:ready` before declaring the plugin unresponsive. 1000–60000 ms. */
    timeoutMs?: number;
  };
};
