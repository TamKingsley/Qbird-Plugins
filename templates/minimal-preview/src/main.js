import { definePreview } from "@qbird/plugin-sdk";

// Copy this file and replace the body. `definePreview` owns the three things the
// host cannot explain to you when they go wrong: echoing the token back, sending
// `ready` at the right moment, and reporting a crash that happens before the
// file arrives (which would otherwise look like a 20 s freeze).
//
// The map form routes by extension, which is what the host does anyway. Keep the
// keys in step with `plugin.json`; a missing one is reported as "这个插件不处理".
definePreview(
  {
    hello: ({ name, extension, bytes, size }) => {
      document.getElementById("name").textContent = name || "未命名文件";
      document.getElementById("ext").textContent = `.${extension}`;
      document.getElementById("size").textContent = `${size.toLocaleString()} 字节`;
      document.getElementById("head").textContent = hexdump(bytes, 256);
      document.getElementById("status").textContent = "";
    },
  },
  {
    // Draw your own error state here. The host paints its own panel over the
    // frame and offers "仍然显示"; this is what the user sees underneath.
    onError(_error, message) {
      const box = document.getElementById("error");
      box.textContent = message;
      box.style.display = "block";
      document.getElementById("status").textContent = "";
    },
  },
);

/// Shows at most `limit` bytes as offset / hex / ascii, the way `xxd` does.
function hexdump(bytes, limit) {
  const lines = [];
  for (let at = 0; at < Math.min(bytes.length, limit); at += 16) {
    const slice = [...bytes.subarray(at, at + 16)];
    const hex = slice.map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
    const ascii = slice.map((byte) => (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".")).join("");
    lines.push(`${at.toString(16).padStart(6, "0")}  ${hex.padEnd(47, " ")}  ${ascii}`);
  }
  if (bytes.length > limit) lines.push(`… 共 ${bytes.length.toLocaleString()} 字节`);
  return lines.join("\n") || "（空文件）";
}
