# Acceptance runs

- Command `npm test`. Frozen SHA-256 for `test/demo.test.mjs` is `604474c657feb898a9f00dd9785de9e1e92119e1cb363eebd0ef0baca504eba9`.
- Starting run exited 1 with three intended failures. The real Fetch entry point returned 404 for profile confirmation and creation, and for the public demo. The fixtures, entry point and runner loaded.

## Narrative library and publishing evidence

- Command `npm test`. Frozen SHA-256 for `test/library.test.mjs` is `049af739c63f3d4f7ddaa3faae46bb3b9f1cd74f00cf9fb53e4ec7ab85e7abba`.
- Starting run exited 1. The existing campaign was created, but had no narrative lineage. The earlier three acceptance checks passed in the same run.

## X composer and public beta intake

- Command `npm test`. Frozen SHA-256 for `test/launch.test.mjs` is `fffc016b29abe83a171084d4df1986da63c7378abd5028262796a3793a392ec2`.
- Starting run exited 1. The old export used the private loopback origin instead of the configured public beta origin. The four earlier acceptance tests passed.

## Matched elapsed observation windows

- Command `node --test test/learning.test.mjs`. SHA-256 for `test/learning.test.mjs` is `d7f87b1267e44fadb0c185f4bf5c065a985d20ca3710a63d270b1eb06ba1971e`.
- Starting run exited 1. A and B were published two hours apart and both observed six hours after publication, but the recommendation rejected the pair because their independent observation timestamps differed.

- Elapsed-window checkpoint command `npm test`. Six tests passed on Node v22.23.0 before the separate beta-request export test appeared.
- Verified SHA-256 for `test/demo.test.mjs` is `604474c657feb898a9f00dd9785de9e1e92119e1cb363eebd0ef0baca504eba9`.
- Verified SHA-256 for `test/launch.test.mjs` is `fffc016b29abe83a171084d4df1986da63c7378abd5028262796a3793a392ec2`.
- Verified SHA-256 for `test/library.test.mjs` is `049af739c63f3d4f7ddaa3faae46bb3b9f1cd74f00cf9fb53e4ec7ab85e7abba`.
- Verified SHA-256 for `test/learning.test.mjs` is `d7f87b1267e44fadb0c185f4bf5c065a985d20ca3710a63d270b1eb06ba1971e`.
- The three frozen test files are unchanged. This suite is synthetic and is not a measured application run.

- Combined working-tree verification: `npm test` passed seven tests on Node v22.23.0.
- Verified SHA-256 for `test/beta-requests.test.mjs` is `2d4ea52fb335cfae18023b2770e50e8e1c3b1eee7569f723c0a283e184dff90b`. That separate beta-request export test and feature appeared in the working tree during that combined verification and was committed in `3224884`; it is not part of the elapsed-window regression.

## Final seven-test verification

- Command `npm test` (Node v22.23.0). Run timestamp: 2026-12-17T07:45:14Z. Result: 7 tests passed, 0 failed.
- Verified SHA-256 for `test/demo.test.mjs` is `604474c657feb898a9f00dd9785de9e1e92119e1cb363eebd0ef0baca504eba9`.
- Verified SHA-256 for `test/launch.test.mjs` is `fffc016b29abe83a171084d4df1986da63c7378abd5028262796a3793a392ec2`.
- Verified SHA-256 for `test/library.test.mjs` is `049af739c63f3d4f7ddaa3faae46bb3b9f1cd74f00cf9fb53e4ec7ab85e7abba`.
- Verified SHA-256 for `test/learning.test.mjs` is `d7f87b1267e44fadb0c185f4bf5c065a985d20ca3710a63d270b1eb06ba1971e`.
- Verified SHA-256 for `test/beta-requests.test.mjs` is `2d4ea52fb335cfae18023b2770e50e8e1c3b1eee7569f723c0a283e184dff90b`.
- The prior staged red-to-green results above are preserved. All five test files are unchanged. This suite uses synthetic inputs and temporary SQLite databases and is not a measured application run.
