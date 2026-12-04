import MiniSearch from 'minisearch'
import { changeesSurPlace, type LigneChargee } from './base'
import type { Schema } from './schema'
import { DOSSIER_WIKI } from './wiki'

// Recherche globale (spec §11) : plein texte sur les titres, les champs texte et
// le corps de toutes les bases, et des pages du wiki (base `_wiki`, spec §22). Index en mémoire, tenu à jour ligne par ligne :
// seules les lignes dont le texte a changé sont réindexées.

type Document = { id: string; base: string; ligne: string; titre: string; texte: string; corps: string }

export type Resultat = {
  base: string
  ligne: string
  titre: string
  /** Passage qui contient un des mots cherchés, et les plages à surligner. */
  extrait: string
  surlignages: [number, number][]
  score: number
}

/** Minuscules sans accents, caractère par caractère : les positions restent celles du texte d'origine. */
function normaliser(texte: string): string {
  let sortie = ''
  for (const c of texte) {
    const simple = String.fromCodePoint(c.normalize('NFD').codePointAt(0)!).toLowerCase()
    // Une lettre qui change de longueur (émoji, ligature) reste telle quelle.
    sortie += simple.length === c.length ? simple : c
  }
  return sortie
}

const RAYON_EXTRAIT = 50

export class IndexRecherche {
  private readonly index = new MiniSearch<Document>({
    fields: ['titre', 'texte', 'corps'],
    storeFields: ['base', 'ligne', 'titre'],
    processTerm: (t) => normaliser(t),
    searchOptions: { boost: { titre: 3, texte: 1.5 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' },
  })
  private readonly documents = new Map<string, Document>()

  /** Par base, à la dernière synchronisation : ses lignes, son schéma et les documents qu'elle a donnés. */
  private readonly parBase = new Map<string, { lignes: readonly LigneChargee[]; schema: Schema; ids: Set<string> }>()

  /**
   * Aligne l'index sur l'état des bases : ajouts, modifications et
   * suppressions. Une base dont les lignes (même tableau) et le schéma n'ont
   * pas changé depuis le dernier appel n'est pas parcourue.
   */
  synchroniser(bases: Iterable<{ schema: Schema; lignes: readonly LigneChargee[] }>): void {
    const vues = new Set<string>()
    for (const { schema, lignes } of bases) {
      vues.add(schema.id)
      const avant = this.parBase.get(schema.id)
      if (avant && avant.lignes === lignes && avant.schema === schema) continue
      // Une page du wiki (spec §22) : son titre et son corps seulement, jamais l'id de son parent.
      const champsTexte = schema.id === DOSSIER_WIKI ? [] : schema.colonnes.filter((c) => (c.type === 'text' || c.type === 'url') && c.cle !== schema.champTitre)
      // Mêmes lignes aux mêmes places, sans doublon : seules les lignes changées sont relues.
      const surPlace = avant && avant.schema === schema && avant.ids.size === lignes.length ? changeesSurPlace(avant.lignes, lignes) : null
      const ids = surPlace ? avant!.ids : new Set<string>()
      for (const l of surPlace ? surPlace.map((c) => c.apres) : lignes) {
        const id = `${schema.id}/${l.id}`
        if (!surPlace) {
          if (ids.has(id)) continue // id en double : la première ligne l'emporte, comme partout
          ids.add(id)
        }
        const lire = (cle: string) => {
          const c = l.cellules[cle]
          return c?.etat === 'ok' && typeof c.valeur === 'string' ? c.valeur : ''
        }
        const doc: Document = {
          id,
          base: schema.id,
          ligne: l.id,
          titre: lire(schema.champTitre),
          texte: champsTexte.map((c) => lire(c.cle)).filter(Boolean).join(' · '),
          corps: l.corps,
        }
        const existant = this.documents.get(id)
        if (existant && existant.titre === doc.titre && existant.texte === doc.texte && existant.corps === doc.corps) continue
        if (existant) this.index.discard(id)
        this.index.add(doc)
        this.documents.set(id, doc)
      }
      for (const id of avant?.ids ?? []) if (!ids.has(id)) this.retirer(id)
      this.parBase.set(schema.id, { lignes, schema, ids })
    }
    for (const [base, { ids }] of this.parBase) if (!vues.has(base)) {
      for (const id of ids) this.retirer(id)
      this.parBase.delete(base)
    }
  }

  private retirer(id: string) {
    if (!this.documents.has(id)) return
    this.index.discard(id)
    this.documents.delete(id)
  }

  chercher(requete: string, limite = 50): Resultat[] {
    if (requete.trim() === '') return []
    return this.index
      .search(requete)
      .slice(0, limite)
      .map((r) => {
        const doc = this.documents.get(String(r.id))!
        return { base: doc.base, ligne: doc.ligne, titre: doc.titre, score: r.score, ...extrait(doc, r.terms) }
      })
  }

  /**
   * Lignes qui partagent au moins un mot avec un texte libre (une demande à
   * l'assistant, pas une recherche) : mots courts ignorés, meilleurs scores
   * d'abord. Jamais une page du wiki : l'assistant y a ses propres outils.
   */
  candidats(texte: string, limite = 20): { base: string; ligne: string }[] {
    const mots = texte.split(/[^\p{L}\p{N}]+/u).filter((m) => m.length >= 3)
    if (mots.length === 0) return []
    return this.index
      .search(mots.join(' '), { combineWith: 'OR', filter: (r) => r.base !== DOSSIER_WIKI })
      .slice(0, limite)
      .map((r) => {
        const doc = this.documents.get(String(r.id))!
        return { base: doc.base, ligne: doc.ligne }
      })
  }
}

/**
 * Le corps tel qu'on le lit, pour un extrait : sans marques de titre, de liste,
 * de case, de citation ni d'emphase ; un lien garde son texte, un lien vers une
 * ligne son titre (`[[chemin--id|Titre]]`) ; les lignes se suivent sur une seule.
 */
export function texteSansMarques(corps: string): string {
  return corps
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
        .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1')
        .replace(/\[\[([^\]]*)\]\]/g, '$1')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|~~|`)/g, '')
        .replace(/(^|[^\p{L}\p{N}_*])[*_]([^*_\s][^*_]*?)[*_](?![\p{L}\p{N}_])/gu, '$1$2')
        .trim(),
    )
    .filter((l) => l !== '' && !/^(-{3,}|\*{3,}|_{3,}|\|?[\s:-]+\|[\s|:-]*)$/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
}

/** Premier passage (titre exclu : il est déjà affiché) où apparaît un des termes trouvés. */
function extrait(doc: Document, termes: string[]): { extrait: string; surlignages: [number, number][] } {
  for (const source of [doc.texte, texteSansMarques(doc.corps)]) {
    const n = normaliser(source)
    const positions = termes.flatMap((t) => {
      const i = n.indexOf(t)
      return i >= 0 ? [[i, i + t.length] as [number, number]] : []
    })
    if (positions.length === 0) continue
    const premier = Math.min(...positions.map(([d]) => d))
    const debut = Math.max(0, premier - RAYON_EXTRAIT)
    const fin = Math.min(source.length, premier + RAYON_EXTRAIT * 2)
    const prefixe = debut > 0 ? '…' : ''
    const texte = `${prefixe}${source.slice(debut, fin).trim()}${fin < source.length ? '…' : ''}`
    const decalage = prefixe.length - debut - (source.slice(debut, fin).length - source.slice(debut, fin).trimStart().length)
    const surlignages = positions
      .filter(([d, f]) => d >= debut && f <= fin)
      .map(([d, f]): [number, number] => [d + decalage, f + decalage])
      .sort((a, b) => a[0] - b[0])
    return { extrait: texte, surlignages }
  }
  return { extrait: '', surlignages: [] }
}
