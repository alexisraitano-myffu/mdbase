import { useMemo, useState, type ReactNode } from 'react'
import type { LigneChargee } from '../core/base'
import type { DepotBase } from '../core/depot-base'
import type { DepotEspace } from '../core/depot-espace'
import { appliquerVue, filtreDePastille, valeursHeritees, type LigneVue } from '../core/filtres'
import type { Modifications } from '../core/ligne'
import type { Filtre, ModificationVue, Vue } from '../core/vue'
import { Calendrier } from './Calendrier'
import { Collection } from './Collection'
import { useEspace } from './contexte-espace'
import { Kanban } from './Kanban'
import { useConsultation } from './mode'
import { PlanCharge } from './PlanCharge'
import { Tableau } from './Tableau'
import { Timeline } from './Timeline'
import { useAujourdhui } from './useAujourdhui'
import { useLignes } from './useDepot'

export type VueAppliquee = {
  lignesVue: LigneVue[]
  valeursCreation: () => Modifications
  retenir: (id: string) => void
}

/**
 * Lignes d'une base passées par une vue : colonnes calculées ajoutées, filtres
 * de la vue et pastilles réglées combinés en ET, tris. Les lignes créées ou
 * modifiées ici restent visibles jusqu'au prochain changement de vue ou de
 * filtres (spec §8).
 */
export function useVueAppliquee(base: string, depot: DepotBase, vue: Vue): VueAppliquee {
  const lignesStockees = useLignes(depot)
  const { etat } = useEspace()
  const calculs = etat.calculs.get(base)
  const lignes = useMemo(
    () =>
      lignesStockees.map((l) => {
        const c = calculs?.get(l.id)
        return c ? { ...l, cellules: { ...l.cellules, ...c } } : l
      }),
    [lignesStockees, calculs],
  )
  const aujourdhui = useAujourdhui()

  const cleVue = JSON.stringify([vue.id, vue.filtres, vue.filtresOu, vue.tris, vue.filtresRapides])
  const [persistantes, setPersistantes] = useState<{ cle: string; ids: ReadonlySet<string> }>({ cle: cleVue, ids: new Set() })
  const ids = useMemo(() => (persistantes.cle === cleVue ? persistantes.ids : new Set<string>()), [persistantes, cleVue])
  const retenir = (id: string) => {
    if (!ids.has(id)) setPersistantes({ cle: cleVue, ids: new Set([...ids, id]) })
  }

  const filtres = useMemo(
    () => [...vue.filtres, ...vue.filtresRapides.map((p) => filtreDePastille(depot.schema, p)).filter((f): f is Filtre => f !== null)],
    [vue, depot.schema],
  )
  const lignesVue = useMemo(
    () => appliquerVue(lignes, depot.schema, filtres, vue.tris, { aujourdhui }, ids, vue.filtresOu),
    [lignes, depot.schema, filtres, vue.tris, aujourdhui, ids, vue.filtresOu],
  )
  return { lignesVue, valeursCreation: () => valeursHeritees(depot.schema, filtres), retenir }
}

type Props = {
  espace: DepotEspace
  base: string
  depot: DepotBase
  vue: Vue
  modifierVue: (m: ModificationVue) => void
  appliquee: VueAppliquee
  /** Ouvre la page d'une ligne : de cette base, ou d'une autre (niveaux dépliés de la timeline). */
  ouvrir: (base: string, id: string) => void
  /** Bloc de dashboard : un état vide en quelques mots. */
  compact?: boolean
}

/** Le contenu d'une vue selon son type : tableau, kanban, collection, calendrier, timeline ou plan de charge (spec §7, §21). */
export function ContenuVue(p: Props) {
  const { depot, vue, appliquee } = p
  // Tableau, kanban, collection : vides, ils ne disent rien ; le calendrier, la timeline et le plan de charge gardent leur grille.
  const vide = appliquee.lignesVue.length === 0 && (vue.type === 'tableau' || vue.type === 'kanban' || vue.type === 'collection')
  return (
    <>
      {vide && <EtatVide base={p.base} depot={depot} vue={vue} modifierVue={p.modifierVue} compact={p.compact} />}
      <ContenuSelonType {...p} />
    </>
  )
}

/** Vue sans ligne : ce qui se passe et quoi faire (spec §7). */
function EtatVide({ base, depot, vue, modifierVue, compact }: { base: string; depot: DepotBase; vue: Vue; modifierVue: (m: ModificationVue) => void; compact?: boolean }) {
  const lecture = useConsultation()
  const total = useLignes(depot).length
  let message: ReactNode
  if (total > 0)
    message = (
      <>
        {compact ? 'Aucune ligne ne passe' : total === 1 ? 'La seule ligne de la base ne passe pas' : `Aucune des ${total} lignes de la base ne passe`} les filtres de cette vue.
        {vue.filtresRapides.length > 0 && (
          <button className="discret" onClick={() => modifierVue({ filtresRapides: [] })}>
            Effacer les filtres rapides
          </button>
        )}
      </>
    )
  else if (compact) message = 'Aucune ligne pour l’instant.'
  else if (depot.schema.source) message = 'Aucune ligne pour l’instant : elles arrivent avec la prochaine synchronisation.'
  else if (lecture) message = 'Cette base n’a encore aucune ligne.'
  else
    message = (
      <>
        Aucune ligne pour l’instant. « Nouvelle ligne » crée la première, « Exporter » puis « Importer des lignes (CSV) » les reprend d’un tableur, et
        tout fichier .md déposé dans le dossier « {base} » devient une ligne.
      </>
    )
  return (
    <p className={`etat-vide ${compact ? 'compact' : ''}`} role="note">
      {message}
    </p>
  )
}

function ContenuSelonType({ espace, base, depot, vue, modifierVue, appliquee, ouvrir }: Props) {
  const communs = { espace, base, depot, lignesVue: appliquee.lignesVue, valeursCreation: appliquee.valeursCreation, retenir: appliquee.retenir, ouvrir: (l: LigneChargee) => ouvrir(base, l.id) }
  switch (vue.type) {
    case 'tableau':
      return <Tableau key={vue.id} {...communs} reglages={{ vue, modifier: modifierVue }} tris={vue.tris} />
    case 'kanban':
      return <Kanban key={vue.id} {...communs} vue={vue} modifierVue={modifierVue} />
    case 'collection':
      return <Collection key={vue.id} {...communs} vue={vue} />
    case 'calendrier':
      return <Calendrier key={vue.id} {...communs} vue={vue} modifierVue={modifierVue} />
    case 'timeline':
      return <Timeline key={vue.id} {...communs} vue={vue} modifierVue={modifierVue} ouvrirPage={ouvrir} />
    case 'charge':
      return <PlanCharge key={vue.id} espace={espace} base={base} vue={vue} modifierVue={modifierVue} lignesVue={appliquee.lignesVue} ouvrirPage={ouvrir} />
  }
}
