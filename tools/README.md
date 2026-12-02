# Local tool binaries

`tools/bin/` is ignored by git. The only pinned binary used for recorded results is
Circom 2.2.3, fetched by:

```bash
node scripts/install-circom.js
```

The Windows binary used here has SHA-256:

```
e43f132ee6f0aa79b705beceb59c2a7e6a54d7bdeab917ca34e9fc1951d185e1
```

The download source is the official iden3 release:
`https://github.com/iden3/circom/releases/tag/v2.2.3`.

If GitHub is unreachable from a restricted network, install Circom 2.2.3 by any
verifiable route and record the binary hash in `logs/environment.log`.
