import { BeakerIcon } from "@primer/octicons-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import type { DiffSide } from "../../../../shared/types.ts";
import { useTests } from "../../../api/hooks.ts";
import { ErrorMessage } from "../../../components/ui.tsx";
import { cx } from "../../../lib/cx.ts";
import type { FileModel } from "../../../lib/reviewModel.ts";
import { findTestLine, testChange } from "../../../lib/testChanges.ts";
import { countTests, type TestNode } from "../../../lib/testOutline.ts";
import { usePullContext } from "../PullContext.tsx";

const MODES = {
  skip: { text: "skipped", className: "text-fg-muted" },
  todo: { text: "todo", className: "text-fg-muted" },
  only: { text: "only", className: "text-danger" },
} as const;

type Change = ReturnType<typeof testChange>;

const flatten = (nodes: readonly TestNode[]): TestNode[] =>
  nodes.flatMap((node) => [node, ...flatten(node.children)]);

/** Button that lists the tests a file defines; nothing for files without any. */
export function TestsPopover({
  model,
  head,
  onShowLine,
}: {
  model: FileModel;
  /** Commit the shown diff ends at. */
  head: string;
  onShowLine: (unitId: string, side: DiffSide, line: number) => void;
}) {
  const { pr } = usePullContext();
  const { file, hunks, units } = model;
  const [open, setOpen] = useState(false);
  const tests = useTests(pr, head, file);
  if (!tests.isError && !tests.data?.length) return null;

  const count = countTests(tests.data ?? []);
  const title = tests.isError
    ? "Could not list the tests"
    : `${count} ${count === 1 ? "test" : "tests"} in this file`;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cx(
            "inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-xs hover:bg-canvas-inset",
            tests.isError ? "text-danger" : "text-fg-muted hover:text-fg",
          )}
          title={title}
          aria-label={title}
        >
          <BeakerIcon size={14} />
          {!tests.isError && count}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          className="z-50 max-h-[70vh] w-[560px] overflow-auto rounded-md border border-border bg-canvas p-3 shadow-lg"
        >
          <div className="truncate text-xs font-semibold text-fg-muted">Tests in {file.path}</div>
          {tests.isError ? (
            <ErrorMessage error={tests.error} />
          ) : (
            <TestList
              nodes={tests.data ?? []}
              // Every test of a new or deleted file is new or gone.
              changeOf={(test) =>
                file.status === "added" || file.status === "removed"
                  ? null
                  : testChange(test, hunks)
              }
              showInDiff={(test) => {
                const side = file.status === "removed" ? "LEFT" : "RIGHT";
                const found = findTestLine(test, hunks, side);
                if (!found) return null;
                return () => {
                  setOpen(false);
                  onShowLine(units[found.hunk]!.id, side, found.line);
                };
              }}
            />
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface TreeProps {
  nodes: readonly TestNode[];
  changeOf: (test: TestNode) => Change;
  /** Returns what shows a test in the diff, or null when it is not part of the diff. */
  showInDiff: (test: TestNode) => (() => void) | null;
}

function TestList({ nodes, changeOf, showInDiff }: TreeProps) {
  const changes = flatten(nodes)
    .filter((node) => node.kind === "test")
    .map(changeOf);
  const added = changes.filter((change) => change === "new").length;
  const changed = changes.filter((change) => change === "changed").length;
  const summary = [
    `${changes.length} ${changes.length === 1 ? "test" : "tests"}`,
    added > 0 && `${added} new`,
    changed > 0 && `${changed} changed`,
  ].filter(Boolean);
  return (
    <>
      <div className="mb-2 text-xs text-fg-muted">{summary.join(" · ")}</div>
      <TestTree nodes={nodes} changeOf={changeOf} showInDiff={showInDiff} />
    </>
  );
}

function TestTree({ nodes, changeOf, showInDiff }: TreeProps) {
  return (
    <ul className="space-y-0.5 text-[13px] [overflow-wrap:anywhere]">
      {nodes.map((node, index) => {
        const children = node.children.length > 0 && (
          <div className="mt-0.5 ml-1 border-l border-border-muted pl-3">
            <TestTree nodes={node.children} changeOf={changeOf} showInDiff={showInDiff} />
          </div>
        );
        const group = node.kind === "group";
        return (
          // The list of a file's tests does not change while it is shown.
          <li key={index}>
            {group && children ? (
              <details open>
                <summary className="cursor-pointer font-semibold">
                  {node.name}
                  <ModeBadge mode={node.mode} />
                </summary>
                {children}
              </details>
            ) : (
              <>
                <TestRow
                  node={node}
                  change={group ? null : changeOf(node)}
                  onShow={group ? null : showInDiff(node)}
                />
                {children}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function TestRow({
  node,
  change,
  onShow,
}: {
  node: TestNode;
  change: Change;
  onShow: (() => void) | null;
}) {
  return (
    <div className="flex items-baseline">
      {onShow ? (
        <button
          type="button"
          className="min-w-0 text-left hover:text-accent hover:underline"
          title="Show in the diff"
          onClick={onShow}
        >
          {node.name}
        </button>
      ) : (
        <span className="min-w-0 text-fg-muted">{node.name}</span>
      )}
      {change && (
        <span
          className={cx(
            "ml-1.5 shrink-0 rounded px-1 text-[11px]",
            change === "new"
              ? "bg-success-subtle text-success"
              : "bg-attention-subtle text-attention",
          )}
        >
          {change}
        </span>
      )}
      <ModeBadge mode={node.mode} />
    </div>
  );
}

function ModeBadge({ mode }: { mode: TestNode["mode"] }) {
  if (!mode) return null;
  const { text, className } = MODES[mode];
  return (
    <span
      className={cx(
        "ml-1.5 shrink-0 rounded border border-border px-1 text-[11px] font-normal",
        className,
      )}
    >
      {text}
    </span>
  );
}
