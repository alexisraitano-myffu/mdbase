import type { LigneChargee } from './base'
import { COULEURS } from './couleurs'
import { estAnalyse, estPropre } from './dashboard'
import type { ConfigTaches } from './espace-config'
import { comparerTexte, operateurParDefaut, operateursPour } from './filtres'
import { compiler } from './formules/formule'
import { suivreReglages, type FiltreCite, type SourceReglages, type SuiteReglages } from './reglages-suivis'
import { colonne, type Colonne, type ColonneChoix, type Option, type Schema } from './schema'
import { ErreurSchema } from './schema-ecriture'
import type { Operateur, Vue } from './vue'

// Changer le type d'une colonne en gardant ses valeurs (spec §3). Seuls les
// passages sans perte existent ; le reste est refusé en disant pourquoi. Une
// valeur déjà invalide n'est pas touchée : elle reste dans son fichier, signalée.

export type TypeChangeable = 'select' | 'multiselect'
export const CHANGEMENTS_DE_TYPE: Readonly<Record<string, readonly TypeChangeable[]>> = {
  text: ['select', 'multiselect'],
  select: ['multiselect'],
  multiselect: ['select'],
}

/** Au-delà, une colonne texte n'est pas une liste de choix : refusé plutôt que de créer une option par ligne. */
export const OPTIONS_MAX = 100

export type DemandeType = { base: string; cle: string; vers: TypeChangeable; /** Texte vers choix multiple : ce qui sépare les valeurs d'une cellule. */ separateur?: string }

export type ChangementType = {
  colonne: ColonneChoix
  /** Options créées depuis les valeurs d'une colonne texte. */
  creees: Option[]
  /** Valeur de chaque ligne valide et remplie, dans le nouveau type (`undefined` : du blanc). */
  valeurs: Map<string, string | string[] | undefined>
  suite: SuiteReglages
}

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`

/** Prépare le changement sans rien écrire ; lève `ErreurSchema` s'il perdrait quelque chose ou casserait un réglage. */
export function preparerType(source: SourceReglages & { taches: ConfigTaches | undefined }, lignes: readonly LigneChargee[], d: DemandeType): ChangementType {
  const bases = [...source.bases]
  const schema = bases.find((b) => b.id === d.base)!.schema
  const c = colonne(schema, d.cle)
  if (!c) throw new ErreurSchema(`Colonne introuvable : ${d.cle}`)
  if (c.type === d.vers) throw new ErreurSchema(`« ${c.nom} » est déjà de ce type`)
  if (!CHANGEMENTS_DE_TYPE[c.type]?.includes(d.vers)) throw new ErreurSchema(`« ${c.nom} » : passage de ${c.type} à ${d.vers} impossible (possibles : text vers select ou multiselect, select vers multiselect, multiselect vers select)`)
  if (c.cle === schema.champTitre) throw new ErreurSchema('La colonne titre reste un texte')
  if (d.separateur !== undefined && (c.type !== 'text' || d.vers !== 'multiselect' || d.separateur.trim() === '')) throw new ErreurSchema('Un séparateur ne sert que de texte vers choix multiple')

  const valeurs = convertir(c, lignes, d)
  const creees = c.type === 'text' ? optionsDe(c, valeurs) : []
  const { cle, nom } = c
  const nouvelle: ColonneChoix = { cle, nom, type: d.vers, options: c.type === 'select' || c.type === 'multiselect' ? c.options : creees }
  refuserSiCasse(source, bases, schema, c, nouvelle, d)
  const suite = suivreReglages(
    { bases, dashboards: source.dashboards, taches: source.taches },
    { filtre: (base, f) => (base === d.base && f.colonne === d.cle ? traduire(c, nouvelle, f) : f) },
  )
  return { colonne: nouvelle, creees, valeurs, suite }
}

function convertir(c: Colonne, lignes: readonly LigneChargee[], d: DemandeType): ChangementType['valeurs'] {
  const valeurs: ChangementType['valeurs'] = new Map()
  const enTrop: string[] = []
  for (const l of lignes) {
    const cellule = l.cellules[c.cle]
    if (cellule?.etat !== 'ok') continue
    const v = cellule.valeur
    const liste = [...new Set((Array.isArray(v) ? v.map(String) : d.separateur !== undefined ? String(v).split(d.separateur) : [String(v)]).map((x) => (c.type === 'text' ? x.trim() : x)).filter((x) => x !== ''))]
    if (d.vers === 'select' && liste.length > 1) enTrop.push(`${l.id} (${liste.join(', ')})`)
    valeurs.set(l.id, liste.length === 0 ? undefined : d.vers === 'select' ? liste[0] : liste)
  }
  if (enTrop.length > 0) {
    const reste = enTrop.length > 10 ? ` et ${enTrop.length - 10} autres` : ''
    throw new ErreurSchema(`« ${c.nom} » : ${pluriel(enTrop.length, 'ligne')} ${enTrop.length > 1 ? 'ont' : 'a'} plusieurs valeurs, un choix unique n'en garderait qu'une. N'en laisser qu'une d'abord : ${enTrop.slice(0, 10).join(' ; ')}${reste}`)
  }
  return valeurs
}

function optionsDe(c: Colonne, valeurs: ChangementType['valeurs']): Option[] {
  const labels = [...new Set([...valeurs.values()].flatMap((v) => v ?? []))].sort((a, b) => a.localeCompare(b, 'fr'))
  if (labels.length > OPTIONS_MAX) throw new ErreurSchema(`« ${c.nom} » contient ${labels.length} valeurs différentes : trop pour des options (${OPTIONS_MAX} au plus)`)
  if (labels.some((l) => l.includes('\n'))) throw new ErreurSchema(`« ${c.nom} » contient des textes de plusieurs lignes : ce n'est pas une liste de choix`)
  return labels.map((label, i) => ({ label, couleur: COULEURS[i % COULEURS.length]! }))
}

/** Ce qui exige l'ancien type et n'a pas d'équivalent dans le nouveau. */
function refuserSiCasse(source: { dashboards: SourceReglages['dashboards']; taches: ConfigTaches | undefined }, bases: { schema: Schema; vues: readonly Vue[] }[], schema: Schema, c: Colonne, nouvelle: ColonneChoix, d: DemandeType) {
  const raisons: string[] = []
  const compile = (expression: string, colonnes: readonly Colonne[]) => {
    try {
      compiler(expression, (cle) => colonnes.find((x) => x.cle === cle))
      return true
    } catch {
      return false
    }
  }
  const suivantes = schema.colonnes.map((x) => (x.cle === c.cle ? nouvelle : x))
  for (const x of schema.colonnes) {
    if (x.type === 'formula' && compile(x.expression, schema.colonnes) && !compile(x.expression, suivantes)) raisons.push(`la formule « ${x.nom} » ne marcherait plus`)
  }
  if (d.vers === 'multiselect') {
    if (source.taches?.base === d.base && source.taches.fait === d.cle) raisons.push('elle dit quelles tâches sont faites (base des tâches), ce qui demande un choix unique')
    const vues = [...bases.flatMap((b) => b.vues), ...source.dashboards.flatMap((x) => x.dashboard?.rangees.flatMap((r) => r.blocs.flatMap((b) => (!estAnalyse(b) && estPropre(b) ? [b.vue] : []))) ?? [])]
    for (const v of vues) {
      const liens = [[v.besoins, 'role'], [v.phases, 'role'], [v.affectations, 'scenario']] as const
      if (liens.some(([lien, k]) => lien?.base === d.base && (lien as Record<string, string>)[k] === d.cle)) raisons.push(`le plan de charge « ${v.nom} » s'en sert, ce qui demande un choix unique`)
    }
  }
  if (raisons.length > 0) throw new ErreurSchema(`« ${c.nom} » garde son type : ${raisons.join(' ; ')}`)
}

/** Le même filtre, dans les opérateurs du nouveau type : il retient les mêmes lignes qu'avant. */
function traduire<F extends FiltreCite>(avant: Colonne, apres: ColonneChoix, f: F): F {
  const operateur = f.operateur ?? operateurParDefaut(avant)
  if (operateur === 'vide' || operateur === 'non_vide') return f
  if (f.valeur === undefined || f.valeur === '') {
    // Pastille pas encore réglée : elle reprend l'opérateur par défaut du nouveau type.
    if (f.operateur === undefined || operateursPour(apres).includes(f.operateur)) return f
    const { operateur: _, ...reste } = f
    return reste as F
  }
  const negatif = operateur === 'different_de' || operateur === 'ne_contient_pas' || operateur === 'pas_parmi'
  const vers: Operateur = negatif ? 'pas_parmi' : 'parmi'
  if (avant.type !== 'text') return operateur === 'parmi' || operateur === 'pas_parmi' ? f : { ...f, operateur: vers, valeur: Array.isArray(f.valeur) ? f.valeur : [f.valeur] }
  // Texte : les options que le filtre retenait (ou écartait), prises une fois pour toutes.
  const positif: Operateur = operateur === 'different_de' ? 'egal' : operateur === 'ne_contient_pas' ? 'contient' : operateur
  const retenues = apres.options.map((o) => o.label).filter((l) => comparerTexte(l, { colonne: apres.cle, operateur: positif, valeur: f.valeur }))
  return { ...f, operateur: vers, valeur: retenues.length > 0 ? retenues : [String(f.valeur)] }
}
