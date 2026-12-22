---
"@flama/frontend-core": patch
---

`shareEntities` rebuilds a plain object around its shared parts, as it does an array, so a refetched page (`{ data, meta }`) with one changed row keeps the identity of its other rows. A class instance is still taken whole.
