import type { NextRequest } from "next/server";
import { handleLookupRequest } from "@/lib/lookup-api";

// Cache Components: no `runtime` or `dynamic` exports. Reading the request makes this dynamic.
// The lookup has a 20 s deadline; 30 s leaves room for rate limiting and the response.
export const maxDuration = 30;

export function GET(request: NextRequest): Promise<Response> {
  return handleLookupRequest(request);
}
