const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const CSV = 'name,url,credit,links_work,updated,best\n' +
  'Kanye West,yetracker.net,C,1,1,true\n' +
  'Kanye West,1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd,C,1,0,false\n' +
  '"Tyler, The Creator",tylertracker.net,"multi\nline",1,1,false\n' +
  'Lil Uzi Vert,uzitracker.net,C,0,0,false\n';

const TRACKER = {
  name: "Ye Tracker",
  eras: [
    { name: "Graduation", cover_art: "https://i.ibb.co/grad.jpg", tracks: [
      { name: { raw: "Good Night", title: "\u2B50 Good Night", credits: ["(feat. Mos Def)"] }, track_length: "3:01",
        available_length: "OG File", quality: "CD Quality", links: [{ url: "https://pillowcase.su/f/aaaa1111" }] },
      { name: { title: "Barry Bonds [V1]", credits: [] }, available_length: "Snippet", quality: "Recording",
        links: [{ url: "https://youtu.be/xyz" }] },
      { name: { title: "Homecoming [V2]", credits: [] }, track_length: "1:02:03", available_length: "Snippet",
        links: [{ url: "https://imgur.gg/f/Img123" }] }
    ] },
    { name: "Yeezus", tracks: [
      { name: { title: "Hold My Liquor [V1]", credits: ["(prod. Mike Dean)"] }, track_length: "4:00",
        available_length: "Full", quality: "High Quality", links: [{ url: "https://drive.google.com/file/d/GD_id-1/view" }] }
    ] },
    { name: "Empty", tracks: [{ name: { title: "Nothing" }, links: [] }] }
  ]
};

function load(routes, opts = {}) {
  const calls = [], downloads = [], store = {};
  function reply(url) {
    for (const [pat, res] of routes) if (url.includes(pat)) return typeof res === "function" ? res(url) : res;
    return { ok: false, status: 404, body: "{}" };
  }
  const ctx = {
    console, Date, JSON, Math,
    registerExtension(ext) { ctx.ext = ext; },
    log: { debug() {}, info() {}, warn() {}, error() {} },
    gobackend: { sanitizeFilename: (s) => s.replace(/[\/\\:*?"<>|]/g, "_") },
    storage: { get: (k) => store[k], set: (k, v) => { store[k] = v; } },
    http: {
      get(url) { calls.push(url); return reply(url); },
      request(url, o) { calls.push("REQ " + url); return reply("REQ " + url); }
    },
    file: { download(url, p, o) { downloads.push({ url, p }); if (o && o.onProgress) o.onProgress(5, 10); return opts.downloadFails ? { success: false, error: "disk" } : { success: true }; } }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../sources/artistgrid/index.js"), "utf8"), ctx);
  ctx.ext.initialize(opts.settings || {});
  return { ext: ctx.ext, calls, downloads };
}

const plain = (x) => JSON.parse(JSON.stringify(x));
const ok = (body) => ({ ok: true, status: 200, body: typeof body === "string" ? body : JSON.stringify(body), headers: {} });
const base = () => [["artists.csv", ok(CSV)], ["trackerapi.artistgrid.cx/sh/yetracker.net/", ok(TRACKER)]];

test("artist search uses the directory, aliases and alt trackers", () => {
  const { ext } = load(base());
  const res = ext.customSearch("kanye", {});
  assert.deepStrictEqual(plain(res.filter((r) => r.item_type === "artist").map((r) => [r.name, r.id, r.artist_id])), [
    ["Kanye West", "yetracker.net", "yetracker.net"],
    ["Kanye West [Alt]", "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd", "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"]
  ]);
  // Best match's songs follow, tagged so artist pages can load the tracker and era.
  const songs = res.filter((r) => r.item_type === "track");
  assert.deepStrictEqual(plain(songs.map((t) => [t.name, t.id, t.artist_id, t.album_id])), [
    ["Good Night", "pillows.su/f/aaaa1111", "yetracker.net", "yetracker.net|0"],
    ["Hold My Liquor [V1]", "drive.google.com/file/d/GD_id-1/view", "yetracker.net", "yetracker.net|1"]
  ]);
  assert.ok(songs.every((t) => !t.id.includes(":")));
  assert.strictEqual(res[0].images, "https://assets.artistgrid.cx/jpg/kanyewest.jpg");
  assert.strictEqual(ext.customSearch("tyler", {})[0].name, "Tyler, The Creator");
  assert.strictEqual(ext.customSearch("zzzz", {}).length, 0);
});

test("artist + song search returns downloadable tracks only", () => {
  const { ext } = load(base());
  for (const q of ["kanye west good night", "Kanye West - good", "ye: good night"]) {
    const res = ext.customSearch(q, {});
    assert.strictEqual(res.length, 1, q);
    assert.strictEqual(res[0].id, "pillows.su/f/aaaa1111");
    assert.strictEqual(res[0].name, "Good Night");
    assert.strictEqual(res[0].artists, "Kanye West");
    assert.strictEqual(res[0].album_name, "Graduation");
    assert.strictEqual(res[0].duration_ms, 181000);
    assert.match(res[0].description, /OG File · CD Quality — \(feat\. Mos Def\)/);
  }
  assert.strictEqual(ext.customSearch("kanye barry bonds", {}).length, 0);
  assert.strictEqual(ext.searchTracks("kanye mike dean", 5)[0].name, "Hold My Liquor [V1]");
});

test("artist page lists eras as albums and album lists tracks", () => {
  const { ext, calls } = load(base(), { settings: { include_snippets: false } });
  const artist = ext.getArtist("yetracker.net");
  assert.deepStrictEqual(plain(artist.albums.map((a) => [a.name, a.total_tracks])), [["Yeezus", 1], ["Graduation", 1]]);
  assert.deepStrictEqual(plain(artist.top_tracks.map((t) => [t.name, t.album_name])), [["Good Night", "Graduation"], ["Hold My Liquor [V1]", "Yeezus"]]);
  assert.strictEqual(ext.getArtist("artistgrid:yetracker.net").name, "Kanye West");
  const album = ext.getAlbum(artist.albums[1].id);
  assert.deepStrictEqual(plain(album.tracks.map((t) => t.name)), ["Good Night"]);
  assert.strictEqual(album.cover_url, "https://i.ibb.co/grad.jpg");
  assert.strictEqual(calls.filter((c) => c.includes("trackerapi")).length, 1, "tracker is cached");
});

test("handleURL accepts ArtistGrid and host links", () => {
  const { ext } = load(base());
  assert.strictEqual(ext.handleURL("https://artistgrid.cx/sh/yetracker.net/").artist.name, "Kanye West");
  assert.strictEqual(ext.handleURL("https://artistgrid.cx/view?id=yetracker.net").type, "artist");
  const t = ext.handleURL("https://pillowcase.su/f/beef01");
  assert.strictEqual(t.type, "track");
  assert.strictEqual(t.track.id, "pillows.su/f/beef01");
  assert.strictEqual(ext.handleURL("https://example.com/x").success, false);
});

test("downloads pillows files with the real extension and metadata", () => {
  const routes = base().concat([["REQ https://api.pillows.su/api/download/aaaa1111",
    { ok: true, status: 206, headers: { "Content-Type": ["audio/mpeg"], "Content-Disposition": ['attachment; filename="Good Night.flac"'] } }]]);
  const { ext, downloads } = load(routes);
  ext.customSearch("kanye good night", {});
  const progress = [];
  const res = ext.download("https://pillows.su/f/aaaa1111", "ORIGINAL", "/out/Good Night.mp3", (p) => progress.push(p));
  assert.strictEqual(res.success, true, res.error);
  assert.strictEqual(res.format, "flac");
  assert.strictEqual(res.file_path, "/out/Good Night.flac");
  assert.strictEqual(res.album, "Graduation");
  assert.deepStrictEqual(plain(downloads), [{ url: "https://api.pillows.su/api/download/aaaa1111", p: "/out/Good Night.flac" }]);
  assert.deepStrictEqual(plain(progress), [50]);

  for (const id of ["pillows.su/f/aaaa1111", "//pillows.su/f/aaaa1111", "artistgrid:pillows.su/f/aaaa1111"])
    assert.strictEqual(ext.getDownloadUrl(id).url, "https://api.pillows.su/api/download/aaaa1111", id);
  const req = ext.download({ track_id: "https://pillows.su/f/aaaa1111", output_dir: "/dl" }, () => {});
  assert.strictEqual(req.file_path, "/dl/Good Night - Kanye West.flac");
});

test("imgur and drive links resolve; non-audio files are rejected", () => {
  const routes = base().concat([
    ["imgur.gg/api/file/Img123", ok({ name: "homecoming.m4a", type: "audio/mp4", cdnUrl: "https://b.imgur.gg/Img123-homecoming.m4a" })],
    ["imgur.gg/api/file/Pic9", ok({ name: "cover.png", type: "image/png", cdnUrl: "https://b.imgur.gg/Pic9.png" })],
    ["REQ https://b.imgur.gg/Img123", { ok: true, status: 206, headers: { "content-type": "audio/mp4" } }],
    ["REQ https://fuck-unvaulted.artistgrid.cx/gd/GD_id-1", { ok: true, status: 206, headers: { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="notes.pdf"' } }]
  ]);
  const { ext, downloads } = load(routes);
  const a = ext.download("https://imgur.gg/f/Img123", "ORIGINAL", "/out/a", null);
  assert.strictEqual(a.success, true, a.error);
  assert.strictEqual(a.file_path, "/out/a.m4a");
  const b = ext.download("https://imgur.gg/f/Pic9", "ORIGINAL", "/out/b", null);
  assert.strictEqual(b.error_type, "not_found");
  const c = ext.download("https://drive.google.com/file/d/GD_id-1/view", "ORIGINAL", "/out/c", null);
  assert.match(c.error, /not audio/);
  assert.strictEqual(downloads.length, 1);
  assert.strictEqual(ext.download("https://youtu.be/xyz", "ORIGINAL", "/out/d", null).error_type, "not_found");
});

test("tracker errors and failed downloads are reported", () => {
  const routes = [["artists.csv", ok(CSV)],
    ["trackerapi.artistgrid.cx/sh/uzitracker.net/", { ok: false, status: 451, body: '{"error":"This sheet has been taken down"}' }],
    ["REQ https://api.pillows.su", { ok: true, status: 206, headers: { "content-type": "audio/mpeg" } }]];
  const { ext } = load(routes, { downloadFails: true });
  assert.throws(() => ext.getArtist("uzitracker.net"), /taken down/);
  assert.strictEqual(ext.handleURL("https://artistgrid.cx/sh/uzitracker.net/").error, "This sheet has been taken down");
  assert.deepStrictEqual(plain(ext.customSearch("uzi xo tour", {})), []);
  const r = ext.download("https://pillows.su/f/aaaa1111", "ORIGINAL", "/out/x.mp3", null);
  assert.strictEqual(r.error_type, "download_error");
});

test("title matches rank above credit matches; full artist names are not split", () => {
  const tracker = { name: "T", eras: [{ name: "E", tracks: [
    { name: { title: "Goodbye", credits: ["(Good Night)"] }, available_length: "Full", links: [{ url: "https://pillows.su/f/01" }] },
    { name: { title: "Good Night [V2]", credits: [] }, available_length: "Full", links: [{ url: "https://pillows.su/f/02" }] }
  ] }] };
  const csv = CSV + "Frank Ocean,franktracker.net,C,1,1,true\n";
  const { ext } = load([["artists.csv", ok(csv)], ["sh/yetracker.net/", ok(tracker)]]);
  assert.deepStrictEqual(plain(ext.customSearch("kanye good night", {}).map((t) => t.name)), ["Good Night [V2]", "Goodbye"]);
  assert.deepStrictEqual(plain(ext.customSearch("frank ocean", {}).map((r) => r.item_type)), ["artist"]);
});
