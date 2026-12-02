# Third-party components

- `lib/ffmpeg/ffmpeg.js`, `lib/ffmpeg/814.ffmpeg.js`: JavaScript wrapper from
  [@ffmpeg/ffmpeg](https://github.com/ffmpegwasm/ffmpeg.wasm) (MIT License, Copyright (c) 2019 Jerome Wu; full text below).
- ffmpeg core (`@ffmpeg/core` 0.12.6, FFmpeg compiled to WebAssembly, includes x264/x265):
  **not distributed with this module.** It is downloaded by the user's browser from
  https://unpkg.com/@ffmpeg/core@0.12.6/ on first use of audio/video conversion.
  It is licensed under the GPL; source: https://github.com/ffmpegwasm/ffmpeg.wasm and https://ffmpeg.org/.

## MIT License text for the ffmpeg.wasm wrapper

    MIT License

    Copyright (c) 2019 Jerome Wu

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
