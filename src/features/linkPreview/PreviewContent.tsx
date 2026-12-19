import type { CodeViewItem } from "@pierre/diffs";
import { CodeView, type CodeViewHandle } from "@pierre/diffs/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useMatch } from "react-router";
import type { CommitInfo, LinkPreview } from "../../../shared/types.ts";
import { keys, useLinkPreview } from "../../api/hooks.ts";
import { Markdown } from "../../components/Markdown.tsx";
import {
  Avatar,
  Button,
  DiffStat,
  ErrorMessage,
  LabelChip,
  PullStateIcon,
  RelativeTime,
  Spinner,
} from "../../components/ui.tsx";
import { BASE_DIFF_OPTIONS } from "../../lib/diffOptions.ts";
import { appPathForGitHubUrl, commitPathInPull, shortOid } from "../../lib/format.ts";
import { toFileDiff } from "../../lib/patch.ts";

export function PreviewContent({ url, onNavigate }: { url: string; onNavigate: () => void }) {
  const preview = useLinkPreview(url);
  if (preview.isPending) return <Spinner label="Loading preview…" />;
  if (preview.isError) {
    return (
      <div className="p-2">
        <ErrorMessage error={preview.error} />
        <p className="px-4 text-xs text-fg-muted">
          Use the button at the top right to open it in a new tab.
        </p>
      </div>
    );
  }
  const data = preview.data;
  switch (data.kind) {
    case "issue":
    case "pull":
      return <IssuePreview data={data} onNavigate={onNavigate} />;
    case "commit":
      return <CommitPreview data={data} url={url} onNavigate={onNavigate} />;
    case "blob":
      return <BlobPreview data={data} />;
    case "web":
      return <WebPreview data={data} />;
  }
}

function IssuePreview({
  data,
  onNavigate,
}: {
  data: Extract<LinkPreview, { kind: "issue" | "pull" }>;
  onNavigate: () => void;
}) {
  const appPath = data.kind === "pull" ? appPathForGitHubUrl(data.url) : null;
  return (
    <div className="space-y-3 p-4">
      <div className="flex items-start gap-2">
        <span className="mt-1">
          {data.kind === "pull" ? (
            <PullStateIcon state={data.state} isDraft={data.isDraft} />
          ) : (
            <span className={data.state === "OPEN" ? "text-success" : "text-done"}>●</span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-fg-muted">
            {data.repo.owner}/{data.repo.name} #{data.number} ·{" "}
            {data.kind === "pull" ? "Pull request" : "Issue"} · {data.state}
          </div>
          <h3 className="text-base font-semibold">{data.title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <Avatar actor={data.author} size={16} />
            <span>{data.author?.login ?? "ghost"}</span>
            <RelativeTime iso={data.createdAt} />
            {data.additions !== null && data.deletions !== null && (
              <DiffStat additions={data.additions} deletions={data.deletions} />
            )}
            {data.labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </div>
        </div>
        {appPath && (
          <Link to={appPath} onClick={onNavigate}>
            <Button size="sm">Open in Rocky</Button>
          </Link>
        )}
      </div>
      <div className="border-t border-border-muted pt-3">
        <Markdown html={data.bodyHTML} />
      </div>
    </div>
  );
}

/** The pull request on screen (if any) with the oids of its already loaded commits. */
function useCurrentPull() {
  const match = useMatch("/:owner/:repo/pull/:number/*");
  const queryClient = useQueryClient();
  if (!match) return null;
  const pr = {
    owner: match.params.owner!,
    repo: match.params.repo!,
    number: Number(match.params.number),
  };
  const commits = queryClient.getQueryData<CommitInfo[]>(keys.commits(pr)) ?? [];
  return { ...pr, commitOids: commits.map((c) => c.oid) };
}

function CommitPreview({
  data,
  url,
  onNavigate,
}: {
  data: Extract<LinkPreview, { kind: "commit" }>;
  url: string;
  onNavigate: () => void;
}) {
  const [headline, ...rest] = data.message.split("\n");
  const currentPull = useCurrentPull();
  const appPath =
    (/\/pull\/\d+\/commits\//.test(url) ? appPathForGitHubUrl(url) : null) ??
    commitPathInPull({ owner: data.repo.owner, repo: data.repo.name, oid: data.oid }, currentPull);
  const items = useMemo<CodeViewItem<undefined>[]>(
    () =>
      data.files.map((f, i) => ({
        id: `f${i}`,
        type: "diff",
        fileDiff: toFileDiff({ ...f, blobSha: null }),
        collapsed: data.files.length > 8,
      })),
    [data.files],
  );
  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 space-y-1 border-b border-border-muted p-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-xs text-fg-muted">
              {data.repo.owner}/{data.repo.name} · commit{" "}
              <span className="font-mono">{shortOid(data.oid)}</span>
            </div>
            <h3 className="font-semibold">{headline}</h3>
          </div>
          {appPath && (
            <Link to={appPath} onClick={onNavigate}>
              <Button size="sm">Open in Rocky</Button>
            </Link>
          )}
        </div>
        {rest.join("\n").trim() && (
          // Keep long messages from pushing the diff out of the panel.
          <pre className="max-h-28 overflow-y-auto text-xs whitespace-pre-wrap text-fg-muted">
            {rest.join("\n").trim()}
          </pre>
        )}
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          {data.author.avatarUrl && (
            <Avatar
              actor={{
                login: data.author.login ?? data.author.name,
                avatarUrl: data.author.avatarUrl,
              }}
              size={16}
            />
          )}
          <span>{data.author.login ?? data.author.name}</span>
          <RelativeTime iso={data.date} />
          <span>· {data.files.length} files</span>
        </div>
      </div>
      <CodeView
        className="min-h-0 flex-1 overflow-auto"
        items={items}
        options={{ ...BASE_DIFF_OPTIONS, diffStyle: "unified", stickyHeaders: true }}
      />
    </div>
  );
}

function BlobPreview({ data }: { data: Extract<LinkPreview, { kind: "blob" }> }) {
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);
  const items = useMemo<CodeViewItem<undefined>[]>(
    () => [{ id: "blob", type: "file", file: { name: data.path, contents: data.content } }],
    [data.path, data.content],
  );
  const selection = useMemo(
    () =>
      data.startLine
        ? { id: "blob", range: { start: data.startLine, end: data.endLine ?? data.startLine } }
        : null,
    [data.startLine, data.endLine],
  );
  useEffect(() => {
    if (!data.startLine) return;
    const timer = setTimeout(
      () =>
        viewer.current?.scrollTo({
          type: "line",
          id: "blob",
          lineNumber: data.startLine!,
          align: "center",
        }),
      50,
    );
    return () => clearTimeout(timer);
  }, [data.startLine]);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border-muted px-4 py-2 text-xs text-fg-muted">
        {data.repo.owner}/{data.repo.name} @{" "}
        <span className="font-mono">{data.ref.slice(0, 12)}</span>
        {data.startLine && (
          <span>
            {" "}
            · L{data.startLine}
            {data.endLine && data.endLine !== data.startLine ? `–L${data.endLine}` : ""}
          </span>
        )}
        {data.truncated && (
          <span className="text-attention"> · Large file, showing the beginning only</span>
        )}
      </div>
      <CodeView
        ref={viewer}
        className="min-h-0 flex-1 overflow-auto"
        items={items}
        selectedLines={selection}
        options={{ ...BASE_DIFF_OPTIONS }}
      />
    </div>
  );
}

function WebPreview({ data }: { data: Extract<LinkPreview, { kind: "web" }> }) {
  const [embed, setEmbed] = useState(false);
  if (embed) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-border-muted px-3 py-1 text-xs text-fg-muted">
          Sites that refuse embedding will not load here.
          <Button size="sm" variant="invisible" onClick={() => setEmbed(false)}>
            Back to summary
          </Button>
        </div>
        <iframe
          src={data.url}
          title={data.title ?? data.url}
          className="min-h-0 w-full flex-1 bg-white"
          sandbox="allow-scripts allow-popups allow-forms"
          referrerPolicy="no-referrer"
        />
      </div>
    );
  }
  return (
    <div className="space-y-3 p-4">
      {data.siteName && <div className="text-xs text-fg-muted">{data.siteName}</div>}
      <h3 className="text-base font-semibold">{data.title ?? new URL(data.url).hostname}</h3>
      {data.description && <p className="text-sm text-fg-muted">{data.description}</p>}
      {data.image && (
        <img
          src={data.image}
          alt=""
          className="max-h-60 rounded border border-border-muted object-contain"
        />
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setEmbed(true)}>
          Embed page
        </Button>
        <a href={data.url} target="_blank" rel="noreferrer" data-no-preview>
          <Button size="sm" variant="invisible">
            Open in new tab
          </Button>
        </a>
      </div>
    </div>
  );
}
