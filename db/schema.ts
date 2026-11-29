import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// No provider credentials or architectural files are stored in these tables.
export const aiPreferences = sqliteTable('ai_preferences', {
  userId: text('user_id').primaryKey(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  model: text('model').notNull().default('gpt-6.2-sol'),
  revision: integer('revision').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});

// Fixed-window per-user allowance, claimed atomically before a provider call.
export const aiRequestLimits = sqliteTable('ai_request_limits', {
  userId: text('user_id').primaryKey(),
  minute: integer('minute').notNull(),
  requests: integer('requests').notNull().default(0),
});

export const studioProjects = sqliteTable('studio_projects', {
  userId: text('user_id').notNull(),
  projectId: text('project_id').notNull(),
  name: text('name').notNull(),
  scene: text('scene').notNull(),
  revision: integer('revision').notNull().default(1),
  updatedAt: text('updated_at').notNull(),
}, table => [primaryKey({columns:[table.userId,table.projectId]})]);
