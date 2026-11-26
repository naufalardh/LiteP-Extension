var ARTISTS_CSV = "https://artists.artistgrid.cx/artists.csv";
var TRACKER_API = "https://trackerapi.artistgrid.cx";
var ASSETS = "https://assets.artistgrid.cx";
var PROXY = "https://fuck-unvaulted.artistgrid.cx";
var ARTIST_TTL_MS = 30 * 60 * 1000;
var TRACKER_CACHE_SIZE = 2;
var AUDIO_EXT = { mp3: 1, m4a: 1, flac: 1, wav: 1, ogg: 1, opus: 1, aac: 1, aiff: 1, aif: 1, alac: 1 };
var COMPLETE = /^(full|og file|tagged|beat only|full\b.*|og\b.*)$/i;
var ALIASES = {
  kanye: "Kanye West", ye: "Kanye West", yeezus: "Kanye West", uzi: "Lil Uzi Vert", kdot: "Kendrick Lamar",
  rocky: "A$AP Rocky", asap: "A$AP Rocky", frank: "Frank Ocean", tyler: "Tyler, The Creator",
  thug: "Young Thug", thugger: "Young Thug", travis: "Travis Scott", trav: "Travis Scott",
  weeknd: "The Weeknd", abel: "The Weeknd", carti: "Playboi Carti", juice: "Juice WRLD"
};

var settings = {};
var artistsCache = null;
var trackers = [];
var trackMeta = {};

function initialize(config) { settings = config || {}; return true; }
function cleanup() { artistsCache = null; trackers = []; trackMeta = {}; }

function errorText(e) { return String(e && e.message ? e.message : e); }

function header(res, name) {
  var h = (res && res.headers) || {}, want = name.toLowerCase();
  for (var k in h) if (k.toLowerCase() === want) return Array.isArray(h[k]) ? String(h[k][0] || "") : String(h[k] || "");
  return "";
}

function getJSON(url) {
  var res = http.get(url, { "Accept": "application/json" });
  if (!res.ok) {
    var msg = "HTTP " + (res.status || res.statusCode);
    try { var body = JSON.parse(res.body); if (body && body.error) msg = body.error; } catch (e) {}
    throw new Error(msg);
  }
  return JSON.parse(res.body);
}

// ------------------------------------------------------------------ artists

function parseCsv(text) {
  var rows = [], row = [], field = "", quoted = false;
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted;
    } else if (c === "," && !quoted) { row.push(field); field = ""; }
    else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function imageFor(name) { return ASSETS + "/jpg/" + name.toLowerCase().replace(/[^a-z0-9]/g, "") + ".jpg"; }

function parseArtists(text) {
  var rows = parseCsv(text), head = (rows.shift() || []).map(function (h) { return h.replace(/^\uFEFF/, "").trim(); });
  var ni = head.indexOf("name"), ui = head.indexOf("url"), wi = head.indexOf("links_work"), bi = head.indexOf("best");
  if (ni < 0 || ui < 0) throw new Error("ArtistGrid artist list has an unexpected format");
  var counts = {}, out = [];
  for (var r = 0; r < rows.length; r++) {
    var name = (rows[r][ni] || "").trim(), id = (rows[r][ui] || "").trim();
    if (!name || !id) continue;
    var n = counts[name] || 0;
    counts[name] = n + 1;
    var display = n === 0 ? name : name + " [Alt" + (n > 1 ? " #" + n : "") + "]";
    out.push({ name: display, base: name, id: id, image: imageFor(display),
               working: wi < 0 || Number(rows[r][wi]) === 1, best: bi >= 0 && String(rows[r][bi]).trim() === "true" });
  }
  return out;
}

function loadArtists() {
  var now = Date.now();
  if (artistsCache && now - artistsCache.at < ARTIST_TTL_MS) return artistsCache.list;
  var cached = null;
  try { cached = storage.get("artists_csv"); } catch (e) {}
  if (cached && cached.text && now - cached.at < ARTIST_TTL_MS) {
    artistsCache = { at: cached.at, list: parseArtists(cached.text) };
    return artistsCache.list;
  }
  var res = http.get(ARTISTS_CSV, {});
  if (!res.ok) {
    if (cached && cached.text) { artistsCache = { at: now, list: parseArtists(cached.text) }; return artistsCache.list; }
    throw new Error("ArtistGrid artist list unavailable (HTTP " + res.status + ")");
  }
  try { storage.set("artists_csv", { at: now, text: res.body }); } catch (e) {}
  artistsCache = { at: now, list: parseArtists(res.body) };
  return artistsCache.list;
}

function norm(s) {
  return String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\$/g, "s").replace(/[^a-z0-9]+/g, " ").trim();
}

function artistScore(artist, q) {
  var n = norm(artist.base);
  if (!q) return 0;
  var s = n === q ? 100 : n.indexOf(q) === 0 ? 80 : (" " + n).indexOf(" " + q) >= 0 ? 60 : n.indexOf(q) >= 0 ? 40 : 0;
  if (!s) return 0;
  if (artist.name !== artist.base) s -= 5;
  if (artist.best) s += 3;
  if (!artist.working) s -= 20;
  return s;
}

function findArtists(query, limit) {
  var list = loadArtists(), q = norm(query), alias = ALIASES[q];
  if (alias) q = norm(alias);
  var scored = [];
  for (var i = 0; i < list.length; i++) {
    var s = artistScore(list[i], q);
    if (s > 0) scored.push({ s: s, a: list[i] });
  }
  scored.sort(function (x, y) { return y.s - x.s || x.a.name.localeCompare(y.a.name); });
  return scored.slice(0, limit || 10).map(function (x) { return x.a; });
}

// Longest artist name (or alias) that starts the query: "kanye west hurricane" -> Kanye West + "hurricane".
function splitArtistQuery(query) {
  var raw = String(query || ""), sep = raw.search(/\s[-\u2013\u2014:]\s|\s*:\s*/);
  if (sep > 0) {
    var left = raw.slice(0, sep), right = raw.slice(sep).replace(/^\s*[-\u2013\u2014:]\s*/, "");
    var hits = findArtists(left, 1);
    if (hits.length && norm(right)) return { artist: hits[0], song: norm(right) };
  }
  var q = norm(raw), best = null, bestLen = 0, list = loadArtists();
  for (var x = 0; x < list.length; x++) if (norm(list[x].base) === q) return null;
  var candidates = list.map(function (a) { return { a: a, n: norm(a.base) }; });
  for (var k in ALIASES) {
    var target = norm(ALIASES[k]);
    for (var j = 0; j < list.length; j++) if (norm(list[j].base) === target) { candidates.push({ a: list[j], n: k }); break; }
  }
  for (var i = 0; i < candidates.length; i++) {
    var n = candidates[i].n;
    if (n.length > bestLen && q.length > n.length + 1 && q.indexOf(n + " ") === 0 &&
        (!best || candidates[i].a.name === candidates[i].a.base || n.length > bestLen)) {
      best = candidates[i].a; bestLen = n.length;
    }
  }
  return best ? { artist: best, song: q.slice(bestLen + 1) } : null;
}

function artistById(id) {
  var list = loadArtists();
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

// ----------------------------------------------------------------- trackers

function trackerId(input) {
  var s = String(input || "").trim(), m;
  if ((m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(s))) return m[1];
  if ((m = /artistgrid\.cx\/(?:sh|view)\/([^/?#]+)/.exec(s))) return decodeURIComponent(m[1]);
  if ((m = /[?&]id=([^&#]+)/.exec(s)) && /artistgrid\.cx/.test(s)) return decodeURIComponent(m[1]);
  return s;
}

function loadTracker(id) {
  for (var i = 0; i < trackers.length; i++) if (trackers[i].id === id) return trackers[i].data;
  var data = getJSON(TRACKER_API + "/sh/" + encodeURIComponent(id) + "/");
  if (!data || !Array.isArray(data.eras)) throw new Error("This tracker has no eras");
  var slim = { name: data.name, eras: data.eras.map(function (e, index) {
    return { id: eraId(id, index), name: e.name || "Unknown era", aka: e.aka, cover: e.cover_art || "", description: e.description || "",
             tracks: (e.tracks || []).map(slimTrack).filter(Boolean) };
  }) };
  trackers.unshift({ id: id, data: slim });
  if (trackers.length > TRACKER_CACHE_SIZE) trackers.pop();
  return slim;
}

function slimTrack(t) {
  var links = [];
  for (var i = 0; i < (t.links || []).length; i++) {
    var urls = String(t.links[i].url || "").match(/https?:\/\/[^\s]+?(?=https?:\/\/|\s|$)/g) || [];
    for (var j = 0; j < urls.length; j++) if (hostOf(urls[j])) links.push(normalizeLink(urls[j]));
  }
  if (!links.length) return null;
  var name = t.name || {};
  return {
    title: String(name.title || name.raw || "Untitled").replace(/^[^\w(\[]+\s*/, "").trim() || "Untitled",
    credits: (name.credits || []).join(" "),
    length: t.track_length || "", available: t.available_length || "", quality: t.quality || "",
    sub: t.sub_era || "", links: links
  };
}

// Accepts full URLs, scheme-less IDs ("pillows.su/f/x"), "//" and "artistgrid:" prefixes.
function normalizeLink(url) {
  var s = String(url || "").trim().replace(/^artistgrid:/, "").replace(/^\/\//, "");
  if (!/^https?:\/\//.test(s)) s = "https://" + s;
  return s.replace(/pillowcase\.su/g, "pillows.su").replace(/[)\],.]+$/, "");
}

// Track IDs carry no scheme: hosts strip everything before the first ":" of an ID.
function linkId(url) { return normalizeLink(url).replace(/^https?:\/\//, ""); }

function hostOf(url) {
  var u = String(url);
  if (/https?:\/\/(?:www\.)?pillow(?:s|case)\.su\/f\/[a-f0-9]+/.test(u)) return "pillows";
  if (/https?:\/\/(?:www\.)?pixeldrain\.com\/[ud]\/[a-zA-Z0-9]+/.test(u)) return "pixeldrain";
  if (/https?:\/\/(?:[a-z0-9-]+\.)?imgur\.gg\/(?:f\/)?[a-zA-Z0-9]+/.test(u)) return "imgur";
  if (/https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[^/]+\/[^/?#]+/.test(u) && !/\/sets\//.test(u)) return "soundcloud";
  if (/https?:\/\/drive\.google\.com\/file\/d\/[a-zA-Z0-9_-]+/.test(u)) return "googledrive";
  if (/https?:\/\/(?:www\.)?exoshare\.org\/share\/[^/?#]+/.test(u)) return "exoshare";
  if (/https?:\/\/(?:[a-z0-9-]+\.)?juicewrldapi\.com\/juicewrld/.test(u)) return "juicewrldapi";
  return "";
}

function durationMs(s) {
  var m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
  return m ? (((+m[1] || 0) * 60 + +m[2]) * 60 + +m[3]) * 1000 : 0;
}

function wanted(t) { return settings.include_snippets !== false || COMPLETE.test(t.available.trim()); }

function toTrack(t, artist, era, number) {
  var link = t.links[0], id = linkId(link);
  var label = [t.available, t.quality].filter(function (x) { return x && x !== "Not Available"; }).join(" \u00b7 ");
  var track = {
    id: id, name: t.title, artists: artist.base, album_name: era.name, album_artist: artist.base,
    duration_ms: durationMs(t.length), track_number: number, disc_number: 1,
    images: era.cover || artist.image, cover_url: era.cover || artist.image,
    description: [label, t.credits].filter(Boolean).join(" \u2014 "), item_type: "track", provider_id: "artistgrid",
    artist_id: artist.id, album_id: era.id || ""
  };
  trackMeta[link] = track;
  return track;
}

function eraTracks(artist, era) {
  var out = [];
  for (var i = 0; i < era.tracks.length; i++) if (wanted(era.tracks[i])) out.push(toTrack(era.tracks[i], artist, era, out.length + 1));
  return out;
}

function artistItem(a) {
  return { id: a.id, name: a.name, artists: a.name, images: a.image, cover_url: a.image, item_type: "artist", provider_id: "artistgrid", artist_id: a.id };
}

function eraId(artistId, index) { return artistId + "|" + index; }

function eraItem(artist, era, index) {
  var count = 0;
  for (var i = 0; i < era.tracks.length; i++) if (wanted(era.tracks[i])) count++;
  return {
    id: eraId(artist.id, index), name: era.name, artists: artist.base, album_name: era.name,
    images: era.cover || artist.image, cover_url: era.cover || artist.image, total_tracks: count,
    album_type: "album", item_type: "album", provider_id: "artistgrid"
  };
}

function artistFor(id, data) {
  var a = artistById(id);
  if (a) return a;
  var name = String((data && data.name) || id).replace(/^copy of\s+/i, "").replace(/\s*\b(tracker|unreleased|discography)\b.*$/i, "").trim() || id;
  return { id: id, name: name, base: name, image: imageFor(name), working: true, best: false };
}

// ---------------------------------------------------------------- metadata

function songScore(t, era, song, words) {
  var title = norm(t.title), hay = " " + norm(t.title + " " + t.credits + " " + era.name);
  for (var w = 0; w < words.length; w++) if (hay.indexOf(" " + words[w]) < 0) return 0;
  if (title === song || title.indexOf(song + " ") === 0) return 4;
  if ((" " + title + " ").indexOf(" " + song + " ") >= 0) return 3;
  if (hay.indexOf(" " + song) >= 0) return 2;
  return 1;
}

function searchSongs(artist, song, limit) {
  var data = loadTracker(artist.id), words = song.split(" "), hits = [];
  for (var e = 0; e < data.eras.length; e++) {
    var era = data.eras[e];
    for (var i = 0; i < era.tracks.length; i++) {
      var t = era.tracks[i], s = wanted(t) ? songScore(t, era, song, words) : 0;
      if (s) hits.push({ s: s, n: hits.length, t: t, era: era, i: i });
    }
  }
  hits.sort(function (a, b) { return b.s - a.s || a.n - b.n; });
  return hits.slice(0, limit).map(function (h) { return toTrack(h.t, artist, h.era, h.i + 1); });
}

function customSearch(query, options) {
  var limit = Math.min((options && options.limit) || 50, 100);
  try {
    var split = splitArtistQuery(query);
    if (split) return searchSongs(split.artist, split.song, limit);
    var artists = findArtists(query, 20), out = artists.map(artistItem);
    // Apps that build artist pages from search songs need the best match's songs too.
    if (artists.length && artists[0].working) {
      try {
        var data = loadTracker(artists[0].id);
        out = out.concat(topTracks(artistFor(artists[0].id, data), data, 30));
      } catch (e) { log.warn("ArtistGrid: " + artists[0].name + " tracker unavailable: " + errorText(e)); }
    }
    return out;
  } catch (e) {
    log.error("ArtistGrid search failed: " + errorText(e));
    return [];
  }
}

function searchTracks(query, limit) {
  try {
    var split = splitArtistQuery(query);
    return split ? searchSongs(split.artist, split.song, limit || 20) : [];
  } catch (e) { log.error("ArtistGrid searchTracks failed: " + errorText(e)); return []; }
}

function stripPrefix(id) { return String(id || "").replace(/^artistgrid:/, ""); }

function qualityRank(t) {
  var a = t.available.toLowerCase(), q = t.quality.toLowerCase();
  var r = /og file/.test(a) ? 3 : /^full|tagged/.test(a) ? 2 : /beat only/.test(a) ? 1 : 0;
  return r * 3 + (/lossless/.test(q) ? 2 : /cd|high/.test(q) ? 1 : 0);
}

// Best complete songs, newest eras first, so the artist page lists songs directly.
function topTracks(artist, data, limit) {
  var hits = [];
  for (var e = data.eras.length - 1; e >= 0; e--) {
    var era = data.eras[e];
    for (var i = 0; i < era.tracks.length; i++) {
      var t = era.tracks[i], r = qualityRank(t);
      if (r >= 6) hits.push({ r: r, n: hits.length, t: t, era: era, i: i });
    }
  }
  hits.sort(function (a, b) { return b.r - a.r || a.n - b.n; });
  return hits.slice(0, limit).map(function (h) { return toTrack(h.t, artist, h.era, h.i + 1); });
}

function getArtist(id) {
  var tid = trackerId(stripPrefix(id)), data = loadTracker(tid), artist = artistFor(tid, data), albums = [];
  for (var i = data.eras.length - 1; i >= 0; i--) {
    var item = eraItem(artist, data.eras[i], i);
    if (item.total_tracks) albums.push(item);
  }
  return {
    id: tid, name: artist.name, image_url: artist.image, images: artist.image, header_image: artist.image,
    albums: albums, releases: [], top_tracks: topTracks(artist, data, 50), item_type: "artist", provider_id: "artistgrid"
  };
}

function getAlbum(id) {
  id = stripPrefix(id);
  var cut = String(id).lastIndexOf("|");
  if (cut < 0) return null;
  var tid = String(id).slice(0, cut), index = +String(id).slice(cut + 1);
  var data = loadTracker(tid), era = data.eras[index];
  if (!era) return null;
  var artist = artistFor(tid, data), album = eraItem(artist, era, index);
  album.tracks = eraTracks(artist, era);
  album.total_tracks = album.tracks.length;
  return album;
}

function getTrack(id) {
  var link = normalizeLink(id);
  if (trackMeta[link]) return trackMeta[link];
  if (!hostOf(link)) return null;
  return { id: linkId(link), name: fileTitle(link), artists: "Unknown artist", album_name: "ArtistGrid", duration_ms: 0, provider_id: "artistgrid" };
}

function handleURL(url) {
  try {
    var s = String(url);
    if (hostOf(s)) return { success: true, type: "track", track: getTrack(s) };
    if (/artistgrid\.cx/.test(s)) {
      var artist = getArtist(trackerId(s));
      return { success: true, type: "artist", artist: artist };
    }
    return { success: false, error: "Unsupported ArtistGrid link" };
  } catch (e) {
    return { success: false, error: errorText(e) };
  }
}

function testConnection() {
  try {
    artistsCache = null;
    var n = loadArtists().length;
    return { success: true, message: "ArtistGrid lists " + n + " trackers" };
  } catch (e) { return { success: false, error: errorText(e) }; }
}

// ---------------------------------------------------------------- download

function fileTitle(link) {
  var m = /\/([^/?#]+)\/?$/.exec(link);
  return m ? decodeURIComponent(m[1]) : "ArtistGrid file";
}

function extOf(name) {
  var m = /\.([a-z0-9]{2,5})(?:$|[?#"])/i.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}

function extFromType(type) {
  type = String(type || "").toLowerCase();
  if (/mpeg|mp3/.test(type)) return "mp3";
  if (/flac/.test(type)) return "flac";
  if (/wav/.test(type)) return "wav";
  if (/mp4|m4a|aac/.test(type) && /audio/.test(type)) return "m4a";
  if (/ogg|opus/.test(type)) return "ogg";
  return "";
}

// Returns { url, ext } for a downloadable audio file, or { error, type }.
function resolve(link) {
  var host = hostOf(link), m;
  switch (host) {
    case "pillows":
      m = /pillows\.su\/f\/([a-f0-9]+)/.exec(link);
      return { url: "https://api.pillows.su/api/download/" + m[1] };
    case "pixeldrain":
      m = /pixeldrain\.com\/[ud]\/([a-zA-Z0-9]+)/.exec(link);
      return { url: PROXY + "/" + m[1] };
    case "googledrive":
      m = /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/.exec(link);
      return { url: PROXY + "/gd/" + m[1] };
    case "soundcloud":
      m = /soundcloud\.com\/([^/]+\/[^/?#]+)/.exec(link);
      return { url: "https://sc.monochrome.tf/_/restream/" + m[1], ext: "mp3" };
    case "juicewrldapi":
      return { url: link };
    case "imgur": {
      m = /imgur\.gg\/(?:f\/)?([a-zA-Z0-9]+)/.exec(link);
      var info = getJSON("https://imgur.gg/api/file/" + m[1]);
      var type = String(info.mediaType || info.mimeType || info.type || "");
      var ext = extOf(info.name) || extFromType(type);
      if (!AUDIO_EXT[ext] && !/^audio\//.test(type)) return { error: "Imgur.gg file is not audio (" + (info.name || type) + ")", type: "not_found" };
      return { url: info.cdnUrl, ext: ext };
    }
    case "exoshare": {
      m = /exoshare\.org\/share\/([^/?#]+)/.exec(link);
      var share = getJSON(PROXY + "/exo/" + m[1]);
      var files = (share && share.files) || [];
      for (var i = 0; i < files.length; i++) if (files[i] && files[i].id) return { url: PROXY + "/exo/" + m[1] + "/files/" + files[i].id, ext: extOf(files[i].name) };
      return { error: "Exoshare share has no files", type: "not_found" };
    }
  }
  return { error: "Unsupported file host: " + link, type: "not_found" };
}

// Reads the file name or type from a one-byte ranged request.
function probeExt(url) {
  try {
    var res = http.request(url, { method: "GET", headers: { "Range": "bytes=0-0" } });
    if (!res || (res.status >= 400 && res.status !== 416)) return { status: res && res.status };
    var disposition = header(res, "content-disposition"), type = header(res, "content-type");
    var name = (/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition) || [])[1] || "";
    return { ext: extOf(decodeURIComponent(name)) || extFromType(type), name: name, type: type };
  } catch (e) { return {}; }
}

function withExt(p, ext) {
  var m = /\.[A-Za-z0-9]{2,5}$/.exec(p);
  if (m && m[0].toLowerCase() === "." + ext) return p;
  return m ? p.slice(0, m.index) + "." + ext : p + "." + ext;
}

// Supports download(request, progress) and download(trackId, quality, outputPath, progress).
function download(a, b, c, d) {
  var req = a && typeof a === "object" ? a : null;
  var link = req ? (req.track_id || req.service_track_id || req.source_id || req.id) : a;
  var outputPath = req ? (req.output_path || req.outputPath || null) : c;
  var cb = req ? b : d, scale = req ? 1 : 100;
  try {
    link = normalizeLink(link);
    if (!hostOf(link)) return { success: false, error_type: "not_found", error: "Not an ArtistGrid file link: " + link };
    var target = resolve(link);
    if (target.error) return { success: false, error: target.error, error_type: target.type || "stream_error" };
    var probe = probeExt(target.url);
    if (probe.status >= 400) return { success: false, error: "File host returned HTTP " + probe.status, error_type: probe.status === 404 ? "not_found" : "stream_error" };
    var ext = probe.ext || target.ext || "mp3";
    if (!AUDIO_EXT[ext]) return { success: false, error: "Linked file is not audio (" + (probe.name || ext) + ")", error_type: "not_found" };

    var meta = trackMeta[link] || {};
    if (!outputPath) {
      var dir = (req && (req.output_dir || req.outputDir)) || "";
      var base = gobackend.sanitizeFilename((meta.name || (req && req.track_name) || fileTitle(link)) + (meta.artists ? " - " + meta.artists : ""));
      outputPath = (dir ? dir + "/" : "") + base + "." + ext;
    } else outputPath = withExt(outputPath, ext);

    var res = file.download(target.url, outputPath, {
      onProgress: function (received, total) {
        if (typeof cb === "function" && total > 0) { try { cb((received / total) * scale); } catch (e) {} }
      }
    });
    if (!res || !res.success) return { success: false, error: "Download failed: " + ((res && res.error) || "unknown"), error_type: "download_error" };

    var out = { success: true, file_path: outputPath, format: ext };
    if (meta.name) {
      out.title = meta.name; out.artist = meta.artists; out.album = meta.album_name;
      out.album_artist = meta.album_artist; out.track_number = meta.track_number; out.cover_url = meta.cover_url;
    }
    return out;
  } catch (e) {
    return { success: false, error: errorText(e), error_type: "stream_error" };
  }
}

function getDownloadUrl(trackId) {
  try {
    var target = resolve(normalizeLink(trackId && typeof trackId === "object" ? trackId.track_id : trackId));
    return target.error ? { success: false, error: target.error } : { success: true, url: target.url, format: target.ext || probeExt(target.url).ext || "mp3" };
  } catch (e) { return { success: false, error: errorText(e) }; }
}

function checkAvailability() { return { available: false }; }

registerExtension({
  initialize: initialize, cleanup: cleanup, testConnection: testConnection,
  customSearch: customSearch, searchTracks: searchTracks,
  getArtist: getArtist, getAlbum: getAlbum, getTrack: getTrack, handleURL: handleURL,
  checkAvailability: checkAvailability, getDownloadUrl: getDownloadUrl, download: download
});
