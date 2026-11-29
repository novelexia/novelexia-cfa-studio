import catalog from '../backend/skills/catalog.json';

export const planSkills = catalog;
export const drawingSkills = planSkills.filter(skill => skill.kind === 'drawing');

export function knownProfile(value: unknown): boolean {
  return value === 'auto' || value === 'general' || drawingSkills.some(skill => skill.id === value);
}

export function suggestedProfile(filename = '') {
  const words = new Set(filename.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/g));
  const matches = drawingSkills.filter(skill => skill.filename_words?.some(word => words.has(word)));
  return matches.length === 1 ? matches[0] : undefined;
}
