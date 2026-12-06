import { useQuery, type UseQueryOptions } from "@tanstack/react-query";

import { api } from "./client";

type Query = Record<string, string | number>;

/** Key of a GET: [path, query]; invalidating [path] covers every query of that path. */
export const apiKey = (path: string, query?: Query) => (query ? [path, query] : [path]);

/** GET `/api${path}?${query}` through the shared cache (see queryClient): the same URL is fetched only once. */
export function useApi<T>(path: string, query?: Query, options: Omit<UseQueryOptions<T, Error>, "queryKey" | "queryFn"> = {}) {
  return useQuery<T, Error>({ queryKey: apiKey(path, query), queryFn: () => api<T>(path, { query }), ...options });
}
