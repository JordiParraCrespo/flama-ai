import '@flama/env/load';
import { DataSource } from 'typeorm';
import { cliDataSourceOptions } from './cli-data-source';
// flama:plugins entity-imports

/**
 * Data source used by the TypeORM CLI (`migration:generate` / `migration:run` /
 * `migration:revert`). The runtime app configures TypeORM in `AppModule`.
 *
 * Entities are found by path (`entity-paths.ts`). The `entities` anchor is for
 * a plugin written before that, which lists its classes here too; a class the
 * glob already loads is the same class, so TypeORM builds it once.
 *
 * The migrations glob is resolved relative to this file so it works both when
 * run through ts-node (`src/`) and from the compiled output (`dist/`).
 */
export default new DataSource({
  ...cliDataSourceOptions,
  entities: [
    ...cliDataSourceOptions.entities,
    // flama:plugins entities
  ],
  migrations: [`${__dirname}/../migrations/*{.ts,.js}`],
});
