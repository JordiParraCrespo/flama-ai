---
"@flama/frontend-web": patch
"@flama/web": patch
---

A browser set to a region opens in its language. One that asked for `es-ES` got English, because the page's own `lang="en"` was an exact match and the region was not.
