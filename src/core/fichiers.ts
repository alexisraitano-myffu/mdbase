// Interface d'accès aux fichiers (spec §12). Seul point de contact du cœur avec
// le stockage : le cœur ne connaît que cette interface, jamais son implémentation.
//
// Les chemins sont relatifs à la racine de l'espace, séparés par « / ».
// La racine elle-même s'écrit "".

export type Entree = { nom: string; type: 'fichier' | 'dossier' }

export interface AdaptateurFichiers {
  /** Entrées directes d'un dossier. Lève FichierIntrouvable si le dossier n'existe pas. */
  lister(dossier: string): Promise<Entree[]>
  lire(chemin: string): Promise<string>
  /** Écrit le fichier en entier, crée les dossiers parents au besoin. */
  ecrire(chemin: string, contenu: string): Promise<void>
  /** Renomme ou déplace un fichier. */
  renommer(ancien: string, nouveau: string): Promise<void>
  /** Supprime un fichier, ou un dossier vide. */
  supprimer(chemin: string): Promise<void>
  /** Date de dernière modification, en millisecondes depuis l'epoch. */
  dateModification(chemin: string): Promise<number>
}

export class FichierIntrouvable extends Error {
  readonly chemin: string
  constructor(chemin: string) {
    super(`Introuvable : ${chemin === '' ? '(racine)' : chemin}`)
    this.name = 'FichierIntrouvable'
    this.chemin = chemin
  }
}

export function segments(chemin: string): string[] {
  return chemin.split('/').filter((s) => s !== '')
}

export function joindre(...parties: string[]): string {
  return parties.flatMap(segments).join('/')
}

export function parent(chemin: string): string {
  return segments(chemin).slice(0, -1).join('/')
}

export function nomDe(chemin: string): string {
  return segments(chemin).at(-1) ?? ''
}

/** Lectures menées de front : assez pour masquer l'attente du disque (ou de la synchro), sans saturer l'adaptateur. */
export const LECTURES_EN_PARALLELE = 16

/**
 * Applique `f` à chaque élément, `n` à la fois au plus, et rend les résultats
 * dans l'ordre des éléments (pas dans l'ordre d'arrivée). Une erreur arrête tout.
 */
export async function enParallele<T, R>(elements: readonly T[], f: (e: T) => Promise<R>, n = LECTURES_EN_PARALLELE): Promise<R[]> {
  const resultats = new Array<R>(elements.length)
  let suivant = 0
  const travailleur = async () => {
    while (suivant < elements.length) {
      const i = suivant++
      resultats[i] = await f(elements[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, elements.length) }, travailleur))
  return resultats
}
