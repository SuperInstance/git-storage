/**
 * Build script for git-storage.
 *
 * Outputs:
 *   - dist/index.js   (CJS)
 *   - dist/index.mjs  (ESM wrapper that re-exports CJS)
 *   - dist/index.d.ts (types)
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';

mkdirSync('dist', { recursive: true });

// 1. Compile to CJS + declarations
console.log('[build] Compiling to CJS with declarations...');
execSync('npx tsc', { stdio: 'inherit' });

// 2. Create ESM wrapper
console.log('[build] Creating ESM wrapper...');
const cjsCode = readFileSync('dist/index.js', 'utf-8');
const esmWrapper = [
  `import { createRequire } from 'module';`,
  `const require = createRequire(import.meta.url);`,
  `const mod = require('./index.js');`,
  `export const { GitStorage, default: GitStorageDefault } = mod;`,
  `export default mod.default || mod.GitStorage || mod;`,
].join('\n') + '\n';
writeFileSync('dist/index.mjs', esmWrapper, 'utf-8');

// 3. Also copy d.ts to mjs type file
const dts = readFileSync('dist/index.d.ts', 'utf-8');
writeFileSync('dist/index.d.mts', dts, 'utf-8');

console.log('[build] ✅ Done — dist/index.js, dist/index.mjs, dist/index.d.ts');
