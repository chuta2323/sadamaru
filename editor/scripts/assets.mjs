/** @file @brief Stage the checked-in offline assets for development and static builds. */
import {cp, writeFile} from 'node:fs/promises';
await Promise.all([
  cp(new URL('../../icons/', import.meta.url), new URL('../public/icons/', import.meta.url), {recursive: true}),
  cp(new URL('../../vendor/', import.meta.url), new URL('../public/vendor/', import.meta.url), {recursive: true}),
  writeFile(new URL('../public/.nojekyll', import.meta.url), ''),
]);
