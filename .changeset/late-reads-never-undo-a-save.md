---
"@flama/frontend-core": minor
"@flama/frontend-consumer": patch
"@flama/web": patch
---

A read already on its way when the profile, the organization or the preferences
are saved no longer lands on top of the answer. `useUpdateUserSettings` takes
only the preferences that change and lays them over what is stored now, so it
never puts back one changed on another device. A confirm dialog dismissed while
its request was pending no longer closes the one opened since.
