# shrink

Makes the images of a website smaller before publishing it.

```
shrink [options] <folder>
```

## Options

| Option | Default | Description |
|---|---|---|
| `--quality` | `82` | JPEG/WebP quality from 1 to 100 |
| `--max-width` | `1920` | resize images wider than this (pixels) |
| `--format` | `webp` | output format: webp, jpeg or png |
| `--out` | `dist/img` | folder for the shrunk images |
| `--keep-metadata` | `false` | keep EXIF data (camera, GPS) |

## License

MIT
