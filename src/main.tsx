import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
// The react-dom RouterProvider wires up ReactDOM.flushSync for `flushSync` navigations.
import { RouterProvider } from "react-router/dom";
import { AppLayout, NotFound } from "./App.tsx";
import { DashboardPage } from "./features/dashboard/DashboardPage.tsx";
import { CommitsTab } from "./features/pull/CommitsTab.tsx";
import { ConversationTab } from "./features/pull/ConversationTab.tsx";
import { FilesTab } from "./features/pull/files/FilesTab.tsx";
import { PullLayout } from "./features/pull/PullLayout.tsx";
import { installOverflowTitles } from "./lib/overflowTitle.ts";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 },
  },
});

const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { path: "/", element: <DashboardPage /> },
      {
        path: "/:owner/:repo/pull/:number",
        element: <PullLayout />,
        children: [
          { index: true, element: <ConversationTab /> },
          { path: "commits", element: <CommitsTab /> },
          { path: "files", element: <FilesTab /> },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
]);

// Hovering text cut short with an ellipsis shows all of it.
installOverflowTitles(document);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
