# Third-party notices

## tuyapi

- https://github.com/codetheweb/tuyapi — MIT License, Copyright (c) 2017-2025 Max Isom
- Used at runtime as the unmodified npm package `tuyapi` for the Tuya local protocol (3.1 to 3.5). `src/scan.js` also uses its message parser and the published broadcast key to read the devices' own announcements on the home network.

## tuya-device-sharing-sdk

- https://github.com/tuya/tuya-device-sharing-sdk — MIT License, Copyright (c) 2023 Tuya
- `src/tuyaCloud.js` is a JavaScript port of its account link by scanned code (`tuya_sharing/user.py`), its request signing and encryption (`tuya_sharing/customerapi.py`) and the requests that list homes and devices (`tuya_sharing/home.py`, `tuya_sharing/device.py`). Not bundled.

## Home Assistant

- https://github.com/home-assistant/core — Apache License 2.0
- No code is copied. The account link uses the same public client values Home Assistant's Tuya integration publishes for Tuya's device-sharing service.

MIT License (applies to tuyapi and tuya-device-sharing-sdk):

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
