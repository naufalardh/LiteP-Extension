// Live smoke test against the real ArtistGrid APIs: node tests/live.cjs "kanye west hurricane"
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path"), vm = require("vm");

function curl(url, opts = {}) {
  const hdr = path.join(require("os").tmpdir(), "ag-h.txt");
  const args = ["-sS", "--compressed", "-L", "-D", hdr, "-o", opts.out || "-", "-w", "%{http_code}"];
  for (const [k, v] of Object.entries(opts.headers || {})) args.push("-H", `${k}: ${v}`);
  let out = execFileSync("curl", args.concat(opts.out ? [url] : ["-o", "/dev/stdout", url]), { maxBuffer: 1 << 28 }).toString();
  const status = +out.slice(-3), body = out.slice(0, -3);
  const headers = {};
  for (const line of fs.readFileSync(hdr, "utf8").split(/\r?\n/)) { const i = line.indexOf(":"); if (i > 0) headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim(); }
  return { ok: status >= 200 && status < 300, status, body, headers };
}
const store = {};
const ctx = {
  console, registerExtension(e) { ctx.ext = e; },
  log: { debug() {}, info() {}, warn: console.warn, error: console.error },
  gobackend: { sanitizeFilename: (s) => s.replace(/[\/\\:*?"<>|]/g, "_") },
  storage: { get: (k) => store[k], set: (k, v) => { store[k] = v; } },
  http: { get: (u, h) => curl(u, { headers: h }), request: (u, o) => curl(u, o) },
  file: { download(u, p) { const r = curl(u, { out: p }); return r.ok ? { success: true } : { success: false, error: "HTTP " + r.status }; } }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../sources/artistgrid/index.js"), "utf8"), ctx);
ctx.ext.initialize({});
console.log(ctx.ext.testConnection());
const q = process.argv[2] || "kanye west good night";
const res = ctx.ext.customSearch(q, {});
console.log(`${res.length} results for "${q}"`);
res.slice(0, 5).forEach((t) => console.log(" -", t.item_type, "|", t.name, "|", t.album_name || "", "|", t.description || "", "|", t.id));
const track = res.find((t) => t.item_type === "track");
if (track) {
  const out = path.join(require("os").tmpdir(), "ag-live.mp3");
  const d = ctx.ext.download(track.id, "ORIGINAL", out, (p) => {});
  console.log(d);
  if (d.success) execFileSync("file", [d.file_path], { stdio: "inherit" });
}
const seed = res.find((t) => t.artist_id);
if (seed) {
  const a = ctx.ext.getArtist(seed.artist_id);
  console.log(`artist page ${a.name}: ${a.albums.length} eras, ${a.top_tracks.length} top songs`);
  const era = a.albums[0] && ctx.ext.getAlbum(a.albums[0].id);
  if (era) console.log(`era ${era.name}: ${era.tracks.length} songs`);
}
