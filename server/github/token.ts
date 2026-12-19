import { execFile } from "node:child_process";
import { promisify } from "node:util";

export interface TokenProvider {
  get(): Promise<string>;
  /** Forget the cached token so the next `get` asks gh again (e.g. after a 401). */
  invalidate(): void;
}

type Exec = (command: string, args: string[]) => Promise<string>;

const execFileAsync = promisify(execFile);

const defaultExec: Exec = async (command, args) => {
  const { stdout } = await execFileAsync(command, args, { encoding: "utf8" });
  return stdout;
};

const LOGIN_HINT = "Run `gh auth login` to authenticate the GitHub CLI.";

/** Obtains the GitHub token from the GitHub CLI (`gh auth token`). */
export function createGhTokenProvider({
  exec = defaultExec,
  hostname = "github.com",
}: { exec?: Exec; hostname?: string } = {}): TokenProvider {
  let pending: Promise<string> | null = null;

  const load = async () => {
    let output: string;
    try {
      output = await exec("gh", ["auth", "token", "--hostname", hostname]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Could not get a GitHub token from gh (${detail}). ${LOGIN_HINT}`);
    }
    const token = output.trim();
    if (!token) throw new Error(`gh returned an empty token. ${LOGIN_HINT}`);
    return token;
  };

  return {
    get() {
      pending ??= load().catch((error: unknown) => {
        pending = null;
        throw error;
      });
      return pending;
    },
    invalidate() {
      pending = null;
    },
  };
}
