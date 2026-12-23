import { Document, isMap, isScalar, isSeq, parseDocument, type YAMLMap, type YAMLSeq } from 'yaml'
import type { Colonne, Option, Source } from './schema'

// Réécriture de `_schema.yaml` par l'API Document de `yaml` : seule la partie
// concernée change, commentaires et mise en forme du reste sont conservés.

export type OperationSchema =
  | { type: 'ajouter_colonne'; colonne: Colonne }
  | { type: 'renommer_colonne'; cle: string; nom: string }
  | { type: 'deplacer_colonne'; cle: string; index: number }
  | { type: 'supprimer_colonne'; cle: string }
  | { type: 'champ_titre'; cle: string }
  | { type: 'ajouter_option'; cle: string; option: Option }
  /** Options remises dans l'ordre de `labels` ; celles qu'il ne cite pas suivent, dans leur ordre. */
  | { type: 'ordonner_options'; cle: string; labels: string[] }
  /** Couleur d'une option existante (une des couleurs nommées de l'espace). */
  | { type: 'couleur_option'; cle: string; label: string; couleur: string }
  /** Retire une option (les lignes qui l'ont sont réécrites à part). */
  | { type: 'retirer_option'; cle: string; label: string }
  /** Change le libellé d'une option, à sa place et avec sa couleur (les lignes qui l'ont sont réécrites à part). */
  | { type: 'renommer_option'; cle: string; label: string; nouveau: string }
  | { type: 'renommer_base'; nom: string }
  /** Icône et couleur de la base : une valeur la pose, `null` la retire, absente ne change rien. */
  | { type: 'apparence_base'; icone?: string | null; couleur?: string | null }
  /** Réglages d'une source externe (§16) ; `null` la retire. */
  | { type: 'source'; source: Source | null }
  /** Ordre des onglets de vues ; une liste vide retire la clé. */
  | { type: 'ordre_vues'; ids: string[] }
  /** Remplace des propriétés d'une colonne (config d'un rollup…) ; `undefined` retire la propriété. */
  | { type: 'modifier_colonne'; cle: string; proprietes: Record<string, unknown> }
  /** Une relation devient une colonne texte (sa base cible est supprimée, spec §5). */
  /** Passe une colonne en choix (unique ou multiple) ; `options` : à écrire, absentes si la colonne les a déjà. */
  | { type: 'type_choix'; cle: string; vers: 'select' | 'multiselect'; options?: Option[] }
  | { type: 'relation_en_texte'; cle: string }

export class ErreurSchema extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ErreurSchema'
  }
}

// Espaces dans les accolades : style des exemples de la spec (`{ label: À faire, couleur: gris }`).
export const OPTIONS_SORTIE_CONFIG = { lineWidth: 0, flowCollectionPadding: true } as const

/** Texte du schéma d'une nouvelle base : une seule colonne, le titre. */
export function nouveauSchema(id: string, nom: string): string {
  const doc = new Document({
    version: 1,
    id,
    nom,
    champ_titre: 'titre',
    colonnes: [{ cle: 'titre', nom: 'Titre', type: 'text' }],
  })
  return doc.toString(OPTIONS_SORTIE_CONFIG)
}

/** Schéma d'une copie de base : même texte, autre identifiant et autre nom. */
export function copierSchema(texte: string, id: string, nom: string): string {
  const doc = parseDocument(texte)
  if (doc.errors.length > 0 || !isMap(doc.contents)) throw new ErreurSchema('_schema.yaml illisible : copie refusée')
  doc.set('id', id)
  doc.set('nom', nom)
  return doc.toString(OPTIONS_SORTIE_CONFIG)
}

export function modifierSchema(texte: string, op: OperationSchema): string {
  const doc = parseDocument(texte)
  if (doc.errors.length > 0 || !isMap(doc.contents)) throw new ErreurSchema('_schema.yaml illisible : modification refusée')

  switch (op.type) {
    case 'renommer_base':
      doc.set('nom', op.nom)
      break
    case 'apparence_base': {
      // Rangées après `nom` (puis `id`), là où on les cherche en ouvrant le fichier.
      const racine = doc.contents as YAMLMap
      for (const cle of ['icone', 'couleur'] as const) {
        const v = op[cle]
        if (v === undefined) continue
        if (v === null) {
          doc.delete(cle)
          continue
        }
        if (doc.has(cle)) {
          doc.set(cle, v)
          continue
        }
        const apres = ['couleur', 'icone', 'nom', 'id'].map((k) => racine.items.findIndex((p) => isScalar(p.key) && p.key.value === k)).find((i) => i >= 0)
        racine.items.splice(apres === undefined ? racine.items.length : apres + 1, 0, doc.createPair(cle, v))
      }
      break
    }
    case 'source': {
      if (op.source === null) {
        doc.delete('source')
        break
      }
      const { type, site, projets, jql, historique, temps } = op.source
      const noeud = doc.createNode({ type, site, projets, ...(jql && { jql }), ...(historique && { historique }), ...(temps && { temps }) }) as YAMLMap
      const p = noeud.get('projets', true)
      if (isSeq(p)) p.flow = true
      doc.set('source', noeud)
      break
    }
    case 'champ_titre':
      doc.set('champ_titre', op.cle)
      break
    case 'ordre_vues':
      if (op.ids.length === 0) doc.delete('vues')
      else doc.set('vues', doc.createNode(op.ids, { flow: true }))
      break
    case 'ajouter_colonne': {
      const { cle, nom, type, ...reste } = op.colonne
      const noeud = doc.createNode({ cle, nom, type, ...reste }) as YAMLMap
      const options = noeud.get('options')
      if (isSeq(options)) for (const o of options.items) if (isMap(o)) o.flow = true
      const seq = colonnes(doc)
      // Une liste vidée s'écrit `[]` : sans ça, les colonnes ajoutées ensuite resteraient toutes sur une ligne.
      if (seq.items.length === 0) seq.flow = false
      seq.items.push(noeud)
      break
    }
    case 'renommer_colonne':
      trouverColonne(doc, op.cle).set('nom', op.nom)
      break
    case 'modifier_colonne': {
      const c = trouverColonne(doc, op.cle)
      for (const [k, v] of Object.entries(op.proprietes)) {
        if (k === 'cle' || k === 'type') throw new ErreurSchema(`La propriété « ${k} » d'une colonne ne change pas`)
        if (v === undefined) c.delete(k)
        else c.set(k, doc.createNode(v, { flow: true }))
      }
      break
    }
    case 'type_choix': {
      const c = trouverColonne(doc, op.cle)
      c.set('type', op.vers)
      if (op.options) {
        const options = doc.createNode(op.options) as YAMLSeq
        for (const o of options.items) if (isMap(o)) o.flow = true
        // Une colonne écrite sur une ligne le resterait avec toutes ses options : une par ligne.
        c.flow = false
        c.set('options', options)
      }
      break
    }
    case 'relation_en_texte': {
      const c = trouverColonne(doc, op.cle)
      c.set('type', 'text')
      for (const k of ['cible', 'proprietaire', 'inverse']) c.delete(k)
      break
    }
    case 'supprimer_colonne': {
      const seq = colonnes(doc)
      seq.items.splice(indexColonne(seq, op.cle), 1)
      break
    }
    case 'deplacer_colonne': {
      const seq = colonnes(doc)
      const [noeud] = seq.items.splice(indexColonne(seq, op.cle), 1)
      seq.items.splice(Math.max(0, Math.min(op.index, seq.items.length)), 0, noeud)
      break
    }
    case 'ajouter_option': {
      const colonne = trouverColonne(doc, op.cle)
      let options = colonne.get('options')
      if (!isSeq(options)) {
        options = doc.createNode([])
        colonne.set('options', options)
      }
      const noeud = doc.createNode({ label: op.option.label, ...(op.option.couleur && { couleur: op.option.couleur }) })
      noeud.flow = true
      ;(options as YAMLSeq).items.push(noeud)
      break
    }
    case 'ordonner_options': {
      const options = trouverColonne(doc, op.cle).get('options')
      if (!isSeq(options)) break
      const rang = (n: unknown) => {
        const label = String(isMap(n) ? n.get('label') : isScalar(n) ? n.value : n)
        const i = op.labels.indexOf(label)
        return i < 0 ? op.labels.length : i
      }
      options.items = options.items.map((n, i) => ({ n, i })).sort((a, b) => rang(a.n) - rang(b.n) || a.i - b.i).map((x) => x.n)
      break
    }
    case 'retirer_option': {
      const options = trouverColonne(doc, op.cle).get('options')
      if (!isSeq(options)) break
      options.items = options.items.filter((o) => (isMap(o) ? o.get('label') : isScalar(o) ? o.value : undefined) !== op.label)
      break
    }
    case 'renommer_option': {
      const options = trouverColonne(doc, op.cle).get('options')
      const o = isSeq(options) ? options.items.find((x) => (isMap(x) ? x.get('label') : isScalar(x) ? x.value : undefined) === op.label) : undefined
      if (isMap(o)) o.set('label', op.nouveau)
      else if (isScalar(o)) o.value = op.nouveau
      else throw new ErreurSchema(`Option introuvable : ${op.label}`)
      break
    }
    case 'couleur_option': {
      const options = trouverColonne(doc, op.cle).get('options')
      const items = isSeq(options) ? options.items : []
      // Une option s'écrit en objet (`{ label, couleur }`) ou en simple libellé.
      const i = items.findIndex((o) => (isMap(o) ? o.get('label') : isScalar(o) ? o.value : undefined) === op.label)
      if (i < 0) throw new ErreurSchema(`Option introuvable : ${op.label}`)
      const o = items[i]
      if (isMap(o)) o.set('couleur', op.couleur)
      else {
        const noeud = doc.createNode({ label: op.label, couleur: op.couleur })
        noeud.flow = true
        items[i] = noeud
      }
      break
    }
  }
  return doc.toString(OPTIONS_SORTIE_CONFIG)
}

function colonnes(doc: Document): YAMLSeq {
  const seq = doc.get('colonnes')
  if (isSeq(seq)) return seq
  const vide = doc.createNode([]) as YAMLSeq
  doc.set('colonnes', vide)
  return vide
}

function indexColonne(seq: YAMLSeq, cle: string): number {
  const i = seq.items.findIndex((n) => isMap(n) && n.get('cle') === cle)
  if (i < 0) throw new ErreurSchema(`Colonne introuvable dans _schema.yaml : ${cle}`)
  return i
}

function trouverColonne(doc: Document, cle: string): YAMLMap {
  const seq = colonnes(doc)
  return seq.items[indexColonne(seq, cle)] as YAMLMap
}
