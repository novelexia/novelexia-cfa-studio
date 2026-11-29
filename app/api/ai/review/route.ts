import { env } from 'cloudflare:workers';
import { reviewWithOpenAI } from '@/lib/ai/core.mjs';
import { claimReviewRequest, settingsFor } from '@/lib/ai/store';
import { aiFailure, aiJSON, readJSON, requireAIUser } from '@/lib/ai/http';

export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  try {
    const userId = await requireAIUser(request, true);
    const input = await readJSON(request);
    const result = await reviewWithOpenAI({
      input, environment: env, getStatus: () => settingsFor(userId),
      claimRequest: () => claimReviewRequest(userId), signal: request.signal,
    });
    return aiJSON(result);
  } catch (error) { return aiFailure(error); }
}
