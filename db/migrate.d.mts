import type pg from "pg";
export const MIGRATIONS: { id: string }[];
export function migrate(client: pg.Client, opts?: { demoSeed?: boolean; log?: (m: string) => void }): Promise<void>;
