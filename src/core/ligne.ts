import { Document, isMap, isScalar, isSeq, parseDocument, type Pair, type YAMLMap } from 'yaml'
import { CLE_CREE, CLE_ID, CLE_MODIFIE, colonne, estObjet, estSaisie, type Schema } from './schema'
import { decoder, encoder, type Cellule, type Valeur } from './valeurs'

// Fichier d'une ligne (spec §3) : frontmatter YAML + corps Markdown.
// L'app écrit strictement mais lit avec tolérance (spec §4), et la réécriture
// passe par l'API Document de `yaml` pour préserver le formatage, commentaires compris.

export type Ligne = {
  id: string
  chemin: string
  /** Colonnes saisies présentes dans le fichier. Une clé absente = champ vide. */
  cellules: Record<string, Cellule>
  /** Clés hors schéma (ou de colonnes calculées), conservées à la réécriture. */
  inconnus: string[]
  corps: string
  /** Texte complet lu, base de toute réécriture. */
  source: string
  /** `_cree` et `_modifie` (spec §3), `AAAA-MM-JJTHH:mm` ; absents d'une ligne écrite hors de l'app. */
  cree?: string
  modifie?: string
}

export type LectureLigne = { ok: true; ligne: Ligne } | { ok: false; raison: string }

/** Modifications à appliquer : `undefined` vide le champ. */
export type Modifications = Record<string, Valeur | undefined>

export class ErreurEcriture extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ErreurEcriture'
  }
}

const OPTIONS_SORTIE = { lineWidth: 0, flowCollectionPadding: false } as const
const FRONTMATTER = /^---\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/

type Decoupage = { frontmatter: string; corps: string; crlf: boolean }

function decouper(texte: string): Decoupage | null {
  texte = texte.replace(/^\uFEFF/, '') // BOM ajouté par certains éditeurs Windows
  const m = FRONTMATTER.exec(texte)
  if (!m) return null
  return { frontmatter: m[1] ?? '', corps: texte.slice(m[0].length), crlf: texte.includes('\r\n') }
}

export function lireLigne(chemin: string, texte: string, schema: Schema): LectureLigne {
  const d = decouper(texte)
  if (!d) return { ok: false, raison: 'pas de frontmatter' }
  let donnees: unknown = lireFrontmatterSimple(d.frontmatter)
  if (donnees === null || Object.keys(donnees as object).length === 0) {
    const doc = parseDocument(d.frontmatter)
    if (doc.errors.length > 0) return { ok: false, raison: `frontmatter illisible : ${doc.errors[0]!.message}` }
    donnees = doc.toJS()
  }
  if (!estObjet(donnees)) return { ok: false, raison: 'frontmatter vide ou mal formé' }

  const id = donnees[CLE_ID]
  if ((typeof id !== 'string' && typeof id !== 'number') || String(id) === '') {
    return { ok: false, raison: 'pas d’id' }
  }

  const cellules: Record<string, Cellule> = {}
  const inconnus: string[] = []
  const horodatage = (brut: unknown) => (typeof brut === 'string' && /^\d{4}-\d{2}-\d{2}/.test(brut) ? brut : undefined)
  const cree = horodatage(donnees[CLE_CREE])
  const modifie = horodatage(donnees[CLE_MODIFIE])
  for (const [cle, brut] of Object.entries(donnees)) {
    if (cle === CLE_ID || cle === CLE_CREE || cle === CLE_MODIFIE) continue
    const c = colonne(schema, cle)
    if (!c || !estSaisie(c)) inconnus.push(cle)
    else if (brut !== null) cellules[cle] = decoder(c, brut)
  }
  return { ok: true, ligne: { id: String(id), chemin, cellules, inconnus, corps: d.corps, source: texte, ...(cree && { cree }), ...(modifie && { modifie }) } }
}

/**
 * Applique des modifications au texte d'une ligne, en ne touchant qu'aux clés
 * modifiées. Refuse d'écrire une colonne calculée (invariant 1).
 *
 * Limite connue : `yaml` normalise l'espacement du reste du frontmatter (espaces
 * avant un commentaire). Valeurs, commentaires, ordre et style de citation sont
 * conservés. Sans modification, le texte est rendu tel quel.
 *
 * @param corps nouveau corps ; omis, le corps existant est gardé à l'identique.
 * @param horodatage date et heure écrites dans `_modifie` (spec §3) ; omis, la clé n'est pas touchée.
 */
export function reecrireLigne(source: string, schema: Schema, modifs: Modifications, corps?: string, horodatage?: string): string {
  const d = decouper(source)
  if (!d) throw new ErreurEcriture('Fichier sans frontmatter : réécriture refusée')
  if (Object.keys(modifs).length === 0 && corps === undefined) return source
  const doc = parseDocument(d.frontmatter)
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    throw new ErreurEcriture('Frontmatter illisible : réécriture refusée pour ne rien perdre')
  }
  appliquer(doc, doc.contents, schema, modifs)
  if (horodatage) doc.set(CLE_MODIFIE, horodatage)
  return assembler(doc, corps ?? d.corps, d.crlf)
}

/**
 * Donne un nouvel identifiant à une ligne (copie d'un fichier qu'on garde comme
 * ligne distincte) : seule la valeur de `id` change, le reste est préservé.
 */
export function changerIdentifiant(source: string, id: string): string {
  const d = decouper(source)
  if (!d) throw new ErreurEcriture('Fichier sans frontmatter : réécriture refusée')
  const doc = parseDocument(d.frontmatter)
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    throw new ErreurEcriture('Frontmatter illisible : réécriture refusée pour ne rien perdre')
  }
  doc.set(CLE_ID, id)
  return assembler(doc, d.corps, d.crlf)
}

/** Texte d'une nouvelle ligne, clés dans l'ordre du schéma (spec §3), puis `_cree` si `horodatage` est donné. */
export function creerLigne(schema: Schema, id: string, valeurs: Modifications = {}, corps = '', horodatage?: string): string {
  const doc = new Document({ [CLE_ID]: id })
  appliquer(doc, doc.contents as YAMLMap, schema, valeurs)
  if (horodatage) (doc.contents as YAMLMap).set(CLE_CREE, horodatage)
  return assembler(doc, corps, false)
}

function appliquer(doc: Document, carte: YAMLMap, schema: Schema, modifs: Modifications) {
  for (const [cle, valeur] of Object.entries(modifs)) {
    const c = colonne(schema, cle)
    if (!c) throw new ErreurEcriture(`Colonne inconnue : ${cle}`)
    if (!estSaisie(c)) throw new ErreurEcriture(`Colonne calculée, jamais écrite : ${cle}`)

    const encodee = encoder(c, valeur)
    const index = carte.items.findIndex((p) => cleDe(p) === cle)
    if (encodee === undefined) {
      if (index >= 0) carte.items.splice(index, 1)
      continue
    }
    const noeud = doc.createNode(encodee, { flow: true })
    if (index >= 0) {
      const paire = carte.items[index]!
      // Garde le commentaire de fin de ligne et le style de liste existants.
      if (isScalar(paire.value) && isScalar(noeud)) noeud.comment = paire.value.comment
      if (isSeq(paire.value) && isSeq(noeud)) noeud.flow = paire.value.flow ?? false
      paire.value = noeud
    } else {
      carte.items.splice(positionInsertion(carte, schema, cle), 0, doc.createPair(cle, noeud))
    }
  }
}

/** Avant la première clé du schéma qui doit venir après, sinon en fin. */
function positionInsertion(carte: YAMLMap, schema: Schema, cle: string): number {
  const rang = (k: string) => schema.colonnes.findIndex((c) => c.cle === k)
  const cible = rang(cle)
  const apres = carte.items.findIndex((p) => {
    const k = cleDe(p)
    // `_cree` et `_modifie` restent en fin de frontmatter.
    return k !== CLE_ID && (k === CLE_CREE || k === CLE_MODIFIE || rang(k) > cible)
  })
  return apres >= 0 ? apres : carte.items.length
}

function cleDe(p: Pair): string {
  return isScalar(p.key) ? String(p.key.value) : String(p.key)
}

function assembler(doc: Document, corps: string, crlf: boolean): string {
  let frontmatter = doc.toString(OPTIONS_SORTIE)
  if (crlf) frontmatter = frontmatter.replace(/\r?\n/g, '\r\n')
  const fin = crlf ? '\r\n' : '\n'
  return `---${fin}${frontmatter}---${fin}${corps}`
}

// ── Lecture rapide du frontmatter ──────────────────────────────────
//
// L'analyse complète par `yaml` coûte cher à l'ouverture d'un gros espace.
// Le frontmatter que l'app écrit est presque toujours une suite de
// `clé: valeur` simples ; on le lit alors directement. Au moindre doute
// (commentaire, guillemets avec échappements, nombre écrit autrement,
// indentation, ancre, bloc…), on rend `null` et `yaml` lit le fichier :
// le résultat est toujours celui de `yaml` (vérifié par un test au hasard).

const CLE_SIMPLE = /^[A-Za-z_][A-Za-z0-9_]*$/
/** Mots que YAML (schéma « core ») lit comme nul ou booléen : jamais lus ici comme clé. */
const MOTS_RESERVES = new Set(['null', 'Null', 'NULL', 'true', 'True', 'TRUE', 'false', 'False', 'FALSE', '__proto__'])
const NOMBRE_SIMPLE = /^-?(0|[1-9]\d*)(\.\d+)?$/
/** Tout ce que le schéma « core » lirait comme un nombre (entier, décimal, octal, hexadécimal, infini, NaN). */
const NOMBRE_YAML = /^(?:[-+]?(?:\.\d+|\d+(?:\.\d*)?)(?:[eE][-+]?\d+)?|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/
const INDICATEURS = new Set(['?', ':', ',', '[', ']', '{', '}', '#', '&', '*', '!', '|', '>', "'", '"', '%', '@', '`'])

/** Valeur d'un scalaire ; `undefined` si on ne sait pas la lire à coup sûr. */
function scalaire(s: string, dansListe: boolean): unknown {
  if (s === '' || s === '~' || s === 'null' || s === 'Null' || s === 'NULL') return null
  if (s === 'true' || s === 'True' || s === 'TRUE') return true
  if (s === 'false' || s === 'False' || s === 'FALSE') return false
  if (s[0] === "'") {
    if (dansListe || !/^'(?:[^']|'')*'$/.test(s)) return undefined
    return s.slice(1, -1).replace(/''/g, "'")
  }
  if (s[0] === '"') return !dansListe && /^"[^"\\]*"$/.test(s) ? s.slice(1, -1) : undefined
  if (INDICATEURS.has(s[0]!) || (s[0] === '-' && (s.length === 1 || s[1] === ' '))) return undefined
  if (s.includes(': ') || s.includes(' #') || s.endsWith(':') || s.includes('\t')) return undefined
  if (dansListe && /[[\]{},]/.test(s)) return undefined
  if (NOMBRE_SIMPLE.test(s)) return Number(s)
  if (NOMBRE_YAML.test(s)) return undefined
  return s
}

/**
 * Le frontmatter lu sans `yaml` quand il est simple : `clé: scalaire`,
 * `clé: [a, b]` ou une clé suivie d'une liste en `- élément`. `null` sinon.
 */
export function lireFrontmatterSimple(texte: string): Record<string, unknown> | null {
  if (texte.includes('\r')) return null
  const lignes = texte.split('\n')
  if (lignes.at(-1) === '') lignes.pop()
  const r: Record<string, unknown> = {}
  for (let i = 0; i < lignes.length; i++) {
    const ligne = lignes[i]!
    const deuxPoints = ligne.indexOf(':')
    if (deuxPoints <= 0) return null
    const cle = ligne.slice(0, deuxPoints)
    if (!CLE_SIMPLE.test(cle) || MOTS_RESERVES.has(cle) || Object.hasOwn(r, cle)) return null
    const reste = ligne.slice(deuxPoints + 1)
    if (reste !== '' && reste[0] !== ' ') return null
    const s = reste.trim()
    if (s === '') {
      // Liste en `- élément` sur les lignes suivantes, toutes à la même indentation.
      const liste: unknown[] = []
      let indentation: string | null = null
      while (i + 1 < lignes.length) {
        const m = /^( *)- (.*)$/.exec(lignes[i + 1]!)
        if (!m) break
        if (indentation === null) indentation = m[1]!
        else if (m[1] !== indentation) return null
        const v = scalaire(m[2]!.trim(), false)
        if (v === undefined || m[2]!.trim() === '') return null
        liste.push(v)
        i++
      }
      if (i + 1 < lignes.length && /^[ -]/.test(lignes[i + 1]!)) return null
      r[cle] = indentation === null ? null : liste
      continue
    }
    if (s[0] === '[') {
      if (!s.endsWith(']') || s.includes('#')) return null
      const interieur = s.slice(1, -1).trim()
      if (interieur === '') {
        r[cle] = []
        continue
      }
      const elements = interieur.split(',').map((x) => x.trim())
      const valeurs: unknown[] = []
      for (const e of elements) {
        if (e === '') return null
        const v = scalaire(e, true)
        if (v === undefined) return null
        valeurs.push(v)
      }
      r[cle] = valeurs
      continue
    }
    const v = scalaire(s, false)
    if (v === undefined) return null
    r[cle] = v
  }
  return r
}
