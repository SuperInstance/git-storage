/**
 * git-storage Test Suite
 *
 * Tests all public API methods including:
 * - Initialisation with/without git
 * - Write, read, delete
 * - Time-travel reads across commits
 * - File history tracking
 * - T-minus tagging
 * - Branch isolation
 * - Nested directory handling
 * - Multiple file tracking
 * - Binary file support
 * - Edge cases: empty dirs, missing files, git fallback
 *
 * Run:  npm test
 *       tsx src/__tests__/git-storage.test.ts
 */

import { GitStorage } from '../index';
import { existsSync, writeFileSync, readFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// ──────────────────────────────────────────────
// Test runner
// ──────────────────────────────────────────────

const PASS = '✅';
const FAIL = '❌';
const INFO = '🔍';

let passed = 0;
let failed = 0;
let testCount = 0;

function assert(condition: boolean, message: string): void {
  testCount++;
  if (condition) {
    passed++;
    console.log(`  ${PASS} ${message}`);
  } else {
    failed++;
    console.error(`  ${FAIL} ${message}`);
  }
}

function heading(text: string): void {
  console.log(`\n━━━ ${text} ━━━`);
}

function testDir(name: string): string {
  return join(tmpdir(), `git-storage-test-${name}-${Date.now()}`);
}

// ──────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────

async function runTests(): Promise<void> {
  console.log(`${INFO} git-storage test suite`);
  console.log(`${INFO} Node version: ${process.version}`);
  console.log(`${INFO} Platform: ${process.platform}`);

  // ── 1. Initialisation ──
  heading('1. GitStorage.init()');
  {
    const dir = testDir('init');
    const store = await GitStorage.init(dir);

    assert(typeof store === 'object', 'GitStorage.init() returns an object');
    assert(store.getDir().includes('git-storage-test-init'), `getDir() returns correct path`);
    assert(existsSync(dir), 'Storage directory was created');
    assert(existsSync(join(dir, '.gitignore')), '.gitignore was created');

    console.log(`  ${INFO} Storage dir: ${store.getDir()}`);
    console.log(`  ${INFO} Git available: ${store.isGitAvailable()}`);
  }

  // ── 2. Init with existing directory ──
  heading('2. Re-initialise existing directory');
  {
    const dir = testDir('reinit');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'pre-existing.txt'), 'already here');

    const store = await GitStorage.init(dir);
    assert(await store.exists('pre-existing.txt'), 'Pre-existing file is visible');
    const content = await store.read('pre-existing.txt');
    assert(content === 'already here', `Pre-existing file content matches ("${content}")`);
  }

  // ── 3. Write + Read ──
  heading('3. Write file + Read back');
  {
    const store = await GitStorage.init(testDir('write-read'));
    await store.write('hello.txt', 'Hello, git-storage!');
    const content = await store.read('hello.txt');
    assert(content === 'Hello, git-storage!', `Readback matches ("${content}")`);
    assert(existsSync(join(store.getDir(), 'hello.txt')), 'File exists on disk');
  }

  // ── 4. Overwrite ──
  heading('4. Overwrite file');
  {
    const store = await GitStorage.init(testDir('overwrite'));
    await store.write('counter.txt', '1');
    await store.write('counter.txt', '2');
    await store.write('counter.txt', '3');
    const content = await store.read('counter.txt');
    assert(content === '3', `Latest content is "3" (got "${content}")`);
  }

  // ── 5. Read non-existent file ──
  heading('5. Read non-existent file returns null');
  {
    const store = await GitStorage.init(testDir('missing'));
    const content = await store.read('nothing-here.txt');
    assert(content === null, 'Non-existent file returns null');
  }

  // ── 6. History tracking ──
  heading('6. File history');
  {
    const store = await GitStorage.init(testDir('history'));
    await store.write('evolving.txt', 'version one');
    await store.write('evolving.txt', 'version two');
    await store.write('evolving.txt', 'version three');

    const history = await store.history('evolving.txt');

    if (store.isGitAvailable()) {
      assert(history.length >= 3, `History has >= 3 entries (got ${history.length})`);
      if (history.length >= 3) {
        const lastIdx = history.length - 1;
        assert(
          history[lastIdx].message.includes('evolving.txt'),
          `Oldest commit message mentions file`,
        );
      }
      console.log(`  ${INFO} Commits found: ${history.length}`);
      history.forEach((c, i) => {
        console.log(`       ${i + 1}. ${c.hash.slice(0, 8)} - ${c.message}`);
      });
    } else {
      console.log(`  ${INFO} Git not available — history returns []. Skipping history assertions.`);
    }
  }

  // ── 7. Time travel (readFileAt) ──
  heading('7. Time travel');
  {
    const store = await GitStorage.init(testDir('timetravel'));

    if (store.isGitAvailable()) {
      await store.write('time.txt', 'alpha');
      await store.write('time.txt', 'beta');
      await store.write('time.txt', 'gamma');

      const history = await store.history('time.txt');

      if (history.length >= 3) {
        // Read at oldest commit
        const oldest = history[history.length - 1];
        const alphaContent = await store.timeTravel(oldest.hash, 'time.txt');
        assert(alphaContent === 'alpha', `Oldest (${oldest.hash.slice(0, 8)}) = "alpha" (got "${alphaContent}")`);

        // Read at HEAD~1
        const betaContent = await store.timeTravel('HEAD~1', 'time.txt');
        assert(betaContent === 'beta', `HEAD~1 = "beta" (got "${betaContent}")`);

        // Read at HEAD
        const gammaContent = await store.timeTravel('HEAD', 'time.txt');
        assert(gammaContent === 'gamma', `HEAD = "gamma" (got "${gammaContent}")`);
      }

      console.log(`  ${INFO} Time travel confirmed across ${history.length} commits`);
    } else {
      console.log(`  ${INFO} Git not available — timeTravel falls back to current file`);
      await store.write('time.txt', 'fallback');
      const content = await store.timeTravel('HEAD', 'time.txt');
      assert(content === 'fallback', `Fallback read matches ("${content}")`);
    }
  }

  // ── 8. Delete file ──
  heading('8. Delete file');
  {
    const store = await GitStorage.init(testDir('delete'));
    await store.write('temp.txt', 'delete me');
    assert(await store.exists('temp.txt'), 'File exists before delete');

    await store.delete('temp.txt');
    assert(!(await store.exists('temp.txt')), 'File does not exist after delete');

    // Verify deletion is recorded in history
    if (store.isGitAvailable()) {
      const history = await store.history('temp.txt');
      assert(history.length >= 2, `Delete tracked in history (${history.length} commits)`);
    }
  }

  // ── 9. T-minus tagging ──
  heading('9. T-minus tagging');
  {
    const store = await GitStorage.init(testDir('tminus'));

    if (store.isGitAvailable()) {
      await store.write('tagged.txt', 'before tag');

      const tagName = await store.tag('character-greeting');
      assert(tagName !== null, 'Tag was created');
      assert(
        tagName!.startsWith('tminus-character-greeting-'),
        `Tag name starts correctly (got "${tagName}")`,
      );

      // Write after tag
      await store.write('tagged.txt', 'after tag');

      // Read at tagged point
      const taggedContent = await store.timeTravel(tagName!, 'tagged.txt');
      assert(taggedContent === 'before tag', `Content at tag is "before tag" (got "${taggedContent}")`);

      // List tags
      const tags = await store.listTags();
      assert(tags.length >= 1, `At least 1 tag exists (got ${tags.length})`);
      assert(tags.includes(tagName!), `Tag "${tagName!}" is in list`);

      console.log(`  ${INFO} Tag created: "${tagName}"`);
      console.log(`  ${INFO} Tags found: ${tags.join(', ')}`);
    } else {
      const tagName = await store.tag('no-git');
      assert(tagName === null, 'Tag returns null when git unavailable');
      console.log(`  ${INFO} Git not available — tag returns null`);
    }
  }

  // ── 10. Nested directory structure ──
  heading('10. Nested directory structure');
  {
    const store = await GitStorage.init(testDir('nested'));

    await store.write('apps/twitter/data/posts/tweet_1.json', JSON.stringify({
      id: 1, text: 'Hello!', ts: Date.now(),
    }));
    await store.write('apps/twitter/data/posts/tweet_2.json', JSON.stringify({
      id: 2, text: 'World!', ts: Date.now(),
    }));
    await store.write('apps/twitter/data/config.json', JSON.stringify({ theme: 'dark' }));

    assert(await store.exists('apps/twitter/data/posts/tweet_1.json'), 'Nested tweet_1 exists');
    assert(await store.exists('apps/twitter/data/posts/tweet_2.json'), 'Nested tweet_2 exists');
    assert(await store.exists('apps/twitter/data/config.json'), 'Nested config exists');

    const tweet1 = await store.read('apps/twitter/data/posts/tweet_1.json');
    const parsed = JSON.parse(tweet1!);
    assert(parsed.id === 1 && parsed.text === 'Hello!', 'Nested file content correct');

    // History on nested file
    if (store.isGitAvailable()) {
      const history = await store.history('apps/twitter/data/posts/tweet_1.json');
      assert(history.length >= 1, `Nested file has history (${history.length} commits)`);
    }
  }

  // ── 11. Multiple file tracking ──
  heading('11. Multiple file independent history');
  {
    const store = await GitStorage.init(testDir('multi-file'));

    await store.write('fileA.txt', 'A v1');
    await store.write('fileA.txt', 'A v2');
    await store.write('fileA.txt', 'A v3');
    await store.write('fileB.txt', 'B v1');
    await store.write('fileB.txt', 'B v2');
    await store.write('fileC.txt', 'C v1');

    if (store.isGitAvailable()) {
      const fileAHist = await store.history('fileA.txt');
      const fileBHist = await store.history('fileB.txt');
      const fileCHist = await store.history('fileC.txt');

      assert(fileAHist.length >= 3, `fileA.txt has >= 3 commits (got ${fileAHist.length})`);
      assert(fileBHist.length >= 2, `fileB.txt has >= 2 commits (got ${fileBHist.length})`);
      assert(fileCHist.length >= 1, `fileC.txt has >= 1 commit (got ${fileCHist.length})`);

      console.log(`  ${INFO} Histories: A=${fileAHist.length}, B=${fileBHist.length}, C=${fileCHist.length}`);
    }
  }

  // ── 12. Branch awareness ──
  heading('12. Branch awareness');
  {
    const store = await GitStorage.init(testDir('branch'));

    if (store.isGitAvailable()) {
      const defaultBranch = await store.currentBranch();
      console.log(`  ${INFO} Default branch: "${defaultBranch}"`);

      await store.write('shared.txt', 'main version');
      const mainHead = await store.headHash();
      console.log(`  ${INFO} HEAD on ${defaultBranch}: ${mainHead}`);

      // Create and switch to new branch
      await store.branch('feature-test');
      const branchName = await store.currentBranch();
      assert(branchName === 'feature-test', `Switched to "feature-test" (got "${branchName}")`);

      // Write on branch (different content)
      await store.write('shared.txt', 'feature version');

      // Read on current branch
      const branchContent = await store.read('shared.txt');
      assert(branchContent === 'feature version', `Branch content is "feature version"`);

      // Switch back to default branch
      await store.checkout(defaultBranch);
      const mainContent = await store.read('shared.txt');
      assert(mainContent === 'main version', `Main branch content is "main version" (got "${mainContent}")`);

      // Delete the test branch
      const branches = await store.listBranches();
      console.log(`  ${INFO} Branches: ${branches.join(', ')}`);

      console.log(`  ${INFO} Branch isolation verified`);
    } else {
      console.log(`  ${INFO} Git not available — skipping branch tests`);
    }
  }

  // ── 13. List files ──
  heading('13. List files');
  {
    const store = await GitStorage.init(testDir('list-files'));

    await store.write('alpha.txt', 'aaa');
    await store.write('beta.txt', 'bbb');
    await store.write('sub/gamma.txt', 'ccc');
    await store.write('sub/delta.txt', 'ddd');

    // List root
    const rootListing = await store.listFiles('');
    assert(rootListing.not_exists === false, 'Root directory exists');
    assert(rootListing.files.some((f) => f.path === 'alpha.txt'), 'alpha.txt listed');
    assert(rootListing.files.some((f) => f.path === 'beta.txt'), 'beta.txt listed');
    const subDir = rootListing.files.find(
      (f) => f.path === 'sub' && f.type === 'directory',
    );
    assert(!!subDir, 'sub/ directory listed as directory type');

    // List subdir
    const subListing = await store.listFiles('sub');
    assert(subListing.files.length >= 2, 'sub/ has >= 2 files');

    // List non-existent
    const missingListing = await store.listFiles('nonexistent');
    assert(missingListing.not_exists === true, 'Non-existent dir returns not_exists=true');
  }

  // ── 14. Binary file support ──
  heading('14. Binary file support');
  {
    const store = await GitStorage.init(testDir('binary'));

    const buffer = Buffer.from([0x00, 0x01, 0x02, 0xFF, 0xFE]);
    await store.write('binary.dat', buffer);

    const readBuffer = await store.readBuffer('binary.dat');
    assert(readBuffer !== null, 'Binary file can be read as Buffer');
    if (readBuffer) {
      assert(readBuffer.length === 5, `Binary file has correct length (5, got ${readBuffer.length})`);
      assert(readBuffer[0] === 0x00, 'First byte correct');
      assert(readBuffer[3] === 0xFF, 'Fourth byte correct');
    }
  }

  // ── 15. Skip unchanged ──
  heading('15. Skip unchanged (dedup)');
  {
    const store = await GitStorage.init(testDir('dedup'), { skipUnchanged: true });
    await store.write('stable.txt', 'same content');
    await store.write('stable.txt', 'same content'); // Same content

    if (store.isGitAvailable()) {
      const history = await store.history('stable.txt');
      // Should be just 1 commit for the first write (second was skipped)
      assert(history.length === 1, `Dedup: only 1 commit for identical writes (got ${history.length})`);
    }
  }

  // ── 16. Path sanitisation ──
  heading('16. Path sanitisation (security)');
  {
    const store = await GitStorage.init(testDir('security'));

    // Directory traversal should throw
    try {
      await store.read('../../etc/passwd');
      assert(false, 'Directory traversal should throw');
    } catch (e: unknown) {
      assert(true, `Directory traversal caught: ${(e as Error).message}`);
    }
  }

  // ── 17. Status info ──
  heading('17. Status information');
  {
    const store = await GitStorage.init(testDir('status'));

    const status = await store.status();
    assert(status.dir.includes('git-storage-test-status'), 'Status has correct dir');
    assert(typeof status.gitAvailable === 'boolean', 'Status has gitAvailable boolean');
    assert(typeof status.branch === 'string', 'Status has branch name');
    console.log(`  ${INFO} Status: branch=${status.branch}, head=${status.head}, clean=${status.isClean}, git=${status.gitAvailable}`);

    // After write, working tree should be clean (auto-committed)
    await store.write('status-test.txt', 'check clean');
    const statusAfter = await store.status();
    if (store.isGitAvailable() && statusAfter.hasCommits) {
      console.log(`  ${INFO} Working tree clean after auto-commit: ${statusAfter.isClean}`);
    }
  }

  // ── 18. Custom init options ──
  heading('18. Custom init options');
  {
    const dir = testDir('custom-opts');
    const store = await GitStorage.init(dir, {
      authorName: 'Custom User',
      authorEmail: 'custom@example.com',
      createGitignore: false,
    });

    assert(!existsSync(join(dir, '.gitignore')), '.gitignore NOT created when createGitignore=false');

    if (store.isGitAvailable()) {
      const userName = await new Promise<string>((resolve) => {
        try {
          const { execSync } = require('child_process');
          const result = execSync('git config user.name', {
            cwd: dir,
            encoding: 'utf-8',
          }) as string;
          resolve(result.trim());
        } catch {
          resolve('unknown');
        }
      });
      assert(userName === 'Custom User', `Author name set to "Custom User" (got "${userName}")`);
    }
  }

  // ── 19. Disable auto-init ──
  heading('19. Disable auto-init');
  {
    const dir = testDir('no-auto');
    const store = await GitStorage.init(dir, { autoInit: false });
    assert(existsSync(dir), 'Directory created');
    // .git should not exist
    assert(!existsSync(join(dir, '.git')), '.git NOT created when autoInit=false');
    assert(!existsSync(join(dir, '.gitignore')), '.gitignore NOT created when autoInit=false');
  }

  // ── Summary ──
  heading('Summary');
  console.log(`  ${passed}/${testCount} tests passed`);
  if (failed > 0) {
    console.log(`  ${FAIL} ${failed} tests FAILED`);
    process.exit(1);
  } else {
    console.log(`  ${PASS} All tests passed!`);
  }
}

runTests().catch((e) => {
  console.error(`${FAIL} Test suite crashed:`, e);
  process.exit(1);
});
