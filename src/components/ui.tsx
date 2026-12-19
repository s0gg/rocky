import {
  CheckCircleFillIcon,
  CircleIcon,
  FileDiffIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  XCircleFillIcon,
} from "@primer/octicons-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Actor, Label, ReviewDecision } from "../../shared/types.ts";
import { cx } from "../lib/cx.ts";
import { absoluteTime, relativeTime } from "../lib/format.ts";

export function Avatar({
  actor,
  size = 20,
}: {
  actor: Pick<Actor, "login" | "avatarUrl"> | null;
  size?: number;
}) {
  if (!actor)
    return (
      <span
        className="inline-block rounded-full bg-canvas-inset"
        style={{ width: size, height: size }}
      />
    );
  return (
    <img
      src={actor.avatarUrl}
      alt={actor.login}
      title={actor.login}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="inline-block shrink-0 self-start rounded-full object-cover"
      loading="lazy"
    />
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-4 text-fg-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent" />
      {label && <span>{label}</span>}
    </div>
  );
}

export function ErrorMessage({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div
      className="m-4 rounded-md border border-danger/40 bg-danger-subtle p-3 text-danger"
      role="alert"
    >
      {message}
    </div>
  );
}

type ButtonVariant = "default" | "primary" | "danger" | "invisible";

export function Button({
  variant = "default",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md" }) {
  return (
    <button
      type="button"
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-7 px-2 text-xs" : "h-8 px-3 text-sm",
        variant === "default" && "border-border bg-canvas-subtle hover:bg-canvas-inset",
        variant === "primary" && "border-transparent bg-success text-white hover:brightness-110",
        variant === "danger" &&
          "border-border bg-canvas-subtle text-danger hover:bg-danger hover:text-white",
        variant === "invisible" &&
          "border-transparent bg-transparent text-fg-muted hover:bg-canvas-inset hover:text-fg",
        className,
      )}
      {...props}
    />
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-border bg-canvas-subtle px-1 font-mono text-[11px] text-fg-muted">
      {children}
    </kbd>
  );
}

export function RelativeTime({ iso }: { iso: string | null | undefined }) {
  return (
    <time dateTime={iso ?? undefined} title={absoluteTime(iso)}>
      {relativeTime(iso)}
    </time>
  );
}

export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="font-mono text-xs whitespace-nowrap">
      <span className="text-success">+{additions}</span>{" "}
      <span className="text-danger">−{deletions}</span>
    </span>
  );
}

export function LabelChip({ label }: { label: Label }) {
  return (
    <span
      className="inline-flex items-center rounded-full border px-2 text-xs leading-5 font-medium"
      style={{ borderColor: `#${label.color}`, backgroundColor: `#${label.color}26` }}
    >
      {label.name}
    </span>
  );
}

export function PullStateIcon({ state, isDraft }: { state: string; isDraft: boolean }) {
  if (state === "MERGED") return <GitMergeIcon className="text-done" />;
  if (state === "CLOSED") return <GitPullRequestClosedIcon className="text-danger" />;
  if (isDraft) return <GitPullRequestDraftIcon className="text-fg-muted" />;
  return <GitPullRequestIcon className="text-success" />;
}

export function PullStateBadge({ state, isDraft }: { state: string; isDraft: boolean }) {
  const text =
    state === "MERGED" ? "Merged" : state === "CLOSED" ? "Closed" : isDraft ? "Draft" : "Open";
  const color =
    state === "MERGED"
      ? "bg-done"
      : state === "CLOSED"
        ? "bg-danger"
        : isDraft
          ? "bg-fg-muted"
          : "bg-success";
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-white",
        color,
      )}
    >
      <PullStateIcon state={state} isDraft={isDraft} />
      <span className="text-white">{text}</span>
    </span>
  );
}

export function ReviewDecisionBadge({ decision }: { decision: ReviewDecision }) {
  if (!decision) return null;
  const map = {
    APPROVED: {
      text: "Approved",
      icon: <CheckCircleFillIcon size={12} />,
      className: "text-success",
    },
    CHANGES_REQUESTED: {
      text: "Changes requested",
      icon: <XCircleFillIcon size={12} />,
      className: "text-danger",
    },
    REVIEW_REQUIRED: {
      text: "Review required",
      icon: <CircleIcon size={12} />,
      className: "text-attention",
    },
  } as const;
  const entry = map[decision];
  return (
    <span className={cx("inline-flex items-center gap-1 text-xs font-medium", entry.className)}>
      {entry.icon}
      {entry.text}
    </span>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 p-10 text-center text-fg-muted">
      <FileDiffIcon size={24} />
      <div className="font-semibold text-fg">{title}</div>
      {children}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  title,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <label
      className={cx(
        "inline-flex cursor-pointer items-center gap-1.5 text-xs select-none",
        className,
      )}
      title={title}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="checkbox"
        className="h-3.5 w-3.5 cursor-pointer accent-accent"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
