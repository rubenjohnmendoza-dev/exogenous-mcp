# TLC

The model checker isn't stored in this repository. Download the official release and check it:

```sh
gh release download v1.8.0 -R tlaplus/tlaplus -p tla2tools.jar -D tools
sha256sum tools/tla2tools.jar
```

The checksum published with the release is `660e7b331afbf57249801377f8352d12d953c838bf94e1dedd6b4c42bc6766c8`.

TLC needs Java 11 or later. This project was checked with Microsoft OpenJDK 21 (`winget install Microsoft.OpenJDK.21`).
