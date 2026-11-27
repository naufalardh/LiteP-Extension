// Live check that SoundCloud downloads work without FFmpeg (as in LiteP): node tests/soundcloud_live.cjs "query"
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path"), os = require("os"), vm = require("vm");
function curl(url, headers = {}, out) {
  const args = ["-sS", "--compressed", "-L", "-o", out || "-", "-w", "\n%{http_code}"];
  for (const [k, v] of Object.entries(headers || {})) args.push("-H", `${k}: ${v}`);
  const raw = execFileSync("curl", args.concat([url]), { maxBuffer: 1 << 28 }).toString();
  const i = raw.lastIndexOf("\n");
  return { statusCode: +raw.slice(i + 1), body: out ? "" : raw.slice(0, i), headers: {} };
}
const ctx = {
  URL, URLSearchParams, console, registerExtension(e) { ctx.ext = e; },
  log: { debug() {}, info() {}, warn: console.warn, error: console.error },
  storage: { get() {}, set() {} },
  utils: { randomUserAgent: () => "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36", isDownloadCancelled: () => false },
  matching: { compareStrings: (a, b) => (a === b ? 1 : 0), compareDuration: () => 1 },
  http: { get: (u, h) => curl(u, h) },
  file: {
    download(u, p, o) { const r = curl(u, o && o.headers, p); return r.statusCode < 300 ? { success: true, path: p } : { success: false, error: "HTTP " + r.statusCode }; },
    downloadSegments(segs, p) {
      fs.writeFileSync(p, Buffer.alloc(0));
      for (const s of segs) { const t = p + ".part"; curl(s.url, s.headers, t); fs.appendFileSync(p, fs.readFileSync(t)); fs.unlinkSync(t); }
      return { success: true, path: p };
    },
    delete(p) { try { fs.unlinkSync(p); } catch (e) {} }
  },
  ffmpeg: { convert: () => ({ success: false, error: "FFmpeg is not available in Mornye Lite" }) }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../sources/soundcloudlite/index.js"), "utf8"), ctx);
ctx.ext.initialize({});
const q = process.argv[2] || "lofi hip hop";
const res = ctx.ext.customSearch(q, { filter: "tracks" });
const list = Array.isArray(res) ? res : res.tracks || res.items || [];
console.log(`${list.length} results for "${q}"`);
const t = list.find((x) => x.item_type === "track");
console.log(t && [t.id, t.name, t.artists, t.artist_id, t.provider_id]);
const out = path.join(os.tmpdir(), "sc-live.flac");
const d = ctx.ext.download(t.id, "aac_160", out, () => {}, {});
console.log(d);
if (d.success) execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=format_name,duration", d.file_path], { stdio: "inherit" });
