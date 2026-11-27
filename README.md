# LiteP-Extension

LiteP Mornye extension repository.

## Add to Mornye

Add this repository URL in Mornye's extension store settings:

```
https://raw.githubusercontent.com/naufalardh/LiteP-Extension/main/registry.json
```

## Extensions

| Extension | Type | Description |
|-----------|------|-------------|
| [ArtistGrid](sources/artistgrid) | Metadata + download | Search [ArtistGrid](https://artistgrid.cx/) trackers by artist and song, browse eras as albums, and download linked files from Pillows, Imgur.gg, Google Drive, Pixeldrain, Exoshare, SoundCloud and the Juice WRLD API. |
| [SoundCloud (LiteP)](sources/soundcloudlite) | Metadata + download | Fork of the store SoundCloud extension (1.0.15). SoundCloud now only serves AAC HLS; this saves it as M4A directly, so downloads work in LiteP, which has no FFmpeg. Tracks carry `artist_id` so artist pages load. Playlists show and open as albums (search, links, and artist discography). Live check: `node tests/soundcloud_live.cjs "query"`. |

### ArtistGrid search

- `frank ocean` or `ye` lists artists; open one to see its eras.
- `kanye west good night` or `playboi carti - kid cudi` lists tracks.
- Paste an `artistgrid.cx/sh/...`, `pillows.su/f/...` or `imgur.gg/f/...` link to open it.

YouTube and other non-file links are skipped. Links that point to images, videos or PDFs fail with "not audio".

## Development

Requires Node 22 and Python 3.

```sh
node --test tests/*.test.cjs              # mocked tests
node tests/live.cjs "kanye west good night"  # live search + download
python3 scripts/build_packages.py          # rebuild extensions/*.sflx and registry.json
python3 scripts/build_packages.py --check
```

Bump `version` in `sources/<id>/manifest.json` before rebuilding so Mornye offers the update.
