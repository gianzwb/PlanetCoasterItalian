import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export interface Migration { name: string; sql: string }
export async function loadMigrations(kind: 'sqlite' | 'postgres'): Promise<Migration[]> {
  const dir = new URL(`../../migrations/${kind}/`, import.meta.url);
  const names = (await readdir(fileURLToPath(dir))).filter((f) => f.endsWith('.sql')).sort();
  return Promise.all(names.map(async (name) => ({ name, sql: await readFile(new URL(name, dir), 'utf8') })));
}
