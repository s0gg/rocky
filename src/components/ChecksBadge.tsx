import { CheckIcon, CircleSlashIcon, DotFillIcon, SkipIcon, XIcon } from "@primer/octicons-react";
import { Popover } from "radix-ui";
import type { CheckBucket, ChecksSummary } from "../../shared/types.ts";
import { cx } from "../lib/cx.ts";

export function CheckIconFor({
  bucket,
  size = 14,
}: {
  bucket: CheckBucket | "none";
  size?: number;
}) {
  switch (bucket) {
    case "success":
      return <CheckIcon size={size} className="text-success" />;
    case "failure":
      return <XIcon size={size} className="text-danger" />;
    case "pending":
      return <DotFillIcon size={size} className="text-attention" />;
    case "skipped":
      return <SkipIcon size={size} className="text-fg-muted" />;
    default:
      return <CircleSlashIcon size={size} className="text-fg-muted" />;
  }
}

function overallBucket(checks: ChecksSummary): CheckBucket {
  if (checks.counts.failure > 0) return "failure";
  if (checks.counts.pending > 0) return "pending";
  if (checks.counts.success > 0) return "success";
  return "neutral";
}

/** Small CI status icon that opens a list of check runs. */
export function ChecksBadge({
  checks,
  showCount = true,
}: {
  checks: ChecksSummary | null;
  showCount?: boolean;
}) {
  if (!checks || checks.total === 0) return null;
  const bucket = overallBucket(checks);
  const passed = checks.counts.success + checks.counts.skipped + checks.counts.neutral;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded px-1 text-xs text-fg-muted hover:bg-canvas-inset"
          title="CI status"
          onClick={(e) => e.stopPropagation()}
        >
          <CheckIconFor bucket={bucket} />
          {showCount && (
            <span>
              {passed}/{checks.total}
            </span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="z-50 max-h-96 w-96 overflow-auto rounded-md border border-border bg-canvas p-2 shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-2 px-1 text-xs font-semibold text-fg-muted">
            {checks.counts.failure > 0 && (
              <span className="text-danger">{checks.counts.failure} failing · </span>
            )}
            {checks.counts.pending > 0 && (
              <span className="text-attention">{checks.counts.pending} pending · </span>
            )}
            {checks.counts.success} of {checks.total} successful
          </div>
          <ul className="space-y-0.5">
            {checks.runs.map((run, i) => (
              <li
                key={`${run.name}-${i}`}
                className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-canvas-subtle"
              >
                <CheckIconFor bucket={run.bucket} />
                <span
                  className={cx(
                    "min-w-0 flex-1 truncate text-xs",
                    run.bucket === "failure" && "font-medium",
                  )}
                >
                  {run.workflow && <span className="text-fg-muted">{run.workflow} / </span>}
                  {run.name}
                </span>
                {run.url && (
                  <a
                    href={run.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-accent hover:underline"
                    data-no-preview
                  >
                    Details
                  </a>
                )}
              </li>
            ))}
          </ul>
          {checks.runs.length < checks.total && (
            <div className="mt-1 px-1 text-xs text-fg-muted">
              and {checks.total - checks.runs.length} more
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
