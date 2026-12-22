---
"@flama/frontend-mobile": patch
---

`ErrorBoundary` sits inside TanStack Query's `QueryErrorResetBoundary`, so its `reset` asks a failed suspended read again instead of throwing the cached error back. No screen in the starter suspends on a query yet.
