# Media Replacer

A Foundry VTT 14 module that automatically serves WebP images when available instead of PNG/JPG for better performance.

## Features

- Automatically detects if a WebP version of an image exists
- Replaces PNG/JPG requests with WebP when available
- Works with local Foundry data files
- Minimal performance impact

## Installation

1. Place this module in your Foundry VTT `Data/modules/` directory
2. Enable the module in the Game Settings > Manage Modules
3. The module will automatically work - no configuration needed

## How It Works

When Foundry requests an image (e.g., `data/path/to/image.png`), the module checks if a WebP version exists at `data/path/to/image.webp`. If it does, the WebP version is served instead.

## Supported Formats

- PNG → WebP
- JPG/JPEG → WebP
- GIF → WebP
- BMP → WebP

## Requirements

- Foundry VTT 14 or higher

## License

MIT (see [LICENSE](LICENSE)). Third-party notes: [THIRD_PARTY.md](THIRD_PARTY.md).

## Contributors

Co-developed with [Claude](https://claude.com/claude-code) (Anthropic).
