/**
 * Compare les slash commands definies dans le code a celles deja enregistrees
 * chez Discord, pour ne refaire l'enregistrement (`PUT`) que si elles different.
 *
 * Pourquoi : Discord plafonne la creation de commandes a 200/jour. Un `PUT` a
 * chaque demarrage d'un conteneur qui redemarre en boucle epuiserait ce quota ;
 * la lecture (`GET`) ne compte pas. Module pur, sans discord.js, pour etre teste.
 */

type Json = unknown;

/**
 * Discord omet certains champs quand ils valent leur valeur par defaut
 * (`required: false`, liste vide...), et en ajoute d'autres (id, version...).
 * Seuls les champs presents cote local sont donc compares, et ces valeurs
 * "vides" equivalent a un champ absent.
 */
function isEmpty(value: Json): boolean {
  return value === undefined || value === null || value === false || (Array.isArray(value) && value.length === 0);
}

/** Vrai si `local` est inclus dans `remote` (memes valeurs pour chaque champ defini en local). */
function matches(local: Json, remote: Json): boolean {
  if (isEmpty(local)) return isEmpty(remote);
  if (Array.isArray(local)) {
    if (!Array.isArray(remote) || remote.length !== local.length) return false;
    return local.every((item, index) => matches(item, remote[index]));
  }
  if (typeof local === 'object') {
    if (typeof remote !== 'object' || remote === null || Array.isArray(remote)) return false;
    const remoteRecord = remote as Record<string, Json>;
    return Object.entries(local as Record<string, Json>).every(([key, value]) => matches(value, remoteRecord[key]));
  }
  return local === remote;
}

/** Nom d'une commande, ou null si l'entree n'en a pas. */
function nameOf(command: Json): string | null {
  if (typeof command !== 'object' || command === null) return null;
  const name = (command as { name?: unknown }).name;
  return typeof name === 'string' ? name : null;
}

/**
 * Vrai si les commandes enregistrees chez Discord ne correspondent plus a
 * celles du code : commande ajoutee, retiree ou modifiee.
 */
export function commandsNeedSync(local: readonly Json[], remote: readonly Json[]): boolean {
  if (local.length !== remote.length) return true;
  const remoteByName = new Map(remote.map((command) => [nameOf(command), command]));
  return local.some((command) => {
    const name = nameOf(command);
    return name === null || !remoteByName.has(name) || !matches(command, remoteByName.get(name));
  });
}
