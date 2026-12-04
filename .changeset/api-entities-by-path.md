---
"@flama/api": patch
---

The TypeORM CLI data source and the seed share one set of options (`src/config/cli-data-source.ts`) and find ORM entities by path, `<module>/database/*.orm-entity.ts` (`src/config/entity-paths.ts`), instead of each keeping its own hand-written list. A new entity is registered only in its module's `TypeOrmModule.forFeature`; a spec fails on an entity declared anywhere else. The `entity-imports` and `entities` plugin anchors stay, so a plugin that still lists its classes there installs as before.
