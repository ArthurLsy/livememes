import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * Recopie `source` dans `target`, qui finit identique : ce qui n'existe plus
 * dans `source` est efface. Sur place, fichier par fichier : le navigateur lit
 * ce dossier a son demarrage, il ne doit jamais le trouver absent.
 */
export async function mirrorFolder(source: string, target: string): Promise<void> {
  const wanted = new Map((await fsp.readdir(source, { withFileTypes: true })).map((entry) => [entry.name, entry]));
  await fsp.mkdir(target, { recursive: true });

  for (const entry of await fsp.readdir(target, { withFileTypes: true })) {
    const match = wanted.get(entry.name);
    const same = match && match.isDirectory() === entry.isDirectory() && match.isFile() === entry.isFile();
    if (!same) await fsp.rm(path.join(target, entry.name), { recursive: true, force: true });
  }

  for (const entry of wanted.values()) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) await mirrorFolder(from, to);
    else if (entry.isFile()) {
      const data = await fsp.readFile(from);
      const current = await fsp.readFile(to).catch(() => null);
      if (!current?.equals(data)) await fsp.writeFile(to, data);
    }
  }
}
