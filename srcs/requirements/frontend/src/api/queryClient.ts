import { QueryClient } from "@tanstack/react-query";

/**
 * One cache for the GETs of the app (see useApi): a request already made for the same URL (path + query)
 * is served from it instead of being sent again. Any write through api() marks the whole cache stale (see client.ts).
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // same URL within 5 min: no new request
      gcTime: 30 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: false, // errors are shown right away, as before
    },
  },
});
