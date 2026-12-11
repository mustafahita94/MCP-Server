import { handleVercelRequest } from "../../src/vercel-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handler(request: Request): Promise<Response> {
  return handleVercelRequest(request);
}

export { handler as GET, handler as POST, handler as DELETE };
