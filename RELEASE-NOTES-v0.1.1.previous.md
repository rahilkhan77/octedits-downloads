Windows x64 release 0.1.1.

- Restored the original Octedits app branding and icon.
- Improved local backend startup recovery, device activation and guided setup.
- Verified clean native Windows installation, missing-dependency guidance, launch and uninstall; separately verified licensed import, editing, preview and decoded MP4 export.
- Direct local editing is available. Codex ChatGPT sign-in and connection readiness were verified; an actual Codex model edit is not yet verified.

**Prerequisites:** FFmpeg (including FFprobe) and Python/Whisper for applicable editing workflows; follow the guided setup. This is an unsigned Windows installer. Windows SmartScreen may display a warning. macOS is not part of this release.

SHA-256: `689b83ecc65971af7325b8a64d1740eface47a31a9cd51656330b6f194f85e2d`

QA: [clean Windows](https://github.com/rahilkhan77/octedits-downloads/actions/runs/52538265032), [licensed editing](https://github.com/rahilkhan77/octedits-downloads/actions/runs/52534319968) (licensed editing passed; the clean harness in that earlier run was superseded by the clean Windows pass).
