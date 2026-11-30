/**
 * Banque de memes video (#28), sans DOM : recherche dans le catalogue et file des
 * apercus (#46), partagees par l'editeur et les tests.
 */
import type { LibraryVideo } from '@livememes/shared';

/** Minuscules sans accents : "Reaction" trouve "reaction" et "réaction". */
export function normalize(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * Videos dont le titre ou les tags contiennent tous les mots de la recherche,
 * dans l'ordre du catalogue. Recherche vide : tout le catalogue.
 */
export function filterLibrary<T extends Pick<LibraryVideo, 'title' | 'tags'>>(videos: readonly T[], query: string): T[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...videos];
  return videos.filter((video) => {
    const haystack = normalize([video.title, ...video.tags].join(' '));
    return words.every((word) => haystack.includes(word));
  });
}

/** "chat_surpris-final (1).mp4" -> "chat surpris final" : un titre de depart a corriger. */
export function titleFromName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/\(\d+\)/g, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * File des apercus de la banque (#46) : au plus `limit` chargements a la fois.
 * La carte devenue visible le plus recemment passe en premier, et une carte
 * sortie de l'ecran avant son tour est retiree : en defilant vite, on ne
 * charge pas tout ce qu'on a survole.
 */
export class PreviewQueue {
  private readonly waiting: string[] = [];
  private running = 0;

  constructor(
    private readonly limit: number,
    private readonly load: (id: string) => Promise<void>,
  ) {}

  want(id: string): void {
    this.drop(id);
    this.waiting.push(id);
    this.pump();
  }

  drop(id: string): void {
    const index = this.waiting.indexOf(id);
    if (index >= 0) this.waiting.splice(index, 1);
  }

  clear(): void {
    this.waiting.length = 0;
  }

  get pending(): number {
    return this.waiting.length;
  }

  private pump(): void {
    while (this.running < this.limit && this.waiting.length > 0) {
      const id = this.waiting.pop()!;
      this.running++;
      void Promise.resolve()
        .then(() => this.load(id))
        .catch(() => {})
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }
}
