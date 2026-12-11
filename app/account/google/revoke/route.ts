import { handleVercelRequest } from "../../../../src/vercel-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleVercelRequest(request);
}
