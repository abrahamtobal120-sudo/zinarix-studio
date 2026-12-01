# parseCsv(text, options)

Reads CSV text (RFC 4180 style) and returns its rows.

- Fields are separated by `options.delimiter` (default `,`) and rows by `\n` or `\r\n`.
- A field may be wrapped in double quotes. Inside quotes the delimiter, `\n` and `\r\n` are
  part of the field, and `""` stands for one `"`.
- Spaces are kept as they are (no trimming), also around quoted fields' content.
- One final line break at the end of the text does not start an empty row. Empty text gives
  no rows.
- Without `options.header` it returns an array of arrays of strings.
- With `options.header: true` the first row gives the keys and it returns one object per
  following row. Missing fields become `""`; extra fields are an error.
- A quote that is never closed, or text right after a closing quote (`"ab"c`), throws an
  `Error` whose message contains the row number (1-based, counting the header).
