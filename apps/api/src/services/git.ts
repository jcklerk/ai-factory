import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

async function execGit(args: string[], cwd: string): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { ok: exitCode === 0, stdout: stdout.trim(), stderr: stderr.trim() };
}

export async function ensureGitRepo(localPath: string, defaultBranch = "main"): Promise<void> {
  mkdirSync(localPath, { recursive: true });
  if (!existsSync(join(localPath, ".git"))) {
    await execGit(["init", "-b", defaultBranch], localPath);
    await execGit(["config", "user.name", "AI Factory"], localPath);
    await execGit(["config", "user.email", "ai-factory@local"], localPath);
    // Ensure at least one initial commit exists so worktrees can branch cleanly
    const log = await execGit(["rev-parse", "--verify", "HEAD"], localPath);
    if (!log.ok) {
      await Bun.write(join(localPath, ".gitkeep"), "");
      await execGit(["add", ".gitkeep"], localPath);
      await execGit(["commit", "-m", "chore: initialize repository"], localPath);
    }
  }
}

export async function ensureWorktree(
  projectPath: string,
  projectName: string,
  taskId: string,
  defaultBranch = "main",
): Promise<{ branchName: string; worktreePath: string }> {
  await ensureGitRepo(projectPath, defaultBranch);
  const safeId = taskId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24);
  const branchName = `ai/${safeId}`;
  const worktreesBase = resolve(
    process.env.WORKTREES_ROOT ?? join(projectPath, "..", ".worktrees"),
    projectName,
  );
  mkdirSync(worktreesBase, { recursive: true });
  const worktreePath = join(worktreesBase, safeId);

  if (!existsSync(worktreePath)) {
    // Check if branch already exists
    const branchCheck = await execGit(["rev-parse", "--verify", branchName], projectPath);
    if (branchCheck.ok) {
      await execGit(["worktree", "add", worktreePath, branchName], projectPath);
    } else {
      await execGit(["worktree", "add", "-b", branchName, worktreePath, defaultBranch], projectPath);
    }
  }

  return { branchName, worktreePath };
}

export async function commitWorktreeChanges(
  worktreePath: string,
  message: string,
): Promise<{ committed: boolean; sha?: string }> {
  await execGit(["config", "user.name", "AI Factory Agent"], worktreePath);
  await execGit(["config", "user.email", "agent@ai-factory.local"], worktreePath);
  const status = await execGit(["status", "--porcelain"], worktreePath);
  if (!status.stdout) {
    return { committed: false };
  }
  await execGit(["add", "-A"], worktreePath);
  const commit = await execGit(["commit", "-m", message], worktreePath);
  if (!commit.ok) return { committed: false };
  const sha = await execGit(["rev-parse", "--short", "HEAD"], worktreePath);
  return { committed: true, sha: sha.stdout };
}

export interface ChangedFileStat {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export async function getWorktreeDiff(
  worktreePath: string,
  defaultBranch = "main",
): Promise<string> {
  const diff = await execGit(["diff", `${defaultBranch}...HEAD`], worktreePath);
  if (diff.ok && diff.stdout) return diff.stdout.slice(0, 80_000);
  const unstaged = await execGit(["diff"], worktreePath);
  return unstaged.stdout.slice(0, 80_000);
}

export async function getWorktreeChangedFiles(
  worktreePath: string,
  defaultBranch = "main",
): Promise<ChangedFileStat[]> {
  if (!existsSync(worktreePath)) return [];
  const [nameStatus, numstat] = await Promise.all([
    execGit(["diff", "--name-status", `${defaultBranch}...HEAD`], worktreePath),
    execGit(["diff", "--numstat", `${defaultBranch}...HEAD`], worktreePath),
  ]);

  const statusMap = new Map<string, string>();
  for (const line of nameStatus.stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [st, ...rest] = trimmed.split("\t");
    const filePath = rest[rest.length - 1];
    if (filePath) statusMap.set(filePath, st);
  }

  const files: ChangedFileStat[] = [];
  for (const line of numstat.stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [addStr, delStr, filePath] = trimmed.split("\t");
    if (!filePath) continue;
    files.push({
      path: filePath,
      status: statusMap.get(filePath) ?? "M",
      additions: Number.parseInt(addStr, 10) || 0,
      deletions: Number.parseInt(delStr, 10) || 0,
    });
  }
  return files;
}

export async function pushBranchToGitHub(
  worktreePath: string,
  branchName: string,
  githubRepo: string,
  token: string,
): Promise<{ pushed: boolean; detail: string }> {
  const remoteUrl = `https://x-access-token:${token}@github.com/${githubRepo}.git`;
  const res = await execGit(
    ["push", "--force-with-lease", remoteUrl, `HEAD:refs/heads/${branchName}`],
    worktreePath,
  );
  if (!res.ok) {
    // Fallback to plain push if remote branch doesn't exist yet
    const retry = await execGit(
      ["push", "-u", remoteUrl, `HEAD:refs/heads/${branchName}`],
      worktreePath,
    );
    if (!retry.ok) {
      return { pushed: false, detail: retry.stderr.replace(token, "***") };
    }
  }
  return { pushed: true, detail: `Pushed ${branchName} to ${githubRepo}` };
}

export async function checkAndMergeBranch(
  projectPath: string,
  branchName: string,
  defaultBranch = "main",
): Promise<{ merged: boolean; detail: string }> {
  const checkout = await execGit(["checkout", defaultBranch], projectPath);
  if (!checkout.ok) {
    return { merged: false, detail: `Failed to checkout ${defaultBranch}: ${checkout.stderr}` };
  }
  const merge = await execGit(["merge", "--no-ff", branchName, "-m", `merge: ${branchName}`], projectPath);
  if (!merge.ok) {
    await execGit(["merge", "--abort"], projectPath);
    return { merged: false, detail: `Merge conflict on ${branchName}: ${merge.stderr}` };
  }
  return { merged: true, detail: merge.stdout || `Merged ${branchName} into ${defaultBranch}` };
}

export async function projectAgentStatusRoot(localPath: string): Promise<string> {
  const result = await execGit(["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"], localPath);
  if (!result.ok) throw new Error("Could not locate the project's Git exclude file.");
  const ignore = "/.factory-status/";
  await mkdir(dirname(result.stdout), { recursive: true });
  const existing = await readFile(result.stdout, "utf8").catch((error) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (!existing.split(/\r?\n/).includes(ignore)) await appendFile(result.stdout, `\n${ignore}\n`);
  return join(localPath, ".factory-status");
}
