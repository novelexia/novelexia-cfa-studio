import { changeSettings, settingsFor } from '@/lib/ai/store';
import { validateSettingsPatch } from '@/lib/ai/core.mjs';
import { aiFailure, aiJSON, readJSON, requireAIUser } from '@/lib/ai/http';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try { return aiJSON(await settingsFor(await requireAIUser(request))); } catch (error) { return aiFailure(error); }
}
export async function PATCH(request: Request) {
  try {
    const userId = await requireAIUser(request, true);
    const patch = validateSettingsPatch(await readJSON(request, 4096));
    return aiJSON(await changeSettings(userId, patch));
  } catch (error) { return aiFailure(error); }
}
