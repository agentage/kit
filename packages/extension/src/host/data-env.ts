export const DATA_ENV = { url: 'AGENTAGE_DATA_URL', keyFile: 'AGENTAGE_DATA_KEY_FILE' } as const;

// ctx.db() of a container on a local stack (caller-databases.ts); `up --docker` sets them, the cloud never.
export const LOCAL_DB_ENV = {
  dir: 'AGENTAGE_LOCAL_DB_DIR',
  // PGlite is one process on one folder: on a stack of one container per part, one part alone serves postgres.
  postgres: 'AGENTAGE_LOCAL_DB_POSTGRES',
} as const;
