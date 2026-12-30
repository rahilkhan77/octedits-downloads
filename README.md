# octedits-downloads

This repository holds official Octedits desktop installer release assets only. It does not contain application source code.

## Verify the SHA-256

On Windows, open PowerShell in the folder that contains the downloaded installer and run:

```powershell
Get-FileHash .\Octedits-Studio-Windows-Unsigned-0.1.1-x64.exe -Algorithm SHA256
```

Compare the `Hash` value with the SHA-256 published on the matching GitHub release.

Current Windows x64 installer (`Octedits-Studio-Windows-Unsigned-0.1.1-x64.exe`):

`689b83ecc65971af7325b8a64d1740eface47a31a9cd51656330b6f194f85e2d`

## Unsigned installers

Installers in this repository are currently unsigned. They may trigger Windows SmartScreen or Smart App Control. Keep Windows protection on.

## Links

- Trust and security details: https://octedits.com/trust/
- Download: https://octedits.com/download/

## Security contact

Report security issues to support@octedits.com.
