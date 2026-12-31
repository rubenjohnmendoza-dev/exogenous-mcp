# TLC

The model checker isn't stored in this repository. Download the official release and check it:

```sh
gh release download v1.8.0 -R tlaplus/tlaplus -p tla2tools.jar -D tools
sha256sum tools/tla2tools.jar
```

The checksum has to be `649f217632db06cd5ae2f6e4fc82a0ea0872e6471f7b6b59fe19a3e02db5abdf` (4,515,345 bytes, TLC 2026.12.31.003343, revision 209da27).

**Keep the old file if you have it.** The one pinned on 28 December 2026 made the recorded results, and the address above no longer serves it. The author keeps a copy in the local `tools` folder, which Git ignores.

**If it differs, upstream has built the file again.** The v1.8.0 release is updated in place, so its address doesn't always give the same file. Don't just change the checksum. Compare the new file with the old one, run `python formal/check.py --quick` and `python formal/plans.py` with it, and change the pin only if the results are the same.

| Pinned | Checksum | Revision | What was checked |
|---|---|---|---|
| 28 December 2026 | `660e7b331afbf57249801377f8352d12d953c838bf94e1dedd6b4c42bc6766c8` | 52a6ba2 | Made the recorded results in [formal](../formal) |
| 31 December 2026 | `649f217632db06cd5ae2f6e4fc82a0ea0872e6471f7b6b59fe19a3e02db5abdf` | 209da27 | Apart from the manifest, only classes of the PlusCal translator differ, and these specifications don't use PlusCal. The quick check and all 112 plans give the recorded results |

TLC needs Java 11 or later. This project was checked with Microsoft OpenJDK 21 (`winget install Microsoft.OpenJDK.21`).
