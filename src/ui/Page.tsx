import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { LigneChargee } from '../core/base'
import type { DepotBase } from '../core/depot-base'
import { appliquerVue, valeursHeritees } from '../core/filtres'
import {
  AFFICHAGES,
  champsOrdonnes,
  choisirMiseEnPage,
  corpsEnOnglet,
  ongletsDe,
  ongletTaches,
  proprietesVisibles,
  saisiesPuisCalculees,
  type Affichage,
  type MiseEnPage,
  type OngletPage,
} from '../core/mise-en-page'
import { colonne as colonneDe, type Schema } from '../core/schema'
import type { Filtre } from '../core/vue'
import { useLancer } from './actions'
import { titreLigne } from './Calendrier'
import { Cellule } from './cellules'
import { useEspace } from './contexte-espace'
import { Icone, ICONES } from './icones'
import { Flottant } from './flottant'
import { Tableau } from './Tableau'
import { useAujourdhui } from './useAujourdhui'
import { useLargeurPanneau } from './useLargeurPanneau'
import { DonneesDe, useConsultation } from './mode'
import { ArrowDown, ArrowUp, ChevronDown, Ellipsis, LayoutTemplate, ListChecks, Maximize2, Minimize2, Plus, TriangleAlert, X } from 'lucide-react'
import { Choix } from './Choix'
import { ContenusLies, ReglageContenus } from './ContenusLies'
import { Retroliens } from './Retroliens'
import { FenetreVersWiki } from './VersWiki'
import { Corps } from './Corps'
import { Interrupteur, Reglage, Section } from './reglages'
import { OngletTaches, restantesDeLaPage } from './Taches'
import { useModules } from './modules'

type Props = {
  base: string
  id: string
  /** Mise en page retenue par la vue d'où l'on ouvre la ligne (spec §9). */
  miseEnPageDeLaVue?: string | undefined
  /** Vue d'où l'on ouvre la ligne, pour « utiliser cette mise en page pour la vue ». */
  vue?: { base: string; id: string; nom: string } | undefined
  pleinEcran: boolean
  basculerPleinEcran: () => void
  fermer: () => void
  ouvrir: (base: string, id: string) => void
}

const LIBELLES_AFFICHAGE: Record<Affichage, string> = {
  visible: 'Visible',
  masque_si_vide: 'Masqué si vide',
  masque: 'Masqué',
}

/** Page d'une ligne (spec §9) : panneau à droite ou plein écran. */
export function Page(p: Props) {
  const { etat } = useEspace()
  const eb = etat.bases.get(p.base)
  const depot = eb?.depot
  const [idPage, setIdPage] = useState(() => choisirMiseEnPage(eb?.pages ?? [], p.miseEnPageDeLaVue).id)

  const brute = depot?.lignes().find((l) => l.id === p.id)
  const calcule = etat.calculs.get(p.base)?.get(p.id)
  const ligne = brute && (calcule ? { ...brute, cellules: { ...brute.cellules, ...calcule } } : brute)
  const mep = eb?.pages.find((m) => m.id === idPage) ?? choisirMiseEnPage(eb?.pages ?? [])
  const [onglet, setOnglet] = useState(0)
  const lecture = useConsultation()

  if (!eb || !depot || !ligne) {
    return (
      <Cadre pleinEcran={p.pleinEcran}>
        <EntetePage {...p} />
        <p className="discret">Cette ligne n'existe plus.</p>
      </Cadre>
    )
  }

  const onglets = mep.onglets
  const actif: OngletPage = onglets[Math.min(onglet, onglets.length - 1)] ?? { type: 'proprietes' }
  const corpsSeul = corpsEnOnglet(mep)
  const contenus = mep.contenus && (
    <ContenusLies key={`${p.base}/${ligne.id}`} base={p.base} ligne={ligne} niveau={mep.contenus} chemin={[`${p.base}/${ligne.id}`]} ouvrir={p.ouvrir} />
  )

  return (
    <Cadre pleinEcran={p.pleinEcran}>
      <EntetePage {...p}>
        {!lecture && (
          <>
            <DonneesDe schema={depot.schema}>
              <MenuLigne base={p.base} ligne={ligne} fermerPage={p.fermer} />
            </DonneesDe>
            <ReglagesPage base={p.base} schema={depot.schema} mep={mep} choisir={setIdPage} vue={p.vue} />
          </>
        )}
      </EntetePage>
      <div className="contenu-page">
        <DonneesDe schema={depot.schema}>
          <Titre depot={depot} ligne={ligne} />
        </DonneesDe>

        {onglets.length > 0 && (
          <div className="onglets onglets-page">
            {onglets.map((o, i) => (
              <div key={i} className={`onglet ${o === actif ? 'actif' : ''}`} onClick={() => setOnglet(i)}>
                {o.type === 'proprietes' ? (
                  'Propriétés'
                ) : o.type === 'corps' ? (
                  'Contenu'
                ) : o.type === 'taches' ? (
                  <LibelleTaches base={p.base} ligne={ligne} onglet={o} />
                ) : (
                  colonneDe(depot.schema, o.relation)?.nom ?? (
                    <>
                      <Icone de={TriangleAlert} className="alerte" />
                      {o.relation}
                    </>
                  )
                )}
              </div>
            ))}
          </div>
        )}

        {actif.type === 'proprietes' && (
          <DonneesDe schema={depot.schema}>
            <Proprietes depot={depot} ligne={ligne} mep={mep} />
          </DonneesDe>
        )}
        {actif.type === 'corps' && (
          <>
            <DonneesDe schema={depot.schema}>
              <Corps depot={depot} ligne={ligne} />
            </DonneesDe>
            {contenus}
          </>
        )}
        {actif.type === 'taches' && (
          <DonneesDe schema={depot.schema}>
            <OngletTaches base={p.base} depot={depot} ligne={ligne} onglet={actif} ouvrir={p.ouvrir} />
          </DonneesDe>
        )}
        {actif.type === 'relation' && (
          <OngletRelation key={actif.relation} base={p.base} schema={depot.schema} ligne={ligne} onglet={actif} ouvrir={p.ouvrir} />
        )}
        {/* Sans onglet dédié, le corps reste sous les onglets, sauf sous les tâches : elles en viennent, on les verrait deux fois. */}
        {!corpsSeul && actif.type !== 'taches' && !((lecture || depot.schema.source) && ligne.corps.trim() === '') && (
          <DonneesDe schema={depot.schema}>
            <Corps depot={depot} ligne={ligne} />
          </DonneesDe>
        )}
        {!corpsSeul && actif.type !== 'taches' && contenus}
        <Retroliens key={`citee:${p.base}/${ligne.id}`} cible={{ base: p.base, id: ligne.id }} titre="Citée dans" />
      </div>
    </Cadre>
  )
}

/** « Tâches », et ce qui reste à faire (les lignes liées comprises). */
function LibelleTaches(p: { base: string; ligne: LigneChargee; onglet: Extract<OngletPage, { type: 'taches' }> }) {
  const { etat } = useEspace()
  const aujourdhui = useAujourdhui()
  const restantes = restantesDeLaPage(etat, p.base, p.ligne, p.onglet, aujourdhui)
  return (
    <>
      <Icone de={ListChecks} />
      Tâches{restantes > 0 && <span className="compte-onglet">{restantes}</span>}
    </>
  )
}

/**
 * Vrai quand le panneau de page apparaît, faux quand on passe d'une ligne à
 * l'autre (la page est alors remontée) : seule l'apparition glisse.
 */
let derniereFermeture = -Infinity
function useApparition(): boolean {
  const [apparition] = useState(() => performance.now() - derniereFermeture > 50)
  useEffect(() => () => void (derniereFermeture = performance.now()), [])
  return apparition
}

/** Panneau à droite, étirable par son bord gauche ; plein écran, il prend toute la place. */
function Cadre({ pleinEcran, children }: { pleinEcran: boolean; children: ReactNode }) {
  const [largeur, saisir] = useLargeurPanneau()
  const apparition = useApparition()
  return (
    <div className={`cadre-page ${pleinEcran ? 'plein-ecran' : ''} ${apparition ? 'apparition' : ''}`} style={pleinEcran ? undefined : { width: largeur }}>
      {!pleinEcran && <div className="poignee-page" onPointerDown={saisir} title="Tirer pour élargir" />}
      <aside className={`page ${pleinEcran ? 'plein-ecran' : ''}`}>{children}</aside>
    </div>
  )
}

function EntetePage(p: Props & { children?: ReactNode }) {
  return (
    <div className="entete-page">
      <button className="discret" onClick={p.fermer} title="Fermer (Échap)">
        <Icone de={X} />
      </button>
      <button className="discret" onClick={p.basculerPleinEcran} title={p.pleinEcran ? 'Panneau latéral' : 'Plein écran'}>
        <Icone de={p.pleinEcran ? Minimize2 : Maximize2} />
      </button>
      <span className="discret astuce-clavier"><kbd className="touches"><Icone de={ArrowUp} taille={12} /><Icone de={ArrowDown} taille={12} /></kbd> pour changer de ligne</span>
      <div className="espace-libre" />
      {p.children}
    </div>
  )
}

/** Menu ⋯ de la page : suppression de la ligne, avec les liens vers elle (spec §5). */
function MenuLigne({ base, ligne, fermerPage }: { base: string; ligne: LigneChargee; fermerPage: () => void }) {
  const { espace } = useEspace()
  const lancer = useLancer()
  const ancre = useRef<HTMLButtonElement>(null)
  const [etape, setEtape] = useState<'ferme' | 'menu' | 'confirmer' | 'wiki'>('ferme')
  const wiki = useModules(espace.etat()).wiki
  const [nettoyer, setNettoyer] = useState(true)
  const liens = etape === 'confirmer' ? espace.liensVers(base, ligne.id).length : 0
  const titre = titreLigne(ligne, espace.etat().bases.get(base)!.depot!.schema.champTitre)

  return (
    <>
      <button ref={ancre} className="discret" onClick={() => setEtape('menu')} aria-label="Actions de la ligne">
        <Icone de={Ellipsis} />
      </button>
      {etape === 'menu' && (
        <Flottant ancre={ancre.current} fermer={() => setEtape('ferme')}>
          {wiki && ligne.corps.trim() !== '' && (
            <button className="option" onClick={() => setEtape('wiki')}>
              Déplacer vers le wiki…
            </button>
          )}
          <button className="option danger-texte" onClick={() => setEtape('confirmer')}>
            Supprimer la ligne…
          </button>
        </Flottant>
      )}
      {etape === 'wiki' && <FenetreVersWiki base={base} chemins={[ligne.chemin]} fermer={() => setEtape('ferme')} />}
      {etape === 'confirmer' && (
        <Flottant ancre={ancre.current} fermer={() => setEtape('ferme')}>
          <div className="confirmation">
            <p>
              Supprimer « {titre} » ? Son fichier est effacé du dossier <code>{base}</code>.
            </p>
            {liens > 0 && (
              <label className="case-a-cocher">
                <input type="checkbox" checked={nettoyer} onChange={(e) => setNettoyer(e.target.checked)} />
                {liens === 1 ? 'Retirer aussi le lien qui pointe vers elle' : `Retirer aussi les ${liens} liens qui pointent vers elle`}
                <span className="discret"> (sinon ils restent, signalés comme cassés)</span>
              </label>
            )}
            <div className="boutons">
              <button onClick={() => setEtape('ferme')}>Annuler</button>
              <button
                className="danger"
                onClick={() => {
                  setEtape('ferme')
                  fermerPage()
                  void lancer(espace.supprimerLigne(base, ligne.chemin, nettoyer))
                }}
              >
                Supprimer
              </button>
            </div>
          </div>
        </Flottant>
      )}
    </>
  )
}

function Titre({ depot, ligne }: { depot: DepotBase; ligne: LigneChargee }) {
  const cle = depot.schema.champTitre
  const c = ligne.cellules[cle]
  const valeur = c?.etat === 'ok' ? String(c.valeur) : ''
  const lecture = useConsultation()
  if (lecture) return <h2 className="titre-page">{valeur || 'Sans titre'}</h2>
  return (
    <input
      className="titre-page"
      placeholder="Sans titre"
      value={valeur}
      onChange={(e) => depot.modifier(ligne.chemin, cle, e.target.value)}
      // Le fichier est renommé à la sortie du titre, jamais à chaque frappe (spec §3).
      onBlur={() => void depot.renommerSelonTitre(ligne.chemin)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

function Proprietes({ depot, ligne, mep }: { depot: DepotBase; ligne: LigneChargee; mep: MiseEnPage }) {
  const { espace } = useEspace()
  const [voirMasquees, setVoirMasquees] = useState(false)
  const { visibles, masquees } = proprietesVisibles(depot.schema, mep, ligne)
  // Ce qu'on saisit d'abord ; ce que l'app calcule ensuite, sous un filet.
  const { saisies, calculees } = saisiesPuisCalculees(visibles)
  const creerOption = async (cle: string, label: string) => (await espace.ajouterOption(depot.schema.id, cle, label)).label
  const rangee = (c: (typeof visibles)[number]) => (
    <div key={c.cle} className="propriete">
      <div className="nom-propriete">
        <Icone de={ICONES[c.type]} />
        {c.nom}
      </div>
      <div className="valeur-propriete">
        <Cellule depot={depot} ligne={ligne} colonne={c} creerOption={creerOption} surModification={() => {}} />
      </div>
    </div>
  )
  return (
    <div className="proprietes">
      {saisies.map(rangee)}
      {calculees.length > 0 && (
        <>
          {saisies.length > 0 && <div className="filet-calculees">Calculé</div>}
          {calculees.map(rangee)}
        </>
      )}
      {voirMasquees && masquees.map(rangee)}
      {masquees.length > 0 && (
        <button className="discret voir-masquees" onClick={() => setVoirMasquees(!voirMasquees)}>
          {voirMasquees ? 'Cacher' : `${masquees.length} propriété${masquees.length > 1 ? 's' : ''} masquée${masquees.length > 1 ? 's' : ''}`}
        </button>
      )}
    </div>
  )
}

/**
 * Onglet relation (spec §9) : une vue tableau de la base liée, filtrée sur
 * « lié à cette page ». Son « + » crée une ligne déjà liée par l'héritage des
 * filtres (§8), sans code spécifique.
 */
function OngletRelation(p: { base: string; schema: Schema; ligne: LigneChargee; onglet: Extract<OngletPage, { type: 'relation' }>; ouvrir: Props['ouvrir'] }) {
  const { espace, etat } = useEspace()
  const aujourdhui = useAujourdhui()
  const [persistantes, setPersistantes] = useState<ReadonlySet<string>>(new Set())
  const relation = colonneDe(p.schema, p.onglet.relation)
  const cible = relation?.type === 'relation' ? etat.bases.get(relation.cible) : undefined
  const depotCible = cible?.depot
  const calculs = cible ? etat.calculs.get(cible.id) : undefined

  const filtre = useMemo<Filtre | null>(
    () => (relation?.type === 'relation' ? { colonne: relation.inverse, operateur: 'contient', valeur: p.ligne.id } : null),
    [relation, p.ligne.id],
  )
  const lignesVue = useMemo(() => {
    if (!depotCible || !filtre) return []
    const lignes = depotCible.lignes().map((l) => {
      const c = calculs?.get(l.id)
      return c ? { ...l, cellules: { ...l.cellules, ...c } } : l
    })
    return appliquerVue(lignes, depotCible.schema, [filtre], [], { aujourdhui }, persistantes)
    // `etat` change à chaque modification de lignes : il rafraîchit l'onglet.
  }, [depotCible, calculs, filtre, aujourdhui, persistantes, etat])

  if (relation?.type !== 'relation' || !cible || !depotCible || !filtre) {
    return (
      <p className="invalide">
        <Icone de={TriangleAlert} className="alerte" />
        Relation « {p.onglet.relation} » introuvable
      </p>
    )
  }
  // Par défaut, toutes les colonnes sauf celle qui pointe vers cette page (toujours la même valeur).
  const colonnes = p.onglet.colonnes.length > 0 ? p.onglet.colonnes : depotCible.schema.colonnes.map((c) => c.cle).filter((c) => c !== relation.inverse)

  return (
    <div className="onglet-relation">
      <DonneesDe schema={depotCible.schema}>
      <Tableau
        espace={espace}
        base={cible.id}
        depot={depotCible}
        lignesVue={lignesVue}
        tris={[]}
        valeursCreation={() => valeursHeritees(depotCible.schema, [filtre])}
        retenir={(id) => setPersistantes(new Set([...persistantes, id]))}
        colonnesVisibles={colonnes}
        ouvrir={(l) => p.ouvrir(cible.id, l.id)}
      />
      </DonneesDe>
    </div>
  )
}

/** Choix et réglage de la mise en page : affichage des champs, relations et corps en onglet. */
function ReglagesPage(p: {
  base: string
  schema: Schema
  mep: MiseEnPage
  choisir: (id: string) => void
  vue: Props['vue']
}) {
  const { espace, etat } = useEspace()
  const lancer = useLancer()
  const ancre = useRef<HTMLButtonElement>(null)
  const [ouvert, setOuvert] = useState(false)
  const pages = etat.bases.get(p.base)?.pages ?? []
  const { mep, schema } = p

  const champs = champsOrdonnes(schema, mep).filter((c) => c.colonne.cle !== schema.champTitre)
  const relationsOnglet = mep.onglets.flatMap((o) => (o.type === 'relation' ? [{ relation: o.relation, colonnes: o.colonnes }] : []))
  const corps = corpsEnOnglet(mep)
  const taches = ongletTaches(mep) ?? null
  const tachesActives = useModules(etat).taches
  const premiereRelation = schema.colonnes.find((c) => c.type === 'relation')?.cle
  const modifier = (m: Parameters<typeof espace.modifierMiseEnPage>[2]) => void lancer(espace.modifierMiseEnPage(p.base, mep.id, m))
  const ecrireChamps = (liste: typeof champs) => modifier({ champs: liste.map((c) => ({ cle: c.colonne.cle, affichage: c.affichage })) })
  const deplacer = (i: number, delta: number) => {
    const j = i + delta
    if (j < 0 || j >= champs.length) return
    const l = [...champs]
    ;[l[i], l[j]] = [l[j]!, l[i]!]
    ecrireChamps(l)
  }
  const vueUtilise = p.vue && etat.bases.get(p.vue.base)?.vues.find((v) => v.id === p.vue!.id)?.miseEnPage === mep.id

  return (
    <>
      <button ref={ancre} className="discret" onClick={() => setOuvert(true)} title="Mise en page de la fiche : champs affichés, onglets">
        <Icone de={LayoutTemplate} taille={14} />
        {mep.nom} <Icone de={ChevronDown} taille={12} />
      </button>
      {ouvert && (
        <Flottant ancre={ancre.current} fermer={() => setOuvert(false)}>
          <div className="panneau reglages-page">
            <div className="ligne-filtre">
              <Choix
                valeur={mep.id}
                entrees={pages.map((m) => ({ valeur: m.id, libelle: m.nom + (m.defaut ? ' (par défaut)' : '') }))}
                libelle="Mise en page"
                changer={p.choisir}
              />
              <button
                className="discret"
                onClick={async () => {
                  const id = await lancer(espace.creerMiseEnPage(p.base, `${mep.nom} (copie)`, mep.id))
                  if (id) p.choisir(id)
                }}
              >
                <Icone de={Plus} /> Dupliquer
              </button>
              {pages.length > 1 && (
                <button
                  className="discret danger-texte"
                  onClick={() => {
                    const autre = pages.find((m) => m.id !== mep.id)!
                    p.choisir(autre.id)
                    void lancer(espace.supprimerMiseEnPage(p.base, mep.id))
                  }}
                >
                  Supprimer
                </button>
              )}
            </div>
            <Section>
              <Reglage libelle="Nom">
                <input
                  key={mep.id}
                  aria-label="Nom de la mise en page"
                  defaultValue={mep.nom}
                  onBlur={(e) => e.target.value.trim() && e.target.value !== mep.nom && modifier({ nom: e.target.value.trim() })}
                />
              </Reglage>
              <Interrupteur libelle="Mise en page par défaut de la base" coche={mep.defaut} desactive={mep.defaut} changer={() => modifier({ defaut: true })} />
              {p.vue && p.vue.base === p.base && (
                <Interrupteur
                  libelle={`Utiliser pour ouvrir les lignes de la vue « ${p.vue.nom} »`}
                  coche={vueUtilise === true}
                  changer={(v) => void lancer(espace.modifierVue(p.base, p.vue!.id, { miseEnPage: v ? mep.id : undefined }))}
                />
              )}
            </Section>

            <Section titre="Champs">
            {champs.map((c, i) => {
              const enOnglet = relationsOnglet.some((r) => r.relation === c.colonne.cle)
              return (
                <div key={c.colonne.cle} className="ligne-filtre champ-page">
                  <span className="deplacer">
                    <button className="discret" onClick={() => deplacer(i, -1)} disabled={i === 0} aria-label="Monter">
                      <Icone de={ArrowUp} />
                    </button>
                    <button className="discret" onClick={() => deplacer(i, 1)} disabled={i === champs.length - 1} aria-label="Descendre">
                      <Icone de={ArrowDown} />
                    </button>
                  </span>
                  <span className="nom-champ">
                    <Icone de={ICONES[c.colonne.type]} />
                    {c.colonne.nom}
                  </span>
                  <Choix
                    valeur={c.affichage}
                    desactive={enOnglet}
                    entrees={AFFICHAGES.map((a) => ({ valeur: a, libelle: LIBELLES_AFFICHAGE[a] }))}
                    libelle={`Affichage de ${c.colonne.nom}`}
                    changer={(v) => ecrireChamps(champs.map((x) => (x === c ? { ...x, affichage: v as Affichage } : x)))}
                  />
                  {c.colonne.type === 'relation' && (
                    <label className="en-onglet">
                      <input
                        type="checkbox"
                        role="switch"
                        className="interrupteur"
                        checked={enOnglet}
                        onChange={(e) =>
                          modifier({
                            onglets: ongletsDe(
                              e.target.checked
                                ? [...relationsOnglet, { relation: c.colonne.cle, colonnes: [] }]
                                : relationsOnglet.filter((r) => r.relation !== c.colonne.cle),
                              corps,
                              taches,
                            ),
                          })
                        }
                      />
                      en onglet
                    </label>
                  )}
                </div>
              )
            })}
            </Section>
            <Section>
              <Interrupteur
                libelle="Contenu (corps de la page) dans son propre onglet"
                coche={corps}
                changer={(v) => modifier({ onglets: ongletsDe(relationsOnglet, v, taches) })}
              />
            </Section>
            {tachesActives && (
            <Section titre="Tâches" aide="Les cases à cocher du contenu, rassemblées dans un onglet. Cocher depuis l’onglet écrit la case dans le contenu.">
              <Interrupteur
                libelle="Onglet Tâches"
                coche={taches !== null}
                changer={(v) => modifier({ onglets: ongletsDe(relationsOnglet, corps, v ? { type: 'taches' } : null) })}
              />
              {taches && (
                <Interrupteur
                  libelle="Ajouter les tâches des lignes liées"
                  coche={taches.liees !== undefined}
                  desactive={premiereRelation === undefined}
                  changer={(v) =>
                    modifier({ onglets: ongletsDe(relationsOnglet, corps, v && premiereRelation ? { type: 'taches', liees: { relation: premiereRelation, champs: [] } } : { type: 'taches' }) })
                  }
                />
              )}
              {taches?.liees && (
                <ReglageContenus schema={schema} niveau={taches.liees} changer={(n) => modifier({ onglets: ongletsDe(relationsOnglet, corps, { type: 'taches', liees: n }) })} />
              )}
            </Section>
            )}
            <Section titre="Contenus liés" aide="Sous le corps, le contenu des lignes liées, dépliable et modifiable sur place. Chaque texte reste dans le fichier de sa ligne.">
              <Interrupteur
                libelle="Afficher le contenu des lignes liées"
                coche={mep.contenus !== undefined}
                desactive={premiereRelation === undefined}
                changer={(v) => modifier({ contenus: v && premiereRelation ? { relation: premiereRelation, champs: [] } : null })}
              />
              {mep.contenus && <ReglageContenus schema={schema} niveau={mep.contenus} changer={(n) => modifier({ contenus: n })} />}
            </Section>
          </div>
        </Flottant>
      )}
    </>
  )
}
