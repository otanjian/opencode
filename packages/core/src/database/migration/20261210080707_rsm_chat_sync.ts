import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210080707_rsm_chat_sync",
  statements: [
    `
        CREATE TABLE \`sync_session\` (
          \`session_id\` text PRIMARY KEY,
          \`revision\` integer NOT NULL,
          \`acked_revision\` integer DEFAULT 0 NOT NULL,
          \`deleted\` integer DEFAULT false NOT NULL,
          \`data\` text NOT NULL
        );
      `,
    `
        CREATE TABLE \`sync_source\` (
          \`id\` integer PRIMARY KEY,
          \`source_id\` text NOT NULL,
          \`identity\` text NOT NULL
        );
      `,
  ],
}

export default migration
