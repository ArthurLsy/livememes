import fsp from 'node:fs/promises';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { config } from '../config.ts';
import * as hub from '../realtime/hub.ts';
import { db } from '../store/db.ts';

/** Sante du processus (#54) : une mesure par minute, gardee 30 jours. */

export const SAMPLE_MS = 60_000;
const LAG_RESOLUTION_MS = 10;

let requests = 0;
let errors = 0;

/** Compte une requete HTTP terminee (hors /health et /admin, voir http/app.ts). */
export function countRequest(status: number): void {
  requests++;
  if (status >= 500) errors++;
}

export interface Sample {
  at: number;
  /** Pourcentage d'un coeur. */
  cpu: number;
  rss: number;
  /** Retard de la boucle d'evenements (p99), en ms. */
  lag: number;
  ping: number | null;
  users: number;
  screens: number;
  requests: number;
  errors: number;
}

export function saveSample(sample: Sample): void {
  db.prepare(
    `INSERT OR REPLACE INTO samples (at, cpu, rss, lag, ping, users, screens, requests, errors)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    sample.at, sample.cpu, sample.rss, sample.lag, sample.ping,
    sample.users, sample.screens, sample.requests, sample.errors,
  );
}

export function startSampling(ping: () => number | null): void {
  const delay = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
  delay.enable();
  let cpuBefore = process.cpuUsage();
  let before = performance.now();

  setInterval(() => {
    const now = performance.now();
    const cpu = process.cpuUsage(cpuBefore);
    const { users, screens } = hub.totals();
    // Le minuteur de mesure compte son propre intervalle : on le retire.
    const lag = Math.max(0, delay.percentile(99) / 1e6 - LAG_RESOLUTION_MS);
    try {
      saveSample({
        at: Date.now(),
        cpu: ((cpu.user + cpu.system) / 1000 / (now - before)) * 100,
        rss: process.memoryUsage.rss(),
        lag: Number.isFinite(lag) ? lag : 0,
        ping: ping(),
        users,
        screens,
        requests,
        errors,
      });
    } catch (error) {
      console.error('[stats] mesure non enregistree', error);
    }
    delay.reset();
    cpuBefore = process.cpuUsage();
    before = now;
    requests = 0;
    errors = 0;
  }, SAMPLE_MS).unref();
}

/**
 * Mesures regroupees en tranches pour le graphique. Une tranche garde la pire
 * latence, pas la moyenne : un pic doit rester visible sur 30 jours.
 */
export function history(since: number, bucketMs: number): unknown[] {
  return db
    .prepare(
      `SELECT at / CAST(?1 AS INTEGER) * CAST(?1 AS INTEGER) AS at, AVG(cpu) AS cpu, MAX(rss) AS rss, MAX(lag) AS lag, MAX(ping) AS ping,
              MAX(users) AS users, MAX(screens) AS screens, SUM(requests) AS requests, SUM(errors) AS errors
       FROM samples WHERE at >= ?2 GROUP BY 1 ORDER BY 1`,
    )
    .all(bucketMs, since);
}

async function folderBytes(dir: string): Promise<number> {
  let total = 0;
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    total += await fsp.stat(path.join(dir, entry.name)).then((stat) => stat.size, () => 0);
  }
  return total;
}

/** Place occupee par LiveMemes et place restante sur le disque des donnees. */
export async function disk() {
  const [database, media, library, volume] = await Promise.all([
    folderBytes(config.dataDir),
    folderBytes(path.join(config.dataDir, 'media')),
    folderBytes(config.library.dir),
    fsp.statfs(config.dataDir).catch(() => null),
  ]);
  return {
    database,
    media,
    library,
    free: volume ? volume.bavail * volume.bsize : null,
    total: volume ? volume.blocks * volume.bsize : null,
  };
}
