/**
 * git-storage — Git-backed state management for any web app.
 *
 * Zero-dependency module that wraps a working directory with automatic
 * git versioning. Every write auto-commits, enabling time-travel reads
 * by ref, full file history, branch isolation, and t-minus event tags.
 *
 * Gracefully degrades to plain file I/O when git is not installed.
 *
 * @example
 * ```ts
 * import { GitStorage } from 'git-storage';
 *
 * const store = await GitStorage.init('./data');
 * await store.write('state.json', JSON.stringify({ theme: 'dark' }));
 * const data = await store.read('state.json');
 * const history = await store.history('state.json');
 * const old = await store.timeTravel('HEAD~3', 'state.json');
 * ```
 *
 * @packageDocumentation
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  rmSync,
  readdirSync,
  statSync,
} from 'fs';
import { join, dirname, basename, relative, resolve, sep } from 'path';
import { execSync, execFileSync } from 'child_process';

// ──────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────

/** Info about a single commit in a file's history. */
export interface CommitInfo {
  hash: string;
  date: string;
  author: string;
  message: string;
}

/** Result of a directory listing. */
export interface ListFilesResult {
  files: Array<{ path: string; type: 'file' | 'directory'; size: number }>;
  not_exists: boolean;
}

/** Options passed to `GitStorage.init()`. */
export interface InitOptions {
  /** Git user.name (default: "git-storage") */
  authorName?: string;
  /** Git user.email (default: "git-storage@local") */
  authorEmail?: string;
  /** Whether to auto-init the git repo (default: true) */
  autoInit?: boolean;
  /** Auto-create a .gitignore for common exclusions (default: true) */
  createGitignore?: boolean;
  /** Commit message format template. {path} and {action} placeholders. */
  commitMessageTemplate?: string;
  /** Whether to skip commits for identical content (default: true) */
  skipUnchanged?: boolean;
}

// ──────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────

const DEFAULT_COMMIT_TEMPLATE = 'state: {path} ({action}) @ {timestamp}';
const DEFAULT_GITIGNORE = [
  '*.log',
  '*.tmp',
  '.DS_Store',
  'Thumbs.db',
  'node_modules/',
  '.env',
  '.env.local',
].join('\n') + '\n';

// ──────────────────────────────────────────────
// Internal helpers
// ──────────────────────────────────────────────

function isGitInstalled(): boolean {
  try {
    execSync('git --version', { stdio: 'pipe', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Run a git command in the repo directory.
 * Returns stdout (trimmed) or throws.
 */
function runGit(
  args: string[],
  cwd: string,
  options?: { noThrow?: boolean; input?: string },
): string {
  const cmd = `git ${args.map((a) => `"${a.replace(/"/g, '\\"')}"`).join(' ')}`;
  try {
    const result = execSync(cmd, {
      cwd,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 30000,
      ...(options?.input ? { input: options.input } : {}),
    });
    return (result || '').trim();
  } catch (e: unknown) {
    if (options?.noThrow) return '';
    const err = e as { stderr?: string; message?: string; status?: number };
    throw new Error(`git ${args[0]} failed: ${err.stderr || err.message}`);
  }
}

/**
 * Normalise a relative path — strip leading slashes, prevent traversal.
 */
function sanitisePath(filePath: string): string {
  // Strip leading slashes
  let cleaned = filePath.replace(/^\/+/, '');
  // Reject directory traversal
  if (cleaned.includes('..')) {
    throw new Error(`Directory traversal detected in path: "${filePath}"`);
  }
  return cleaned;
}

function timestamp(): string {
  return new Date().toISOString();
}

function formatMessage(template: string, path: string, action: string): string {
  return template
    .replace(/\{path\}/g, path)
    .replace(/\{action\}/g, action)
    .replace(/\{timestamp\}/g, timestamp());
}

// ──────────────────────────────────────────────
// GitStorage class
// ──────────────────────────────────────────────

/**
 * GitStorage — git-versioned file storage.
 *
 * Wraps a directory with automatic git versioning. Writes are auto-committed,
 * history is tracked per file, and any git ref can be used for time-travel reads.
 *
 * Falls back to plain file I/O when `git` is not installed on the system.
 */
export class GitStorage {
  private dir: string;
  private gitAvail: boolean;
  private opts: Required<InitOptions>;

  private constructor(dir: string, gitAvail: boolean, opts: Required<InitOptions>) {
    this.dir = dir;
    this.gitAvail = gitAvail;
    this.opts = opts;
  }

  // ──────── Static factory ────────

  /**
   * Initialise (or open) a git-backed storage directory.
   *
   * - Creates the directory if it doesn't exist
   * - Runs `git init` if the directory isn't already a git repo
   * - Sets local git user.name / user.email
   * - Creates a default `.gitignore` if requested
   *
   * @param dir     Directory to use as the storage root
   * @param options Initialisation options
   *
   * @example
   * ```ts
   * const store = await GitStorage.init('./my-app-data');
   * const store2 = await GitStorage.init('/absolute/path', {
   *   authorName: 'My App',
   *   skipUnchanged: false,
   * });
   * ```
   */
  static async init(dir: string, options: InitOptions = {}): Promise<GitStorage> {
    const opts: Required<InitOptions> = {
      authorName: options.authorName ?? 'git-storage',
      authorEmail: options.authorEmail ?? 'git-storage@local',
      autoInit: options.autoInit ?? true,
      createGitignore: options.createGitignore ?? true,
      commitMessageTemplate: options.commitMessageTemplate ?? DEFAULT_COMMIT_TEMPLATE,
      skipUnchanged: options.skipUnchanged ?? true,
    };

    // Resolve to absolute path
    const absDir = resolve(dir);

    // Create directory if needed
    if (!existsSync(absDir)) {
      mkdirSync(absDir, { recursive: true });
    }

    const gitAvail = isGitInstalled();

    if (gitAvail && opts.autoInit) {
      const dotGit = join(absDir, '.git');

      // Init if not already a repo
      if (!existsSync(dotGit)) {
        runGit(['init'], absDir);
      }

      // Set local git user config (won't affect global config)
      try {
        runGit(['config', 'user.name', opts.authorName], absDir, { noThrow: true });
        runGit(['config', 'user.email', opts.authorEmail], absDir, { noThrow: true });
      } catch {
        // Ignore config errors on read-only filesystems
      }

      // Create default .gitignore
      if (opts.createGitignore && !existsSync(join(absDir, '.gitignore'))) {
        writeFileSync(join(absDir, '.gitignore'), DEFAULT_GITIGNORE, 'utf-8');
        try {
          runGit(['add', '.gitignore'], absDir, { noThrow: true });
          runGit(
            ['commit', '-m', 'init: .gitignore', '--no-verify', '--allow-empty'],
            absDir,
            { noThrow: true },
          );
        } catch {
          // Ignore commit errors
        }
      }
    }

    return new GitStorage(absDir, gitAvail, opts);
  }

  // ──────── Properties ────────

  /** Get the absolute path of the storage directory. */
  getDir(): string {
    return this.dir;
  }

  /** Whether native `git` is available on this system. */
  isGitAvailable(): boolean {
    return this.gitAvail;
  }

  // ──────── Core operations ────────

  /**
   * Write data to a file and auto-commit.
   *
   * Creates parent directories automatically. If the file content hasn't
   * changed since the last write, no commit is made (when `skipUnchanged` is true).
   *
   * @param path  Relative path within the storage directory
   * @param data  String or Buffer content
   *
   * @example
   * ```ts
   * await store.write('state.json', JSON.stringify({ count: 42 }));
   * await store.write('logs/app.log', 'line 1\nline 2\n');
   * await store.write('images/icon.png', buffer);
   * ```
   */
  async write(path: string, data: string | Buffer): Promise<void> {
    const relPath = sanitisePath(path);
    const fullPath = join(this.dir, relPath);

    // Create parent directories
    mkdirSync(dirname(fullPath), { recursive: true });

    // Check if content is unchanged (skip commit if configured)
    if (this.opts.skipUnchanged && existsSync(fullPath)) {
      const existingContent = readFileSync(fullPath);
      const newContent = typeof data === 'string' ? Buffer.from(data, 'utf-8') : data;
      if (existingContent.equals(newContent)) {
        return; // No change, skip
      }
    }

    // Write file
    writeFileSync(fullPath, data);

    // Git commit if available
    if (this.gitAvail) {
      try {
        runGit(['add', relPath], this.dir);
        const msg = formatMessage(this.opts.commitMessageTemplate, relPath, 'written');
        runGit(['commit', '-m', msg, '--no-verify'], this.dir);
      } catch {
        // Swallow git errors — file is still written to disk
      }
    }
  }

  /**
   * Read the latest version of a file.
   *
   * @param path  Relative path within the storage directory
   * @returns File content as a string, or `null` if the file doesn't exist
   *
   * @example
   * ```ts
   * const content = await store.read('state.json');
   * // → '{"count":42}'
   *
   * const missing = await store.read('nonexistent.txt');
   * // → null
   * ```
   */
  async read(path: string): Promise<string | null> {
    const relPath = sanitisePath(path);
    const fullPath = join(this.dir, relPath);

    if (!existsSync(fullPath)) return null;

    try {
      return readFileSync(fullPath, 'utf-8');
    } catch {
      return null;
    }
  }

  /**
   * Delete a file and commit the deletion.
   *
   * @param path  Relative path within the storage directory
   *
   * @example
   * ```ts
   * await store.delete('temp/old-data.json');
   * ```
   */
  async delete(path: string): Promise<void> {
    const relPath = sanitisePath(path);
    const fullPath = join(this.dir, relPath);

    if (!existsSync(fullPath)) return;

    unlinkSync(fullPath);

    if (this.gitAvail) {
      try {
        runGit(['add', relPath], this.dir);
        const msg = formatMessage(this.opts.commitMessageTemplate, relPath, 'deleted');
        runGit(['commit', '-m', msg, '--no-verify'], this.dir);
      } catch {
        // Swallow git errors
      }
    }
  }

  // ──────── Time-travel ────────

  /**
   * Read a file at a specific git reference (time-travel).
   *
   * @param ref  Git ref — commit hash, branch name, tag, `HEAD~N`, etc.
   * @param path Relative path within the storage directory
   * @returns File content as a string, or `null` if not found at that ref
   *
   * @example
   * ```ts
   * // Read the current state
   * await store.timeTravel('HEAD', 'state.json');
   *
   * // What it looked like 3 commits ago
   * await store.timeTravel('HEAD~3', 'state.json');
   *
   * // At a specific commit hash
   * await store.timeTravel('abc123def', 'state.json');
   *
   * // At a t-minus tag
   * await store.timeTravel('tminus-greeting-1700000000000', 'state.json');
   * ```
   */
  async timeTravel(ref: string, path: string): Promise<string | null> {
    const relPath = sanitisePath(path);

    if (!this.gitAvail) {
      // Fallback: return current file
      return this.read(relPath);
    }

    try {
      return runGit(['show', `${ref}:${relPath}`], this.dir);
    } catch {
      // File doesn't exist at that ref
      return null;
    }
  }

  // ──────── History ────────

  /**
   * Get commit history for a file, most recent first.
   *
   * @param path  Relative path within the storage directory
   * @param limit Maximum number of commits (default: 10)
   *
   * @example
   * ```ts
   * const history = await store.history('state.json', 5);
   * // → [{ hash, date, author, message }, ...]
   * ```
   */
  async history(path: string, limit: number = 10): Promise<CommitInfo[]> {
    const relPath = sanitisePath(path);

    if (!this.gitAvail) {
      return [];
    }

    try {
      const logOutput = runGit(
        [
          'log',
          `--max-count=${limit}`,
          '--format=%H|%ai|%an|%s',
          '--follow',
          '--',
          relPath,
        ],
        this.dir,
      );

      if (!logOutput) return [];

      return logOutput.split('\n').filter(Boolean).map((line) => {
        const pipeIdx = line.indexOf('|');
        const pipeIdx2 = line.indexOf('|', pipeIdx + 1);
        const pipeIdx3 = line.indexOf('|', pipeIdx2 + 1);
        if (pipeIdx === -1 || pipeIdx2 === -1) {
          const parts = line.split('|');
          return {
            hash: parts[0] || '',
            date: parts[1] || '',
            author: parts[2] || '',
            message: parts.slice(3).join('|') || '',
          };
        }
        return {
          hash: line.slice(0, pipeIdx),
          date: line.slice(pipeIdx + 1, pipeIdx2),
          author: line.slice(pipeIdx2 + 1, pipeIdx3),
          message: line.slice(pipeIdx3 + 1),
        };
      });
    } catch {
      return [];
    }
  }

  // ──────── Directory listing ────────

  /**
   * List files and directories at a path.
   *
   * @param dirPath  Relative directory path (default: '' — root)
   *
   * @example
   * ```ts
   * const listing = await store.listFiles('data');
   * // → { files: [{ path, type, size }], not_exists: false }
   * ```
   */
  async listFiles(dirPath: string = ''): Promise<ListFilesResult> {
    const relPath = dirPath ? sanitisePath(dirPath) : '';
    const fullPath = join(this.dir, relPath);

    if (!existsSync(fullPath)) {
      return { files: [], not_exists: true };
    }

    try {
      const entries = readdirSync(fullPath);
      const files = entries.map((entry) => {
        const entryPath = join(fullPath, entry);
        const stat = statSync(entryPath);
        return {
          path: relPath ? `${relPath}/${entry}` : entry,
          type: stat.isDirectory() ? 'directory' as const : 'file' as const,
          size: stat.size,
        };
      });

      return { files, not_exists: false };
    } catch {
      return { files: [], not_exists: true };
    }
  }

  // ──────── T-Minus Tags (Ghost Track) ────────

  /**
   * Tag the current HEAD with a semantic t-minus cue.
   *
   * Creates an annotated git tag: `tminus-{cue}-{timestamp}`.
   * Useful for marking events in Ghost Track / replay systems.
   *
   * @param cue  Short identifier (e.g. "greeting", "scene-1", "theme-change")
   * @returns The tag name, or `null` if tagging failed
   *
   * @example
   * ```ts
   * await store.write('state.json', JSON.stringify({ phase: 'intro' }));
   * const tag = await store.tag('intro-complete');
   * // → 'tminus-intro-complete-1700000000000'
   *
   * // Later, recall state at that moment
   * const past = await store.timeTravel(tag!, 'state.json');
   * ```
   */
  async tag(cue: string): Promise<string | null> {
    if (!this.gitAvail) return null;

    const safeCue = cue.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
    const tagName = `tminus-${safeCue}-${Date.now()}`;

    try {
      runGit(['tag', '-a', tagName, '-m', `t-minus: ${cue}`], this.dir);
      return tagName;
    } catch {
      return null;
    }
  }

  /**
   * List all t-minus tags in the repo.
   *
   * @returns Array of tag names
   */
  async listTags(): Promise<string[]> {
    if (!this.gitAvail) return [];

    try {
      const tags = runGit(['tag', '-l', 'tminus-*'], this.dir);
      return tags ? tags.split('\n').filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  // ──────── Branch awareness ────────

  /**
   * Get the name of the current branch.
   *
   * @returns Current branch name
   */
  async currentBranch(): Promise<string> {
    if (!this.gitAvail) return 'unknown';
    try {
      return runGit(['rev-parse', '--abbrev-ref', 'HEAD'], this.dir);
    } catch {
      return 'unknown';
    }
  }

  /**
   * Create and switch to a new branch.
   *
   * @param name  Branch name
   *
   * @example
   * ```ts
   * await store.write('config.json', 'base config');
   * await store.branch('feature-dark-mode');
   * await store.write('config.json', 'dark mode config');
   * // config.json on 'feature-dark-mode' has 'dark mode config'
   * // config.json on 'main' still has 'base config'
   * ```
   */
  async branch(name: string): Promise<void> {
    if (!this.gitAvail) return;
    const safeName = name.replace(/[^a-zA-Z0-9_\/.-]/g, '_');
    try {
      runGit(['checkout', '-b', safeName], this.dir);
    } catch {
      // Branch may already exist — try switching to it
      try {
        runGit(['checkout', safeName], this.dir);
      } catch {
        throw new Error(`Failed to create or switch to branch "${safeName}"`);
      }
    }
  }

  /**
   * Switch to an existing branch.
   *
   * @param name  Branch name
   */
  async checkout(name: string): Promise<void> {
    if (!this.gitAvail) return;
    const safeName = name.replace(/[^a-zA-Z0-9_\/.-]/g, '_');
    try {
      runGit(['checkout', safeName], this.dir);
    } catch {
      throw new Error(`Failed to switch to branch "${safeName}"`);
    }
  }

  /**
   * List all branches.
   *
   * @param localOnly  Only local branches (default: true)
   * @returns Array of branch names
   */
  async listBranches(localOnly: boolean = true): Promise<string[]> {
    if (!this.gitAvail) return [];
    try {
      const args = ['branch'];
      if (!localOnly) args.push('-a');
      const output = runGit(args, this.dir);
      return output
        .split('\n')
        .filter(Boolean)
        .map((b) => b.replace(/^\*?\s*/, '').trim());
    } catch {
      return [];
    }
  }

  // ──────── Git info ────────

  /**
   * Get the short hash of the current HEAD commit.
   *
   * @returns Short hash, or `null` if no commits yet
   */
  async headHash(): Promise<string | null> {
    if (!this.gitAvail) return null;
    try {
      return runGit(['rev-parse', '--short', 'HEAD'], this.dir);
    } catch {
      return null;
    }
  }

  /**
   * Check whether the repo has any commits yet.
   */
  async hasCommits(): Promise<boolean> {
    if (!this.gitAvail) return false;
    try {
      const result = runGit(['rev-list', '--count', 'HEAD'], this.dir);
      return parseInt(result, 10) > 0;
    } catch {
      return false;
    }
  }

  /**
   * Get repository status summary.
   *
   * @returns Object with git status info
   */
  async status(): Promise<{
    branch: string;
    head: string | null;
    hasCommits: boolean;
    gitAvailable: boolean;
    dir: string;
    isClean: boolean;
  }> {
    const branch = await this.currentBranch();
    const head = await this.headHash();
    const hasCommits = await this.hasCommits();
    let isClean = true;

    if (this.gitAvail && hasCommits) {
      try {
        const statusOutput = runGit(['status', '--porcelain'], this.dir);
        isClean = statusOutput.length === 0;
      } catch {
        isClean = false;
      }
    }

    return {
      branch,
      head,
      hasCommits,
      gitAvailable: this.gitAvail,
      dir: this.dir,
      isClean,
    };
  }

  // ──────── Utility ────────

  /**
   * Check whether a file exists in the storage directory.
   *
   * @param path  Relative path
   */
  async exists(path: string): Promise<boolean> {
    const relPath = sanitisePath(path);
    return existsSync(join(this.dir, relPath));
  }

  /**
   * Read binary file as Buffer.
   *
   * @param path  Relative path within the storage directory
   * @returns Buffer or null
   */
  async readBuffer(path: string): Promise<Buffer | null> {
    const relPath = sanitisePath(path);
    const fullPath = join(this.dir, relPath);

    if (!existsSync(fullPath)) return null;

    try {
      return readFileSync(fullPath);
    } catch {
      return null;
    }
  }
}

// ──────────────────────────────────────────────
// Default export
// ──────────────────────────────────────────────

export default GitStorage;
