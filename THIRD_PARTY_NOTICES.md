# Third-party notices

## Simplepush

The protocol of this integration (`src/simplepush.js`) follows the official Simplepush developer guide
(developer.simplepu.sh, "curl" and "Sending notifications", read on 2026-12-02) and the JSON shapes of the
official TypeScript SDK `@simplepush/sdk`.

The end-to-end protection (`src/crypto.js`: key derivation, fingerprint, sealing of a text field) is ported
from `src/crypto.ts` of `@simplepush/sdk` 0.12.0 (https://github.com/simplepush/simplepush-js), dual-licensed
"MIT OR Apache-2.0"; this port uses it under the MIT license:

```
MIT License

Copyright (c) 2026 Timm Schaeuble

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

`@simplepush/sdk` itself is a development dependency only (the tests check the port against it); it is not
shipped in the image.

## libsodium

Runtime dependency `libsodium-wrappers-sumo` (and `libsodium-sumo`), installed from npm, ISC license:

```
Copyright (c) 2015-2026
Ahmad Ben Mrad <batikhsouri at gmail dot org>
Frank Denis <j at pureftpd dot org>
Ryan Lester <ryan at cyph dot com>

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

## Gladys

The `/data` store (`src/store.js`), the send queue and the pause come from gladys-synology-chat and
gladys-egauge (Apache-2.0, same author). The test servers and clocks in `test/kit/` come from gladys-testkit
(Apache-2.0, same author).

Runtime dependency: `@gladysassistant/integration-sdk` (Apache-2.0), installed from npm.

Simplepush and its logo are trademarks of Timm Schäuble. This integration is unofficial and is not affiliated with, endorsed or sponsored by Timm Schäuble.
