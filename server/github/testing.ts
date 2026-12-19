// Test helpers: a scriptable fake GitHub client.
import type { GitHubClient, RestOptions } from "./client.ts";
import { GitHubError } from "./client.ts";

export interface GraphqlCall {
  operation: string;
  variables: Record<string, unknown>;
}

export interface RestCall {
  path: string;
  options: RestOptions;
}

type GraphqlHandler = (variables: Record<string, unknown>, call: number) => unknown;
type RestHandler = (path: string, options: RestOptions) => unknown;

export function operationName(query: string): string {
  return /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? "anonymous";
}

export function createFakeClient({
  graphql = {},
  rest = () => {
    throw new GitHubError(404, "Not Found");
  },
}: {
  graphql?: Record<string, GraphqlHandler>;
  rest?: RestHandler;
} = {}) {
  const graphqlCalls: GraphqlCall[] = [];
  const restCalls: RestCall[] = [];
  const counts = new Map<string, number>();

  const client: GitHubClient = {
    async graphql<T>(query: string, variables: Record<string, unknown> = {}) {
      const operation = operationName(query);
      graphqlCalls.push({ operation, variables });
      const handler = graphql[operation];
      if (!handler) throw new Error(`No fake handler for GraphQL operation ${operation}`);
      const n = counts.get(operation) ?? 0;
      counts.set(operation, n + 1);
      return (await handler(variables, n)) as T;
    },
    async rest<T>(path: string, options: RestOptions = {}) {
      restCalls.push({ path, options });
      return (await rest(path, options)) as T;
    },
    async restText(path: string, accept: string, options: Omit<RestOptions, "accept"> = {}) {
      const merged = { ...options, accept };
      restCalls.push({ path, options: merged });
      return (await rest(path, merged)) as string;
    },
    async restPaginate<T>(path: string) {
      restCalls.push({ path, options: {} });
      return (await rest(path, {})) as T[];
    },
  };
  return { client, graphqlCalls, restCalls };
}
