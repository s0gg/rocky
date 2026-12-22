# Rocky

A local, browser-based app for reviewing GitHub pull requests.
Diffs are rendered with [diffs.com](https://diffs.com/) (`@pierre/diffs`).

## Requirements

- [Vite+](https://viteplus.dev/) (the `vp` command)
- Node.js 24 or later (TypeScript runs as is). Development and CI use the version in `.node-version`; CI also tests on Node.js 24
- [GitHub CLI](https://cli.github.com/), signed in with `gh auth login` (the token is read from `gh auth token`)

No separate package manager is needed: `vp` fetches and uses the pnpm version pinned in
`devEngines` in `package.json`.

## Usage

```sh
vp install

# Development server (http://127.0.0.1:4747)
vp dev

# Build and start (--open opens a browser)
vp run serve
# Or, once built
vp run start --port 4747
```

The server binds to `127.0.0.1` only.

## Features

- **Dashboard**: four tabs: review requested, reviewed, created by me, and involved.
  Shows CI status, review state, comment and unresolved thread counts, labels, requested reviewers,
  updates since your last review, and the number of local drafts.
- **Hunk-level review**: changed files are shown hunk by hunk, and each hunk can be marked **Viewed**.
  Viewed hunks fold away, and a file counts as viewed once all of its hunks are.
- **File tree status**: each file in the sidebar shows its comment count (threads and drafts; yellow when
  any is unresolved) and its viewed state (`2/5` when partly viewed, ✓ and dimmed when viewed). Long file
  names are truncated so the status stays visible. Folders whose files are all viewed get a ✓ too.
- **Mark folders as viewed**: open a row's menu with the `…` button that appears on hover, a right-click,
  or `Shift+F10`, and mark every file in a folder (or a single file) as viewed or not viewed.
- **Hide viewed files**: **Hide viewed files** above the tree removes viewed files from it (the setting
  is kept in the browser). Folders you collapsed stay collapsed.
- **Focus mode** (**Focus**, `f`): shows unviewed hunks one at a time so you can go through them in order.
- **Commit ranges**: show the changes of a single commit, the first n commits, or any contiguous range.
  Commits can be marked **Viewed** as well, and they stay in step with files: a file shows as viewed once
  every commit in the view that changed it is, and a commit becomes viewed once every file it changed has
  been viewed, in any view. Marking either one as not viewed unmarks the other.
  While the view is limited to commits, a panel below the toolbar shows their messages, authors, dates and
  sizes. For a single commit it shows the full message, and `‹` / `›` step to the previous or next commit.
  For a range it lists each commit's headline; open a message per row or with **Expand all**. URLs and
  `#123` references in messages are links that open in the link preview. The panel can be collapsed (the
  state is remembered).
- **Commits that changed a file**: the history button in a file header lists the commits that touched the
  file. Picking one opens a dialog with only that file's change in that commit, without leaving the page.
  `←` / `→` step through the commits, and **Open whole commit** switches the view to the entire commit.
- **Drafts and batch submission**: comments on lines, ranges and files, replies to threads and
  conversation comments are saved locally as drafts and posted together to GitHub with **Submit review**
  (comment / approve / request changes).
- **Posting at once**: any of these can instead be posted to GitHub straight away, outside the review, with
  **Add single comment**, **Reply now** or **Comment now**. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> always saves a
  draft.
- **Images and videos**: paste or drop an image (PNG, JPEG, GIF or WebP, up to 10 MB) or a video (MP4, MOV
  or WebM, up to 100 MB) into any comment or the review summary. It is kept on this machine with the draft and
  uploaded to GitHub when you submit the review. If one cannot be uploaded, nothing is posted. A video is put
  on a line of its own, between blank lines: GitHub only shows it as a player when nothing else is in its
  paragraph.
- **Link previews**: clicking a link in a comment or description opens a preview in place instead of
  navigating away (issues, pull requests, commits, permalinks and general web pages). Modified clicks open
  links as usual. Commits of the pull request on screen can be opened in Rocky with **Open in Rocky**.
- **Sorting and filtering the conversation**: comments, reviews and review threads in the Conversation tab
  are shown in one list, sorted oldest first, newest first, or by recent activity (including replies to
  threads). Filter by type, thread state (unresolved / resolved / outdated), author, or text (body, author,
  path), and hide bot comments. Filters are kept in the URL, so they survive a trip to the diff and back.
  The sort order and the bot setting are remembered in the browser.
- **Reactions**: emoji reactions on the description, comments, reviews and review comments are shown;
  hover to see who reacted. Click the smiley button in a header, or a reaction, to add or remove your own.
  Reactions are not drafts: they are **applied on GitHub right away**.
- **Test lists**: the beaker button in a file header (with the number of tests) lists the names of the tests
  the file defines, nested in their `describe` blocks or Rust modules. Tests the diff adds or touches are
  marked **new** or **changed**; click a test that is part of the diff to go to it. For TypeScript and
  JavaScript, files named or placed as tests (`*.test.ts`, `*.spec.tsx`, `tests/`, …) are read, and
  parameterized tests (`test.each`) are listed row by row. For Rust, every file is, as unit tests live next to
  the code.
- **From threads to the diff**: clicking a review thread's file path in the Conversation tab opens that
  line in the Files tab (unfolding it if it was viewed and folded).
- **Full text of truncated text**: hover over text cut short with `…`, such as a commit headline or a file
  name, to see all of it in a tooltip (the full path in the file tree).

### Keyboard shortcuts (Files tab)

| Key     | Action                        |
| ------- | ----------------------------- |
| `j`/`k` | Next / previous hunk          |
| `n`/`p` | Next / previous unviewed hunk |
| `v`     | Toggle viewed (and move on)   |
| `o`     | Fold / unfold the hunk        |
| `f`     | Focus mode                    |
| `s`     | Toggle split / unified        |
| `t`     | Show / hide the file tree     |

Use the `+` next to a line number to write a comment (drag across line numbers for several lines).

## Where data is kept

- Viewed state and drafts: `$XDG_DATA_HOME/rocky` (default `~/.local/share/rocky`; override with `ROCKY_DATA_DIR`)
- Added images and videos: the `images` folder in the same place, until they are posted. Those that no draft
  uses are removed after a week, the next time you add one to the same pull request.
- GitHub API cache: `$XDG_CACHE_HOME/rocky` (default `~/.cache/rocky`; override with `ROCKY_CACHE_DIR`)

A hunk's viewed state is stored under an ID computed from the hunk's changes, so it survives force pushes
and moved lines as long as the change itself is the same. A commit's viewed state is stored under its
SHA, so it does not survive a force push that rewrites the commit.

## Limitations

- GitHub attaches review comments to the latest commit, so comments can only be written while the view
  includes the latest commit. Comments on deleted (old) lines are only possible in the **All commits** view.
- Images and videos can only be added in repositories you have write access to: GitHub does not accept
  uploads from anyone else outside its website. Rocky uploads them to the same endpoint as
  `gh pr comment --attach`, which GitHub does not document.
- Videos over 10 MB are only accepted in repositories owned by an account on a paid plan. Rocky cannot tell
  the plan beforehand, so GitHub refuses such a video when you submit the review.
- Whether a video plays depends on its codec and the browser (H.264 plays almost everywhere); a MOV file may
  not play in the preview.
- Diffs of commit ranges use GitHub's compare API, so only some files are shown when more than 300 changed.
- For files GitHub returns no diff for (large files, or later files in a compare with many changes), Rocky
  computes the diff from the file contents (the header shows **Computed diff**). Lines may be paired up
  slightly differently than on GitHub.
- Test lists are read from the source without running it. Parts of a name that are only known at run time are
  shown as `${…}`, and tests that Rust macros generate (`macro_rules!`) are not listed.
- Binary files show no diff and can only be marked viewed as a whole file.

## Development

```sh
vp test     # Tests
vp check    # Format / lint / type check
```

- `server/`: the Hono API server (GitHub API access, local state, link previews)
- `shared/`: types shared by the server and the client
- `src/`: the React client

`vp install` also sets up a pre-commit hook that runs `vp check --fix` on staged files
(`vp hooks disable` turns it off in a clone).

CI runs on GitHub Actions: checks, tests and builds on the Node.js version in
`.node-version` and on Node.js 24, reviews dependency changes in pull requests, audits the
workflows with [zizmor](https://docs.zizmor.sh/), and verifies
`.github/workflows/actions.lock`. After changing a `uses:` in a workflow, run
[`gh actions-lock`](https://github.com/github/gh-actions-lock) to update the lockfile.

Dependencies are installed under the supply-chain policies in `pnpm-workspace.yaml`
(for example, only versions published at least a day ago), and Dependabot proposes
updates after a 7-day cooldown.

## License

[MIT](LICENSE)
