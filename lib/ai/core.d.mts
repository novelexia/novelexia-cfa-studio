export type AIProviderEnvironment = { AI_ENABLED?: string; OPENAI_API_KEY?: string; OPENAI_MODEL?: string };
export type AISettings = { enabled: boolean; configured: boolean; available: boolean; provider: 'openai'; model: string; configuration_revision: number; allowed_models: string[] };
export type AIPreferences = { enabled: boolean; model: string; revision: number };
export type AIReview = { summary: string; findings: { priority: 'info' | 'review' | 'important'; lot: string; observation: string; recommended_check: string }[]; questions: string[]; limitations: string[] };
export type AIReviewResult = { provider: 'openai'; model: string; configuration_revision: number; review: AIReview; usage: { input_tokens: number | null; output_tokens: number | null } };
export const DEFAULT_MODEL: string;
export const MODELS: readonly string[];
export const LOTS: readonly string[];
export const REVIEW_SCHEMA: Record<string, unknown>;
export class AIError extends Error { code: string; status: number; constructor(code: string, message: string, status?: number); }
export function selectedModel(value: unknown): string;
export function publicStatus(preferences: AIPreferences, environment: AIProviderEnvironment): AISettings;
export function validateSettingsPatch(input: unknown): { enabled?: boolean; model?: string };
export function technicalSummary(scene: unknown, levelId: string): Record<string, unknown>;
export function validateReview(value: unknown): AIReview;
export function reviewWithOpenAI(args: { input: unknown; environment: AIProviderEnvironment; getStatus: () => Promise<AISettings>; claimRequest?: () => Promise<void>; fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number }): Promise<AIReviewResult>;
