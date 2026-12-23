import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Link2, List, ListChecks, ListFilter, ListPlus, Plus, Search, SlidersHorizontal, TriangleAlert, X } from 'lucide-react'
import type { LigneChargee } from '../core/base'
import { arbreComplet, arbreTaches, echeanceDe, estFaite, filtrerArbre, idsArbre, lignesTaches, racinesParmi, resoudreBaseTaches, tachesLiees, trierTaches, valeurFait, type BaseTaches, type NoeudTache, type ResolutionTaches } from '../core/base-taches'
import type { DepotBase } from '../core/depot-base'
import type { EtatEspace } from '../core/depot-espace'
import type { ConfigTaches } from '../core/espace-config'
import { correspond, valeursHeritees } from '../core/filtres'
import type { Modifications } from '../core/ligne'
import type { NiveauContenus, OngletPage } from '../core/mise-en-page'
import { colonne as colonneDe, type ColonneRelation, type Schema } from '../core/schema'
import { ajouterTache, cocherTache, lireTaches, texteSimple, type Tache } from '../core/taches'
import { champsTaches, colonneKanban, colonnesKanban, groupablesTaches, grouperTaches, libelleGroupe, LIBELLES_PERIODES, periodeDe, type ModificationVueTaches, type Periode } from '../core/vue-taches'
import { vueParDefaut } from '../core/vue'
import { useLancer } from './actions'
import { EditeurTris, Panneau } from './BarreVue'
import { ChampCarte } from './Carte'
import { Cellule, champRemonte, Pastille, ValeurCompacte } from './cellules'
import { Choix } from './Choix'
import { titreDe as titreLie, useEspace } from './contexte-espace'
import { EditeurFiltres, entreesColonnes } from './EditeurFiltres'
import { Flottant } from './flottant'
import { lignesDuNiveau } from './ContenusLies'
import { Icone, ICONES, ICONES_VUES } from './icones'
import { Kanban } from './Kanban'
import { DonneesDe, useConsultation, useModeConsultation } from './mode'
import { Page } from './Page'
import { Interrupteur, Reglage, Section, Visibilite } from './reglages'
import { useAujourdhui } from './useAujourdhui'
import { usePageOuverte } from './usePageOuverte'

// Tâches (spec §9, « Tâches » et « Base des tâches ») : les cases à cocher du
// corps des pages, et les lignes de la base des tâches si l'espace en désigne
// une, rassemblées dans l'onglet Tâches d'une page (avec celles des lignes
// liées) et dans la page « Toutes les tâches ». Cocher réécrit la case dans le
// corps, ou le champ « fait » de la ligne, par DepotBase : même regroupement
// des écritures, même Ctrl+Z.

type Ouvrir = (base: string, id: string) => void

function titreDe(depot: DepotBase, l: LigneChargee): string {
  const t = l.cellules[depot.schema.champTitre]
  return t?.etat === 'ok' && String(t.valeur) !== '' ? String(t.valeur) : 'Sans titre'
}

/** Coche une tâche dans le corps tel qu'il est maintenant (il a pu changer depuis l'affichage). */
function cocher(depot: DepotBase, idLigne: string, tache: Tache, faite: boolean) {
  const actuelle = depot.lignes().find((l) => l.id === idLigne)
  if (!actuelle) return
  const corps = cocherTache(actuelle.corps, tache, faite)
  if (corps !== null) depot.modifierCorps(actuelle.chemin, corps)
}

/** Les cases d'une ligne, sous le titre de leur section. À placer dans le `DonneesDe` de sa base. */
function ListeTaches(p: { depot: DepotBase; ligne: LigneChargee; taches: Tache[]; apresCoche?: (t: Tache) => void }) {
  const lecture = useConsultation()
  let section: string | undefined
  return (
    <ul className="liste-taches">
      {p.taches.map((t) => {
        const nouvelleSection = t.section !== section && t.section !== undefined ? t.section : undefined
        section = t.section
        return (
          <Fragment key={t.ligne}>
            {nouvelleSection && <li className="section-taches">{nouvelleSection}</li>}
            <li className={`tache ${t.faite ? 'faite' : ''}`} style={t.niveau > 0 ? { paddingLeft: `${t.niveau * 1.4}em` } : undefined}>
              <label>
                <input
                  type="checkbox"
                  checked={t.faite}
                  disabled={lecture}
                  onChange={(e) => {
                    cocher(p.depot, p.ligne.id, t, e.target.checked)
                    p.apresCoche?.(t)
                  }}
                />
                <span>{texteSimple(t.texte) || <span className="discret">Sans texte</span>}</span>
              </label>
            </li>
          </Fragment>
        )
      })}
    </ul>
  )
}

/** Tâches d'une ligne et de ses lignes liées, niveau par niveau : `restantes` sur `total`. */
export function compterTaches(etat: EtatEspace, base: string, ligne: LigneChargee, niveau: NiveauContenus | undefined, chemin: readonly string[], aujourdhui: string) {
  const propres = lireTaches(ligne.corps)
  let total = propres.length
  let restantes = propres.filter((t) => !t.faite).length
  const n = niveau && lignesDuNiveau(etat, base, ligne, niveau, chemin, aujourdhui)
  if (n) {
    for (const l of n.lignes) {
      const c = compterTaches(etat, n.cible.id, l, niveau.puis, [...chemin, `${n.cible.id}/${l.id}`], aujourdhui)
      total += c.total
      restantes += c.restantes
    }
  }
  return { total, restantes }
}

/** La base des tâches de l'espace, résolue : `null` sans clé `taches`. */
export function useBaseTaches(): ResolutionTaches | null {
  const { etat } = useEspace()
  return resoudreBaseTaches(etat, etat.taches)
}

/** Tâches d'un arbre et leurs cases, chaque tâche une fois : `restantes` sur `total`. */
function compterArbre(t: BaseTaches, noeuds: readonly NoeudTache[]) {
  const parId = new Map<string, LigneChargee>()
  const parcourir = (n: NoeudTache) => {
    parId.set(n.ligne.id, n.ligne)
    n.enfants.forEach(parcourir)
  }
  noeuds.forEach(parcourir)
  let total = 0
  let restantes = 0
  for (const l of parId.values()) {
    const sous = lireTaches(l.corps)
    total += 1 + sous.length
    restantes += (estFaite(t, l) ? 0 : 1) + sous.filter((x) => !x.faite).length
  }
  return { total, restantes }
}

/** Arbre des tâches liées à une page : celles liées, leurs sous-tâches dessous (liées ou non). */
function arbreDeLaPage(etat: EtatEspace, t: BaseTaches, liees: readonly LigneChargee[]): NoeudTache[] {
  return arbreTaches(t, lignesTaches(etat, t), racinesParmi(t, liees))
}

/**
 * Les tâches liées par la mise en page, sauf quand elles mènent à la base des
 * tâches : ses lignes sont déjà là, avec leurs cases, on les verrait deux fois.
 */
function lieesSansDoublon(etat: EtatEspace, base: string, niveau: NiveauContenus | undefined, t: BaseTaches | null): NiveauContenus | undefined {
  if (!niveau || !t) return niveau
  const schema = etat.bases.get(base)?.depot?.schema
  const relation = schema && colonneDe(schema, niveau.relation)
  return relation?.type === 'relation' && relation.cible === t.base ? undefined : niveau
}

/** Tâches restantes d'une page : ses cases, celles des lignes liées, et les tâches de la base des tâches liées à elle (sous-tâches comprises). */
export function restantesDeLaPage(etat: EtatEspace, base: string, ligne: LigneChargee, onglet: Extract<OngletPage, { type: 'taches' }>, aujourdhui: string): number {
  const r = resoudreBaseTaches(etat, etat.taches)
  const t = r?.ok ? r.taches : null
  const { restantes } = compterTaches(etat, base, ligne, lieesSansDoublon(etat, base, onglet.liees, t), [`${base}/${ligne.id}`], aujourdhui)
  const liees = t && tachesLiees(etat, t, base, ligne.id)
  return restantes + (liees ? compterArbre(t, arbreDeLaPage(etat, t, liees.lignes)).restantes : 0)
}

/** Message bref après une action (relation créée) : affiché quelques secondes sous la saisie. */
function useMessage(): [string | null, (m: string) => void] {
  const [message, setMessage] = useState<string | null>(null)
  const minuterie = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(minuterie.current), [])
  return [
    message,
    (m) => {
      clearTimeout(minuterie.current)
      setMessage(m)
      minuterie.current = setTimeout(() => setMessage(null), 6000)
    },
  ]
}

const texteRelations = (bases: readonly string[]) =>
  bases.length === 0 ? null : `Relation${bases.length > 1 ? 's' : ''} ${bases.join(', ')} ajoutée${bases.length > 1 ? 's' : ''} (masquée${bases.length > 1 ? 's' : ''} dans les vues existantes)`

/**
 * Onglet Tâches d'une page : les tâches de la base des tâches liées à elle
 * (ou, sur une tâche, ses sous-tâches) s'il y en a, ses cases, une saisie pour
 * en ajouter, puis celles des lignes liées.
 */
export function OngletTaches(p: { base: string; depot: DepotBase; ligne: LigneChargee; onglet: Extract<OngletPage, { type: 'taches' }>; ouvrir: Ouvrir }) {
  const { etat, espace } = useEspace()
  const lancer = useLancer()
  const [message, signaler] = useMessage()
  const r = useBaseTaches()
  const t = r?.ok ? r.taches : null
  const liees = t && tachesLiees(etat, t, p.base, p.ligne.id)
  const taches = lireTaches(p.ligne.corps)
  const niveau = lieesSansDoublon(etat, p.base, p.onglet.liees, t)
  const surTache = t?.base === p.base
  return (
    <div className="onglet-taches">
      {t && liees && (
        <section className="taches-liees">
          <div className="titre-contenus">{surTache ? 'Sous-tâches' : t.depot.schema.nom}</div>
          <DonneesDe schema={t.depot.schema}>
            {liees.lignes.length > 0 ? (
              <ArbreTaches t={t} noeuds={arbreDeLaPage(etat, t, liees.lignes)} ouvrir={p.ouvrir} />
            ) : (
              <p className="discret vide-contenus">{surTache ? 'Aucune sous-tâche.' : 'Aucune tâche liée à cette page.'}</p>
            )}
            <SaisieTache
              t={t}
              libelle={surTache ? 'Ajouter une sous-tâche' : 'Ajouter une tâche'}
              ajouter={(texte, liens) =>
                void lancer(espace.creerTache(texte, liens, { [liees.relation.cle]: [p.ligne.id] }).then((x) => {
                  const m = texteRelations(x.relationsCreees)
                  if (m) signaler(m)
                }))
              }
            />
            {message && <p className="discret message-taches" role="status">{message}</p>}
          </DonneesDe>
        </section>
      )}
      {liees && <div className="titre-contenus">Dans le texte</div>}
      {taches.length > 0 ? (
        <ListeTaches depot={p.depot} ligne={p.ligne} taches={taches} />
      ) : (
        <p className="discret vide-contenus">Aucune case à cocher dans le contenu de cette page.</p>
      )}
      <SaisieTache
        ajouter={(texte) => {
          const actuelle = p.depot.lignes().find((l) => l.id === p.ligne.id)
          if (actuelle) p.depot.modifierCorps(actuelle.chemin, ajouterTache(actuelle.corps, texte))
        }}
      />
      {niveau && <TachesLiees base={p.base} ligne={p.ligne} niveau={niveau} chemin={[`${p.base}/${p.ligne.id}`]} ouvrir={p.ouvrir} premier />}
    </div>
  )
}

export type LienSaisi = { base: string; id: string; titre: string }

/** Lignes de toutes les bases (sauf `sauf`) dont le titre contient `texte`, pour « @ » et « Lier ». */
function lignesAProposer(etat: EtatEspace, sauf: string, texte: string, max = 8): LienSaisi[] {
  const cherche = normaliser(texte.trim())
  const ordre = [...etat.groupes.flatMap((g) => g.bases), ...etat.horsGroupe].filter((b) => b !== sauf)
  const trouvees: LienSaisi[] = []
  for (const base of ordre) {
    for (const [id, titre] of etat.titres.get(base) ?? []) {
      if (trouvees.length >= max) return trouvees
      if (normaliser(titre).includes(cherche)) trouvees.push({ base, id, titre: titre || 'Sans titre' })
    }
  }
  return trouvees
}

/** Liste de lignes proposées, par base, au clavier (flèches, Entrée) comme à la souris. */
function PropositionsLignes(p: { propositions: LienSaisi[]; active: number; choisir: (l: LienSaisi) => void }) {
  const { etat } = useEspace()
  return (
    <div className="propositions-lignes" role="listbox">
      {p.propositions.length === 0 && <div className="option discret">Aucune ligne</div>}
      {p.propositions.map((l, i) => (
        <Fragment key={`${l.base}/${l.id}`}>
          {(i === 0 || p.propositions[i - 1]!.base !== l.base) && <div className="titre-propositions">{etat.bases.get(l.base)?.depot?.schema.nom ?? l.base}</div>}
          <button
            className={`option ${i === p.active ? 'active' : ''}`}
            role="option"
            aria-selected={i === p.active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => p.choisir(l)}
          >
            {l.titre}
          </button>
        </Fragment>
      ))}
    </div>
  )
}

/**
 * « Ajouter une tâche » : rien en consultation ni dans une base synchronisée.
 * Avec la base des tâches (`t`), « @ » propose les lignes de toutes les autres
 * bases ; une ligne choisie devient une pastille sous la saisie, et la tâche
 * créée y sera liée.
 */
function SaisieTache(p: { ajouter: (texte: string, liens: LienSaisi[]) => void; t?: BaseTaches; libelle?: string }) {
  const { etat } = useEspace()
  const lecture = useConsultation()
  const libelle = p.libelle ?? 'Ajouter une tâche'
  const ancre = useRef<HTMLLabelElement>(null)
  const [texte, setTexte] = useState('')
  const [liens, setLiens] = useState<LienSaisi[]>([])
  const [active, setActive] = useState(0)
  const [ferme, setFerme] = useState(false)
  if (lecture) return null
  const arobase = p.t ? /(?:^|\s)@([^@]*)$/.exec(texte) : null
  const propositions = arobase && !ferme ? lignesAProposer(etat, p.t!.base, arobase[1]!).filter((l) => !liens.some((x) => x.base === l.base && x.id === l.id)) : null
  const choisir = (l: LienSaisi) => {
    setLiens((ls) => [...ls, l])
    setTexte(texte.slice(0, arobase!.index).replace(/\s+$/, '') + (arobase!.index > 0 ? ' ' : ''))
    setActive(0)
  }
  return (
    <div className="saisie-tache">
      <label className="nouvelle-tache" ref={ancre}>
        <Icone de={Plus} />
        <input
          value={texte}
          placeholder={p.t ? `${libelle} (@ pour lier)` : libelle}
          aria-label={libelle}
          onChange={(e) => {
            setTexte(e.target.value)
            setActive(0)
            setFerme(false)
          }}
          onKeyDown={(e) => {
            if (propositions && propositions.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : propositions.length - 1)) % propositions.length)
            } else if (e.key === 'Enter' && propositions && propositions.length > 0) {
              e.preventDefault()
              choisir(propositions[Math.min(active, propositions.length - 1)]!)
            } else if (e.key === 'Enter' && texte.trim() !== '') {
              e.preventDefault()
              p.ajouter(texte.trim(), liens)
              setTexte('')
              setLiens([])
            } else if (e.key === 'Backspace' && texte === '' && liens.length > 0) {
              setLiens((ls) => ls.slice(0, -1))
            }
          }}
        />
      </label>
      {liens.length > 0 && (
        <div className="liens-saisis">
          {liens.map((l) => (
            <span key={`${l.base}/${l.id}`} className="pastille-relation">
              {l.titre}
              <button className="discret retirer-lien" aria-label={`Retirer le lien ${l.titre}`} onClick={() => setLiens((ls) => ls.filter((x) => x !== l))}>
                <Icone de={X} taille={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      {propositions && (
        <Flottant ancre={ancre.current} fermer={() => setFerme(true)}>
          <PropositionsLignes propositions={propositions} active={active} choisir={choisir} />
        </Flottant>
      )}
    </div>
  )
}

/** Relations d'une tâche montrées en pastilles : toutes, sauf l'auto-relation des sous-tâches. */
function relationsAffichees(t: BaseTaches) {
  return t.depot.schema.colonnes.filter((c): c is ColonneRelation => c.type === 'relation' && c.cible !== t.base)
}

/** Menu qui cherche une ligne dans toutes les bases (sauf `sauf`), au clavier comme à la souris. */
export function ChercherLigne(p: { ancre: HTMLElement | null; sauf: string; choisir: (l: LienSaisi) => void; fermer: () => void }) {
  const { etat } = useEspace()
  const [recherche, setRecherche] = useState('')
  const [active, setActive] = useState(0)
  const propositions = lignesAProposer(etat, p.sauf, recherche, 30)
  return (
    <Flottant ancre={p.ancre} fermer={p.fermer}>
      <input
        className="recherche-option"
        autoFocus
        placeholder="Chercher une ligne à lier"
        value={recherche}
        onChange={(e) => {
          setRecherche(e.target.value)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (propositions.length > 0) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : propositions.length - 1)) % propositions.length)
          } else if (e.key === 'Enter' && propositions[active]) {
            e.preventDefault()
            p.choisir(propositions[active])
          }
        }}
      />
      <PropositionsLignes propositions={propositions} active={active} choisir={p.choisir} />
    </Flottant>
  )
}

/** Liens d'une tâche : une pastille par relation remplie (clic : le sélecteur habituel), et « Lier » vers n'importe quelle base. */
function LiensTache(p: { t: BaseTaches; ligne: LigneChargee; signaler: (m: string) => void; surModification: () => void }) {
  const { espace } = useEspace()
  const lancer = useLancer()
  const lecture = useConsultation()
  const ancre = useRef<HTMLButtonElement>(null)
  const [ouvert, setOuvert] = useState(false)
  const remplies = relationsAffichees(p.t).filter((c) => {
    const v = p.ligne.cellules[c.cle]
    return v?.etat === 'ok' && Array.isArray(v.valeur) && v.valeur.length > 0
  })
  const choisir = (l: LienSaisi) => {
    setOuvert(false)
    void lancer(espace.lierTache(p.ligne.id, l.base, l.id).then((x) => {
      const m = texteRelations(x.relationCreee ? [x.relationCreee] : [])
      if (m) p.signaler(m)
    }))
  }
  return (
    <span className="liens-tache">
      {remplies.map((c) => (
        <span key={c.cle} className="lien-tache" title={c.nom}>
          <Cellule depot={p.t.depot} ligne={p.ligne} colonne={c} creerOption={async (_, l) => l} surModification={p.surModification} />
        </span>
      ))}
      {!lecture && (
        <button ref={ancre} className="discret lier-tache" onClick={() => setOuvert(true)} aria-label={`Lier ${titreDe(p.t.depot, p.ligne)}`} title="Lier à une ligne d’une autre base">
          <Icone de={Link2} taille={14} />
          {remplies.length === 0 && 'Lier'}
        </button>
      )}
      {ouvert && <ChercherLigne ancre={ancre.current} sauf={p.t.base} choisir={choisir} fermer={() => setOuvert(false)} />}
    </span>
  )
}

/**
 * Tâches de la base des tâches en arbre : chacune avec sa case, son titre, ses
 * liens, son échéance, ses sous-tâches puis les cases de son corps dessous, et
 * « Ajouter une sous-tâche ».
 */
function ArbreTaches(p: {
  t: BaseTaches
  noeuds: readonly NoeudTache[]
  ouvrir: Ouvrir
  /** Cases du corps à montrer par tâche (filtrées) ; sinon toutes. */
  cases?: (l: LigneChargee) => Tache[]
  /** Une tâche touchée ici (`base/id`, ou `base/id/ligne` pour une case) : elle reste affichée malgré les filtres. */
  garder?: (cle: string) => void
}) {
  const { espace } = useEspace()
  const lancer = useLancer()
  const lecture = useConsultation()
  const aujourdhui = useAujourdhui()
  const [message, signaler] = useMessage()
  const [sousSaisie, setSousSaisie] = useState<string | null>(null)
  const { t } = p
  const champs = champsTaches(t)
  const creerOption = async (cle: string, label: string) => (await espace.ajouterOption(t.base, cle, label)).label
  const ajouterSous = (parent: string, texte: string, liens: LienSaisi[]) =>
    void lancer(
      espace.activerSousTaches().then(async (cle) => {
        const sousTaches = colonneDe(espace.etat().bases.get(t.base)!.depot!.schema, cle) as ColonneRelation
        const x = await espace.creerTache(texte, liens, { [sousTaches.inverse]: [parent] })
        p.garder?.(`${t.base}/${x.ligne.id}`)
        const m = texteRelations([...(t.sousTaches ? [] : ['Sous-tâches']), ...x.relationsCreees])
        if (m) signaler(m)
      }),
    )
  const rendre = (noeuds: readonly NoeudTache[], chemin: string) => (
    <ul className="liste-taches lignes-taches">
      {noeuds.map(({ ligne: l, enfants }) => {
        const faite = estFaite(t, l)
        const echeance = echeanceDe(t, l)
        const cases = p.cases ? p.cases(l) : lireTaches(l.corps)
        const titre = titreDe(t.depot, l)
        const cle = `${chemin}/${l.id}`
        return (
          <li key={l.id} className={`tache tache-ligne ${faite ? 'faite' : ''}`}>
            <div className="entete-tache">
              <input
                type="checkbox"
                checked={faite}
                disabled={lecture}
                aria-label={`Fait : ${titre}`}
                onChange={(e) => {
                  t.depot.modifier(l.chemin, t.fait.cle, valeurFait(t, e.target.checked))
                  p.garder?.(`${t.base}/${l.id}`)
                }}
              />
              <button className="titre-tache" onClick={() => p.ouvrir(t.base, l.id)} title="Ouvrir la page">
                {titre}
              </button>
              {champs.map((c) => (
                <span key={c.cle} className="champ-tache" title={c.nom}>
                  {c.type === 'select' || c.type === 'multiselect' ? (
                    l.cellules[c.cle] && <Cellule depot={t.depot} ligne={l} colonne={c} creerOption={creerOption} surModification={() => p.garder?.(`${t.base}/${l.id}`)} />
                  ) : (
                    <ChampCarte base={t.base} ligne={l} colonne={c} enLigne />
                  )}
                </span>
              ))}
              <LiensTache t={t} ligne={l} signaler={signaler} surModification={() => p.garder?.(`${t.base}/${l.id}`)} />
              {!lecture && (
                <button className="discret ajouter-sous-tache" onClick={() => setSousSaisie(sousSaisie === cle ? null : cle)} aria-label={`Ajouter une sous-tâche à ${titre}`} title="Ajouter une sous-tâche">
                  <Icone de={ListPlus} taille={14} />
                </button>
              )}
              {echeance && t.echeance && (
                <span className={`echeance-tache ${!faite && echeance < aujourdhui ? 'en-retard' : ''}`}>
                  <ValeurCompacte base={t.base} ligne={l} colonne={t.echeance} />
                </span>
              )}
            </div>
            {(enfants.length > 0 || cases.length > 0 || sousSaisie === cle) && (
              <div className="detail-taches">
                {enfants.length > 0 && rendre(enfants, cle)}
                {cases.length > 0 && <ListeTaches depot={t.depot} ligne={l} taches={cases} apresCoche={(c) => p.garder?.(`${t.base}/${l.id}/${c.ligne}`)} />}
                {sousSaisie === cle && <SaisieTache t={t} libelle="Ajouter une sous-tâche" ajouter={(texte, liens) => ajouterSous(l.id, texte, liens)} />}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
  return (
    <>
      {rendre(p.noeuds, '')}
      {message && <p className="discret message-taches" role="status">{message}</p>}
    </>
  )
}

/** Réglages de présentation : groupement ou colonnes du kanban, cases des autres pages, champs montrés. */
function OptionsPresentation({ t, modifier }: { t: BaseTaches; modifier: (m: ModificationVueTaches) => void }) {
  const kanban = t.vue.type === 'kanban'
  const { schema } = t.depot
  // Ceux-là sont déjà sur la ligne : titre, case, échéance, liens.
  const dejaLa = new Set([schema.champTitre, t.echeance?.cle, ...(t.fait.type === 'checkbox' ? [t.fait.cle] : [])])
  const candidats = schema.colonnes.filter((c) => !dejaLa.has(c.cle) && c.type !== 'relation')
  const champs = t.vue.champs ?? []
  return (
    <>
      <Section titre="Présentation">
        {kanban ? (
          <Reglage libelle="Colonnes selon">
            <Choix
              valeur={colonneKanban(t).cle}
              libelle="Colonnes selon"
              entrees={entreesColonnes(colonnesKanban(t))}
              // L'ordre réglé valait pour les valeurs de l'ancienne colonne.
              changer={(v) => modifier({ colonnes: v, ordre_colonnes: undefined })}
            />
          </Reglage>
        ) : (
          <Reglage libelle="Grouper par">
            <Choix
              valeur={t.vue.groupe ?? ''}
              libelle="Grouper par"
              inconnue={`${t.vue.groupe} (disparue)`}
              entrees={[{ valeur: '', libelle: 'aucun groupement' }, ...entreesColonnes(groupablesTaches(t))]}
              changer={(v) => modifier({ groupe: v || undefined })}
            />
          </Reglage>
        )}
        <Interrupteur libelle="Cases à cocher des autres pages" coche={!t.vue.sans_textes} changer={(v) => modifier({ sans_textes: v ? undefined : true })} />
      </Section>
      {candidats.length > 0 && (
        <Section titre="Champs affichés" aide="En plus de l’échéance et des liens.">
          {candidats.map((c) => (
            <Visibilite
              key={c.cle}
              libelle={c.nom}
              icone={ICONES[c.type]}
              visible={champs.includes(c.cle)}
              changer={(v) => modifier({ champs: v ? [...champs, c.cle] : champs.filter((x) => x !== c.cle) })}
            />
          ))}
        </Section>
      )}
    </>
  )
}

type Echeance = '' | Exclude<Periode, 'plus_tard'>

/** Seconde barre, avec une base des tâches : liste ou kanban, échéance, filtres, tris, options. */
function OutilsTaches(p: { t: BaseTaches; kanban: boolean; changerType: (kanban: boolean) => void; echeance: Echeance; changerEcheance: (e: Echeance) => void; modifier: (m: ModificationVueTaches) => void; consultation: boolean }) {
  const { t, modifier } = p
  const { schema } = t.depot
  const filtres = t.vue.filtres ?? []
  const tris = t.vue.tris ?? []
  const premier = tris[0]
  const nomTri = premier && (colonneDe(schema, premier.colonne)?.nom ?? premier.colonne)
  return (
    <div className="outils-taches">
      <div className="echelles" role="group" aria-label="Présentation">
        {[false, true].map((k) => (
          <button key={String(k)} className={`discret outil ${p.kanban === k ? 'actif' : ''}`} aria-pressed={p.kanban === k} onClick={() => p.changerType(k)}>
            <Icone de={k ? ICONES_VUES.kanban : List} taille={14} />
            {k ? 'Kanban' : 'Liste'}
          </button>
        ))}
      </div>
      <span className="espaceur" />
      {t.echeance && (
        <Choix
          valeur={p.echeance}
          libelle="Filtrer par échéance"
          entrees={[{ valeur: '', libelle: 'Toute échéance' }, ...(['retard', 'aujourdhui', 'semaine', 'sans'] as const).map((e) => ({ valeur: e, libelle: LIBELLES_PERIODES[e] }))]}
          changer={(v) => p.changerEcheance(v as Echeance)}
        />
      )}
      {!p.consultation && (
        <>
          <Panneau icone={ListFilter} libelle={filtres.length ? `${filtres.length} filtre${filtres.length > 1 ? 's' : ''}` : 'Filtrer'} actif={filtres.length > 0} large>
            <EditeurFiltres schema={schema} filtres={filtres} changer={(f) => modifier({ filtres: f })} />
          </Panneau>
          <Panneau icone={premier ? (premier.sens === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown} libelle={premier ? `Tri : ${nomTri}${tris.length > 1 ? ` +${tris.length - 1}` : ''}` : 'Trier'} actif={premier !== undefined}>
            <EditeurTris schema={schema} tris={tris} changer={(x) => modifier({ tris: x })} sansTri={t.echeance ? 'Aucun tri : par échéance' : undefined} />
          </Panneau>
          <OptionsTaches presentation={<OptionsPresentation t={t} modifier={modifier} />} />
        </>
      )}
    </div>
  )
}

/** Options de « Toutes les tâches » : sa présentation, puis la base des tâches et ses colonnes, ou sa création. */
function OptionsTaches({ presentation }: { presentation?: ReactNode }) {
  const { etat, espace } = useEspace()
  const lancer = useLancer()
  const [ouvert, setOuvert] = useState(false)
  const ancre = useRef<HTMLButtonElement>(null)
  const config = etat.taches
  const schema = config ? etat.bases.get(config.base)?.depot?.schema : undefined
  const r = resoudreBaseTaches(etat, config)
  const regler = (c: ConfigTaches | null) => void lancer(espace.reglerTaches(c))
  const faits = (s: Schema) => s.colonnes.filter((c) => c.type === 'checkbox' || c.type === 'select')
  const bases = [...etat.bases.values()].flatMap((b) => (b.depot ? [b.depot.schema] : []))
  const choisirBase = (id: string) => {
    const s = bases.find((b) => b.id === id)
    const fait = s && (faits(s).find((c) => c.type === 'checkbox') ?? faits(s)[0])
    if (!s || !fait) return regler(null)
    // Une date nommée échéance d'abord (« Début » vient souvent avant elle), sinon la première.
    const dates = s.colonnes.filter((c) => c.type === 'date')
    const echeance = dates.find((c) => /ch[ée]ance|due/i.test(`${c.cle} ${c.nom}`)) ?? dates[0]
    regler({ base: id, fait: fait.cle, ...(echeance && { echeance: echeance.cle }) })
  }
  const fait = schema && config ? colonneDe(schema, config.fait) : undefined
  return (
    <>
      <button ref={ancre} className="discret outil" onClick={() => setOuvert(true)}>
        <Icone de={SlidersHorizontal} />
        Options
      </button>
      {ouvert && (
        <Flottant ancre={ancre.current} fermer={() => setOuvert(false)}>
          <div className="panneau">
            {presentation}
            <Section titre="Base des tâches" aide="Chaque ligne de cette base est une tâche, en plus des cases à cocher des textes.">
              <Reglage libelle="Base">
                <Choix
                  valeur={config?.base ?? ''}
                  libelle="Base des tâches"
                  inconnue={config?.base}
                  entrees={[
                    { valeur: '', libelle: 'Aucune' },
                    ...bases.map((s) => ({ valeur: s.id, libelle: s.nom, desactivee: faits(s).length === 0 })),
                  ]}
                  changer={choisirBase}
                />
              </Reglage>
              {config && schema && (
                <>
                  <Reglage libelle="Fait">
                    <Choix
                      valeur={config.fait}
                      libelle="Colonne fait"
                      entrees={entreesColonnes(faits(schema))}
                      changer={(v) => {
                        // Les options terminées valent pour l'ancienne colonne seulement.
                        const { terminees: _, ...reste } = config
                        regler({ ...reste, fait: v })
                      }}
                    />
                  </Reglage>
                  {fait?.type === 'select' &&
                    r?.ok &&
                    fait.options.map((o) => {
                      const coche = r.taches.terminees.includes(o.label)
                      return (
                        <Interrupteur
                          key={o.label}
                          libelle={`« ${o.label} » compte comme fait`}
                          coche={coche}
                          desactive={coche && r.taches.terminees.length === 1}
                          changer={(v) => regler({ ...config, terminees: fait.options.map((x) => x.label).filter((x) => (x === o.label ? v : r.taches.terminees.includes(x))) })}
                        />
                      )
                    })}
                  <Reglage libelle="Échéance">
                    <Choix
                      valeur={config.echeance ?? ''}
                      libelle="Colonne échéance"
                      inconnue={config.echeance}
                      entrees={[{ valeur: '', libelle: 'Aucune' }, ...entreesColonnes(schema.colonnes.filter((c) => c.type === 'date'))]}
                      changer={(v) => {
                        const { echeance: _, ...reste } = config
                        regler(v === '' ? reste : { ...reste, echeance: v })
                      }}
                    />
                  </Reglage>
                  <Reglage libelle="Sous-tâches">
                    <Choix
                      valeur={config.sous_taches ?? ''}
                      libelle="Colonne des sous-tâches"
                      inconnue={config.sous_taches}
                      entrees={[
                        { valeur: '', libelle: 'Créées au premier ajout' },
                        ...entreesColonnes(schema.colonnes.filter((c) => c.type === 'relation' && c.cible === schema.id)),
                      ]}
                      changer={(v) => {
                        const { sous_taches: _, ...reste } = config
                        regler(v === '' ? reste : { ...reste, sous_taches: v })
                      }}
                    />
                  </Reglage>
                </>
              )}
              {r && !r.ok && <p className="erreur">{r.erreur}</p>}
            </Section>
            {!config && (
              <Section>
                <button
                  className="discret outil"
                  onClick={() => {
                    setOuvert(false)
                    void lancer(espace.creerBaseTaches())
                  }}
                >
                  <Icone de={Plus} />
                  Créer une base Tâches
                </button>
              </Section>
            )}
          </div>
        </Flottant>
      )}
    </>
  )
}

/** Tâches des lignes liées d'un niveau ; une ligne sans tâche (ni plus bas) n'apparaît pas. */
function TachesLiees(p: { base: string; ligne: LigneChargee; niveau: NiveauContenus; chemin: readonly string[]; ouvrir: Ouvrir; premier?: boolean }) {
  const { etat } = useEspace()
  const aujourdhui = useAujourdhui()
  const n = lignesDuNiveau(etat, p.base, p.ligne, p.niveau, p.chemin, aujourdhui)
  if (!n) {
    return (
      <p className="invalide">
        <Icone de={TriangleAlert} className="alerte" />
        Tâches liées : relation « {p.niveau.relation} » introuvable
      </p>
    )
  }
  const { relation, cible, depot } = n
  const blocs = n.lignes.flatMap((l) => {
    const chemin = [...p.chemin, `${cible.id}/${l.id}`]
    const compte = compterTaches(etat, cible.id, l, p.niveau.puis, chemin, aujourdhui)
    return compte.total > 0 ? [{ l, chemin, compte }] : []
  })
  if (blocs.length === 0) return p.premier ? <p className="discret vide-contenus">Aucune tâche dans {relation.nom}.</p> : null
  const champs = p.niveau.champs.flatMap((k) => colonneDe(depot.schema, k) ?? [])
  return (
    <section className="taches-liees">
      <div className="titre-contenus">{relation.nom}</div>
      {blocs.map(({ l, chemin, compte }) => (
        <div key={l.id} className="bloc-taches">
          <div className="entete-contenu">
            <button className="titre-contenu" onClick={() => p.ouvrir(cible.id, l.id)} title="Ouvrir la page">
              {titreDe(depot, l)}
            </button>
            {champs.map((c) => (
              <span key={c.cle} className="champ-carte">
                <ValeurCompacte base={cible.id} ligne={l} colonne={c} />
              </span>
            ))}
            <span className="compte-taches">{compte.total - compte.restantes}/{compte.total}</span>
          </div>
          <div className="detail-taches">
            <DonneesDe schema={depot.schema}>
              <ListeTaches depot={depot} ligne={l} taches={lireTaches(l.corps)} />
            </DonneesDe>
            {p.niveau.puis && <TachesLiees base={cible.id} ligne={l} niveau={p.niveau.puis} chemin={chemin} ouvrir={p.ouvrir} />}
          </div>
        </div>
      ))}
    </section>
  )
}

/** Recherche sans casse ni accents. */
const normaliser = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * « Toutes les tâches » : la base des tâches en liste ou en kanban, puis les
 * cases des pages de l'espace, par base et par ligne. Une tâche touchée ici
 * reste affichée malgré « À faire » et les filtres, jusqu'au départ de la page
 * ou au changement de filtre : elle ne fuit pas sous le clic. Une page s'ouvre
 * à droite, sans quitter la liste.
 */
export function ToutesLesTaches() {
  const { etat, espace } = useEspace()
  const lancer = useLancer()
  const consultation = useModeConsultation()
  const aujourdhui = useAujourdhui()
  const [message, signaler] = useMessage()
  const [toutes, setToutes] = useState(false)
  const [recherche, setRecherche] = useState('')
  const [periode, setPeriode] = useState<Echeance>('')
  /** Liste ou kanban le temps d'une consultation : rien n'y est écrit. */
  const [kanbanLu, setKanbanLu] = useState<boolean | null>(null)
  const [gardees, setGardees] = useState<ReadonlySet<string>>(new Set())
  const garder = (cle: string) => setGardees((g) => new Set([...g, cle]))
  const oublier = () => setGardees(new Set())
  const cherche = normaliser(recherche.trim())
  const r = useBaseTaches()
  const t = r?.ok ? r.taches : null
  const kanban = t !== null && ((consultation ? kanbanLu : null) ?? t.vue.type === 'kanban')
  const modifier = (m: ModificationVueTaches) => {
    if ('filtres' in m) oublier()
    void lancer(espace.modifierVueTaches(m))
  }
  // La base des tâches vient en premier, ses lignes comme des tâches : elle ne revient pas parmi les autres.
  const ordre = [...etat.groupes.flatMap((g) => g.bases), ...etat.horsGroupe].filter((id) => id !== t?.base)
  let restantes = 0
  let total = 0

  const filtres = t?.vue.filtres ?? []
  const echeanceVoulue = t?.echeance ? periode : ''
  const filtrage = filtres.length > 0 || echeanceVoulue !== ''
  const faite = (l: LigneChargee) => estFaite(t!, l) && !gardees.has(`${t!.base}/${l.id}`)
  const passeFiltres = (l: LigneChargee) => {
    if (!filtres.every((f) => correspond(l, t!.depot.schema, f, { aujourdhui }))) return false
    if (echeanceVoulue === '') return true
    // Une tâche faite n'est plus en retard.
    return periodeDe(echeanceDe(t!, l), aujourdhui) === echeanceVoulue && !(echeanceVoulue === 'retard' && estFaite(t!, l))
  }

  // Base des tâches : en arbre (sous-tâches sous leur parente), filtré par « À faire », les filtres et la recherche.
  const lignes = t ? lignesTaches(etat, t) : []
  const arbre = t ? arbreComplet(t, lignes) : []
  if (t) {
    const c = compterArbre(t, arbre)
    total += c.total
    restantes += c.restantes
  }
  const caseVisible = (l: LigneChargee, x: Tache) => toutes || !x.faite || gardees.has(`${t!.base}/${l.id}/${x.ligne}`)
  const casesTrouvees = (l: LigneChargee) => lireTaches(l.corps).filter((x) => caseVisible(l, x) && normaliser(texteSimple(x.texte)).includes(cherche))
  const garde = (l: LigneChargee) => gardees.has(`${t!.base}/${l.id}`) || ((toutes || !estFaite(t!, l) || casesTrouvees(l).some((x) => !x.faite)) && passeFiltres(l))
  const trouvee = (l: LigneChargee) => cherche === '' || normaliser(titreDe(t!.depot, l)).includes(cherche) || casesTrouvees(l).length > 0
  const arbreVisible = t && !kanban ? filtrerArbre(arbre, garde, trouvee) : []
  // Kanban : chaque tâche est une carte, sous-tâches comprises.
  const cartes = t && kanban ? trierTaches(t, lignes.filter((l) => garde(l) && trouvee(l))) : []
  const rien = arbreVisible.length === 0 && cartes.length === 0
  // Les cases d'une tâche : toutes celles du filtre si la tâche (ou une parente) est trouvée par son titre, sinon celles qui correspondent.
  const casesDe = (l: LigneChargee) => {
    const visibles = lireTaches(l.corps).filter((x) => caseVisible(l, x))
    return cherche === '' || normaliser(titreDe(t!.depot, l)).includes(cherche) ? visibles : visibles.filter((x) => normaliser(texteSimple(x.texte)).includes(cherche))
  }
  const groupes = t && !kanban
    ? grouperTaches(t, arbreVisible, {
        aujourdhui,
        echeance: (l) => echeanceDe(t, l),
        faite,
        titre: (c) => (id) => (c?.type === 'relation' ? titreLie(etat, c.cible, id) : null),
        origine: (c) => champRemonte(etat, t.base, c),
      })
    : null
  const valeursCreation = (): Modifications => ({
    ...(t && valeursHeritees(t.depot.schema, filtres)),
    ...(t?.echeance && echeanceVoulue === 'aujourdhui' && { [t.echeance.cle]: aujourdhui }),
  })

  const bases = (t?.vue.sans_textes ? [] : ordre).flatMap((id) => {
    const depot = etat.bases.get(id)?.depot
    if (!depot) return []
    const lignes = depot.lignes().flatMap((l) => {
      const taches = lireTaches(l.corps)
      restantes += taches.filter((t) => !t.faite).length
      total += taches.length
      const titre = titreDe(depot, l)
      const titreTrouve = cherche !== '' && normaliser(titre).includes(cherche)
      const visibles = taches.filter(
        (t) => (toutes || !t.faite || gardees.has(`${id}/${l.id}/${t.ligne}`)) && (cherche === '' || titreTrouve || normaliser(texteSimple(t.texte)).includes(cherche)),
      )
      return visibles.length > 0 ? [{ l, titre, visibles, faites: taches.filter((t) => t.faite).length, total: taches.length }] : []
    })
    return lignes.length > 0 ? [{ id, depot, lignes }] : []
  })
  // Une case n'a ni échéance ni champ : un filtre posé ne peut pas la retenir. On le dit plutôt que de la perdre.
  const casesCachees = filtrage && !(filtres.length === 0 && echeanceVoulue === 'sans')
  const nbCachees = casesCachees ? bases.reduce((n, b) => n + b.lignes.reduce((m, x) => m + x.visibles.length, 0), 0) : 0
  const affichees = casesCachees ? [] : bases

  // ↑ ↓ dans la page ouverte : les tâches dans l'ordre affiché.
  const parId = new Map(lignes.map((l) => [l.id, l]))
  const affiches = kanban ? cartes : idsArbre(groupes ? groupes.flatMap((g) => g.noeuds) : arbreVisible).flatMap((id) => parId.get(id) ?? [])
  const { page, ouvrir, pleinEcran, basculerPleinEcran, fermer } = usePageOuverte(t && { base: t.base, lignesVue: affiches.map((ligne) => ({ ligne, sortira: false })) })

  const arbreDe = (noeuds: readonly NoeudTache[]) => <ArbreTaches t={t!} noeuds={noeuds} ouvrir={ouvrir} cases={casesDe} garder={garder} />
  const colonne = t && kanban ? colonneKanban(t) : null
  const vueKanban = t && colonne && {
    ...vueParDefaut(),
    id: 'taches',
    type: 'kanban' as const,
    groupe: colonne.cle,
    ...(t.vue.ordre_colonnes && { ordreGroupes: t.vue.ordre_colonnes }),
    champsCarte: [...(t.echeance ? [t.echeance] : []), ...relationsAffichees(t), ...champsTaches(t)].filter((c) => c.cle !== colonne.cle).map((c) => c.cle),
  }

  return (
    <div className={`zone-vue ${page ? 'avec-page' : ''} ${pleinEcran ? 'page-plein-ecran' : ''}`}>
      <div className="zone-tableau">
        <div className={`toutes-taches ${kanban ? 'en-kanban' : ''}`}>
          <h1>Toutes les tâches</h1>
          {r && !r.ok && (
            <p className="invalide">
              <Icone de={TriangleAlert} className="alerte" />
              Base des tâches : {r.erreur}
            </p>
          )}
          <div className="barre-taches">
            <div className="onglets">
              <div className={`onglet ${toutes ? '' : 'actif'}`} onClick={() => setToutes(false)} role="button" aria-pressed={!toutes}>
                À faire <span className="discret">{restantes}</span>
              </div>
              <div className={`onglet ${toutes ? 'actif' : ''}`} onClick={() => setToutes(true)} role="button" aria-pressed={toutes}>
                Toutes
              </div>
            </div>
            <label className="recherche-taches">
              <Icone de={Search} />
              <input value={recherche} placeholder="Chercher une tâche ou une page" aria-label="Chercher une tâche" onChange={(e) => setRecherche(e.target.value)} />
            </label>
            {!consultation && !t && <OptionsTaches />}
          </div>
          {t && (
            <OutilsTaches
              t={t}
              kanban={kanban}
              changerType={(k) => (consultation ? setKanbanLu(k) : modifier({ type: k ? 'kanban' : undefined }))}
              echeance={echeanceVoulue}
              changerEcheance={(e) => {
                oublier()
                setPeriode(e)
              }}
              modifier={modifier}
              consultation={consultation}
            />
          )}
          {t && (
            <section className="taches-base base-des-taches">
              <h2>{t.depot.schema.nom}</h2>
              <DonneesDe schema={t.depot.schema}>
                <SaisieTache
                  t={t}
                  ajouter={(texte, liens) =>
                    void lancer(espace.creerTache(texte, liens, valeursCreation()).then((x) => {
                      garder(`${t.base}/${x.ligne.id}`)
                      const m = texteRelations(x.relationsCreees)
                      if (m) signaler(m)
                    }))
                  }
                />
                {message && <p className="discret message-taches" role="status">{message}</p>}
                {vueKanban && colonne ? (
                  <Kanban
                    espace={espace}
                    base={t.base}
                    depot={t.depot}
                    vue={vueKanban}
                    modifierVue={(m) => 'ordreGroupes' in m && modifier({ ordre_colonnes: m.ordreGroupes })}
                    lignesVue={cartes.map((ligne) => ({ ligne, sortira: false }))}
                    valeursCreation={valeursCreation}
                    retenir={(id) => garder(`${t.base}/${id}`)}
                    ouvrir={(l) => ouvrir(t.base, l.id)}
                    nomGroupe={(g) => libelleGroupe(t, colonne, g)}
                  />
                ) : groupes ? (
                  groupes.map((g) => (
                    <div key={g.cle} className="groupe-taches" role="group" aria-label={g.libelle}>
                      <h3>
                        {g.couleur ? <Pastille label={g.libelle} couleur={g.couleur} /> : g.libelle}
                        <span className="discret compte-groupe">{g.noeuds.length}</span>
                      </h3>
                      {arbreDe(g.noeuds)}
                    </div>
                  ))
                ) : (
                  arbreVisible.length > 0 && arbreDe(arbreVisible)
                )}
                {rien && filtrage && <p className="discret vide-contenus">Aucune tâche ne passe les filtres.</p>}
              </DonneesDe>
            </section>
          )}
          {nbCachees > 0 && (
            <p className="discret cases-cachees">
              {nbCachees > 1 ? `${nbCachees} cases à cocher d’autres pages ne sont pas affichées : elles n’ont` : '1 case à cocher d’une autre page n’est pas affichée : elle n’a'} ni échéance ni champ à filtrer.
            </p>
          )}
          {affichees.length === 0 && rien && !filtrage && (
            <p className="discret vide-taches">
              <Icone de={ListChecks} />
              {cherche !== ''
                ? 'Aucune tâche ne correspond.'
                : total === 0
                  ? t
                    ? 'Aucune tâche pour l’instant.'
                    : 'Aucune tâche dans l’espace. Tape « / » puis Tâche dans le contenu d’une page, ou crée une base Tâches dans Options.'
                  : 'Rien à faire : toutes les tâches sont cochées.'}
            </p>
          )}
          {affichees.map(({ id, depot, lignes }) => (
            <section key={id} className="taches-base">
              <h2>{depot.schema.nom}</h2>
              <DonneesDe schema={depot.schema}>
                {lignes.map(({ l, titre, visibles, faites, total }) => (
                  <div key={l.id} className="bloc-taches">
                    <div className="entete-contenu">
                      <button className="titre-contenu" onClick={() => ouvrir(id, l.id)} title="Ouvrir la page">
                        {titre}
                      </button>
                      <span className="compte-taches">
                        {faites}/{total}
                      </span>
                    </div>
                    <div className="detail-taches">
                      <ListeTaches depot={depot} ligne={l} taches={visibles} apresCoche={(x) => garder(`${id}/${l.id}/${x.ligne}`)} />
                    </div>
                  </div>
                ))}
              </DonneesDe>
            </section>
          ))}
        </div>
      </div>
      {page && (
        <Page key={`${page.base}/${page.id}`} base={page.base} id={page.id} pleinEcran={pleinEcran} basculerPleinEcran={basculerPleinEcran} fermer={fermer} ouvrir={ouvrir} />
      )}
    </div>
  )
}
