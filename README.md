# 📦 git-storage

**Git-backed state management for any web app — auto-commit, time-travel, branch-aware.**

[![npm version](https://img.shields.io/npm/v/git-storage.svg)](https://www.npmjs.com/package/git-storage)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.5%2B-blue)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node-%3E%3D18-brightgreen)](https://nodejs.org/)

`git-storage` wraps any directory with automatic git versioning. Every write is auto-committed, giving you full time-travel capabilities, per-file history, branch isolation, and semantic event tags — all with zero runtime dependencies.

> **Why?** State management shouldn't be ephemeral. Whether you're building a local-first app, a game with replay/undo, or an AI agent workspace, `git-storage` gives you version control for free.

---

## Quick Start

```bash
npm install git-storage
```

```typescript
import { GitStorage } from 'git-storage';

// 1. Initialize (creates dir + git init + .gitignore)
const store = await GitStorage.init('./my-app-data');

// 2. Write files — auto-committed
await store.write('state.json', JSON.stringify({ theme: 'dark', count: 42 }));
await store.write('logs/app.log', 'Session started\n');

// 3. Read latest
const state = await store.read('state.json');
// → '{"theme":"dark","count":42}'

// 4. Time-travel — read any historical version
const pastState = await store.timeTravel('HEAD~5', 'state.json');
const atCommit = await store.timeTravel('abc123def', 'logs/app.log');

// 5. History — see every change
const history = await store.history('state.json', 10);
// → [{ hash, date, author, message }, ...]

// 6. Branch isolation
await store.branch('experiment');
await store.write('state.json', JSON.stringify({ theme: 'light' }));
// main branch still has the original 'dark' theme
```

---

## Why git-storage?

| Problem | Solution |
|---------|----------|
| State lost on crash | Every write is a persisted git commit |
| Can't undo changes | Time-travel to any commit, tag, or branch |
| No change history | `history()` returns every version of any file |
| Walled in to one framework | Pure Node — works with React, Vue, Svelte, CLI, bots |
| Complex setup | `GitStorage.init(dir)` — that's it |
| Dependency bloat | Zero runtime dependencies. Just `fs` + `child_process` |

---

## API Reference

### Initialisation

#### `GitStorage.init(dir, options?)`

Creates or opens a git-backed storage directory.

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `dir` | `string` | — | Storage directory path (absolute or relative) |
| `options.authorName` | `string` | `'git-storage'` | Git user.name |
| `options.authorEmail` | `string` | `'git-storage@local'` | Git user.email |
| `options.autoInit` | `boolean` | `true` | Auto-run `git init` |
| `options.createGitignore` | `boolean` | `true` | Create default `.gitignore` |
| `options.skipUnchanged` | `boolean` | `true` | Skip commits for identical content |

```typescript
// Minimal
const store = await GitStorage.init('./data');

// With custom git config
const store = await GitStorage.init('/absolute/path', {
  authorName: 'My App',
  authorEmail: 'app@example.com',
  skipUnchanged: false,
});

// No git at all (plain file I/O)
const store = await GitStorage.init('./temp', { autoInit: false });
```

### Reading & Writing

| Method | Signature | Description |
|--------|-----------|-------------|
| `write` | `(path: string, data: string \| Buffer) => Promise<void>` | Write file + auto-commit |
| `read` | `(path: string) => Promise<string \| null>` | Read latest version |
| `readBuffer` | `(path: string) => Promise<Buffer \| null>` | Read binary file |
| `delete` | `(path: string) => Promise<void>` | Delete file + commit |
| `exists` | `(path: string) => Promise<boolean>` | Check if file exists |

### Time-Travel

| Method | Signature | Description |
|--------|-----------|-------------|
| `timeTravel` | `(ref: string, path: string) => Promise<string \| null>` | Read file at any git ref |
| `history` | `(path: string, limit?: number) => Promise<CommitInfo[]>` | Get commit history |

**`timeTravel`** accepts any git ref: commit hashes, branch names, `HEAD~N`, tags, etc.

```typescript
await store.timeTravel('HEAD', 'state.json');         // Latest
await store.timeTravel('HEAD~3', 'state.json');        // 3 commits ago
await store.timeTravel('abc123def', 'state.json');     // Specific commit
await store.timeTravel('main', 'state.json');           // Latest on main
await store.timeTravel('tminus-greeting-42', 'state'); // T-minus tag
```

### Tags (Ghost Track)

| Method | Signature | Description |
|--------|-----------|-------------|
| `tag` | `(cue: string) => Promise<string \| null>` | Tag HEAD with t-minus cue |
| `listTags` | `() => Promise<string[]>` | List all t-minus tags |

```typescript
const tag = await store.tag('intro-complete');
// → 'tminus-intro-complete-1700000000000'

// Later, recall state at that exact moment
const snapshot = await store.timeTravel(tag!, 'state.json');
```

### Branch Awareness

| Method | Signature | Description |
|--------|-----------|-------------|
| `branch` | `(name: string) => Promise<void>` | Create + switch to branch |
| `checkout` | `(name: string) => Promise<void>` | Switch to existing branch |
| `currentBranch` | `() => Promise<string>` | Get current branch name |
| `listBranches` | `(localOnly?: boolean) => Promise<string[]>` | List all branches |

### Directory Management

| Method | Signature | Description |
|--------|-----------|-------------|
| `listFiles` | `(dirPath?: string) => Promise<ListFilesResult>` | List directory contents |
| `getDir` | `() => string` | Get absolute storage path |

### Status & Info

| Method | Signature | Description |
|--------|-----------|-------------|
| `status` | `() => Promise<StatusResult>` | Full status report |
| `headHash` | `() => Promise<string \| null>` | Short HEAD commit hash |
| `hasCommits` | `() => Promise<boolean>` | Whether repo has commits |
| `isGitAvailable` | `() => boolean` | Whether `git` is installed |

---

## Graceful Degradation

If `git` is not installed on the system, `git-storage` gracefully falls back to plain file I/O. All read/write operations still work — you just lose version history, time-travel, and branches.

```typescript
const store = await GitStorage.init('./data');
// Works with or without git on the system
await store.write('state.json', 'hello');
const content = await store.read('state.json');
// → 'hello'
```

You can check runtime capability:
```typescript
if (store.isGitAvailable()) {
  const history = await store.history('state.json');
}
```

---

## Real-World Examples

### Local-First App State

```typescript
const db = await GitStorage.init('./app-data/sessions');

export async function saveSession(id: string, data: SessionData) {
  await db.write(`sessions/${id}.json`, JSON.stringify(data));
}

export async function getSessionHistory(id: string) {
  return db.history(`sessions/${id}.json`);
}

export async function timeTravelSession(id: string, ref: string) {
  const raw = await db.timeTravel(ref, `sessions/${id}.json`);
  return raw ? JSON.parse(raw) : null;
}
```

### AI Agent Workspace

```typescript
const workspace = await GitStorage.init('./agent-output');

// Agent writes intermediate results
await workspace.write('step-1-analysis.json', JSON.stringify(analysis));
await workspace.write('step-2-plan.json', JSON.stringify(plan));
await workspace.write('final-output.json', JSON.stringify(result));

// Tag key milestones
await workspace.tag('analysis-complete');
await workspace.tag('plan-approved');

// Audit trail: every change is recorded
const fullAudit = await workspace.history('step-1-analysis.json');
```

### Game State with Replay

```typescript
const game = await GitStorage.init('./saves');

// Auto-save every action
export async function recordAction(action: GameAction) {
  await game.write(`frame-${action.frame}.json`, JSON.stringify(action));
  if (action.isCheckpoint) {
    await game.tag(`checkpoint-${action.level}`);
  }
}

// Rewind to any checkpoint
export async function loadCheckpoint(cue: string) {
  const tags = await game.listTags();
  const target = tags.find(t => t.includes(cue));
  if (target) {
    return game.timeTravel(target, `frame-*.json`);
  }
}
```

---

## Configuration

### Commit Message Format

Customise the commit message template:
```typescript
const store = await GitStorage.init('./data', {
  commitMessageTemplate: '[{action}] {path} @ {timestamp}',
});
```

Available placeholders: `{path}`, `{action}` (written/deleted), `{timestamp}` (ISO 8601).

### Default .gitignore

When `createGitignore` is enabled (default), the following is written:
```
*.log
*.tmp
.DS_Store
Thumbs.db
node_modules/
.env
.env.local
```

---

## FAQ

**Q: Does it work in the browser?**
A: No — this is a Node.js module that uses `fs` and `child_process`. For browser usage, pair it with a server-side sync layer.

**Q: What if `git` isn't installed?**
A: Everything works as plain file I/O. No crashes, no errors. You lose versioning features.

**Q: Does it handle large files well?**
A: Yes — it uses `fs.writeFileSync` directly and delegates to native `git`. Very large files (>100MB) may slow `git add/commit`.

**Q: What about concurrency?**
A: Each `write` is synchronous internally (`writeFileSync` + `execSync`), so concurrent writes from the same process are serialised. For multi-process safety, delegate to a single writer or use your OS-level file locking.

**Q: Can I use this in production?**
A: Yes. It's a thin wrapper over standard `fs` and `git` operations with graceful fallback.

---

## Development

```bash
# Clone
git clone https://github.com/SuperInstance/git-storage.git
cd git-storage

# Install deps
npm install

# Build
npm run build

# Run tests
npm test

# TypeScript type check
npm run typecheck
```

### Test output
```
🔍 git-storage test suite
🔍 Node version: v22.0.0

━━━ 1. GitStorage.init() ━━━
  ✅ GitStorage.init() returns an object
  ✅ getDir() returns correct path
  ✅ Storage directory was created
  ✅ .gitignore was created
...
━━━ Summary ━━━
  ✅ All tests passed!
```

---

## License

MIT © [SuperInstance](https://github.com/SuperInstance)
