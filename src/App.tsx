import { InboxIcon } from "@primer/octicons-react";
import { Link, Outlet } from "react-router";
import { useViewer } from "./api/hooks.ts";
import { Avatar, EmptyState } from "./components/ui.tsx";
import { LinkPreviewProvider } from "./features/linkPreview/LinkPreviewProvider.tsx";

export function AppLayout() {
  const viewer = useViewer();
  return (
    <LinkPreviewProvider>
      <div className="flex h-full flex-col">
        <header className="flex h-12 shrink-0 items-center gap-4 border-b border-border bg-canvas-subtle px-4">
          <Link to="/" className="flex items-center gap-2 font-semibold">
            <img src="/favicon.svg" alt="" width={20} height={20} />
            Rocky
          </Link>
          <Link to="/" className="flex items-center gap-1 text-sm text-fg-muted hover:text-fg">
            <InboxIcon size={14} />
            Dashboard
          </Link>
          <div className="flex-1" />
          {viewer.data && (
            <span className="flex items-center gap-2 text-sm text-fg-muted">
              <Avatar actor={viewer.data} size={22} />
              {viewer.data.login}
            </span>
          )}
          {viewer.isError && (
            <span className="text-sm text-danger">Cannot reach GitHub: {viewer.error.message}</span>
          )}
        </header>
        <main className="min-h-0 flex-1">
          <Outlet />
        </main>
      </div>
    </LinkPreviewProvider>
  );
}

export function NotFound() {
  return (
    <EmptyState title="Page not found">
      <Link to="/" className="text-accent hover:underline">
        Back to dashboard
      </Link>
    </EmptyState>
  );
}
