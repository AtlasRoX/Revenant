import { afterAll } from "vitest";
import { closeAllPglite } from "../helpers/pglite-sql";

// Close the file's shared PGlite instance (see tests/helpers/pglite-sql.ts).
afterAll(async () => {
  await closeAllPglite();
});
