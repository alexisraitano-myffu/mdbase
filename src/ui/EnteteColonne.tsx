import { useRef, useState } from 'react'
import type { DepotBase } from '../core/depot-base'
import { TYPES_CREABLES, type DepotEspace, type TypeCreable } from '../core/depot-espace'
import { calculsPour } from '../core/calcul'
import { avecHeure, CALCULS, nomSource, TYPES_HORODATAGE, type Calcul, type Colonne, type ColonneChoix, type ColonneHorodatage, type ColonneRelation, type ColonneRollup } from '../core/schema'
import { useLancer } from './actions'
import { useEspace } from './contexte-espace'
import { EditeurFormule } from './EditeurFormule'
import { Flottant } from './flottant'
import { ArrowRight, ChevronRight, Clock, Pencil, Plus, TriangleAlert, X } from 'lucide-react'
import { Icone, ICONES } from './icones'
import { Pastille } from './cellules'
import { Choix } from './Choix'
import { Interrupteur, Reglage } from './reglages'

export const NOMS_TYPES: Record<TypeCreable, string> = {
  text: 'Texte',
  number: 'Nombre',
  date: 'Date',
  checkbox: 'Case à cocher',
  select: 'Sélection',
  multiselect: 'Sélection multiple',
  url: 'Lien',
}

export const NOMS_HORODATAGE: Record<ColonneHorodatage['type'], string> = { created: 'Créé le', modified: 'Modifié le' }

type Props = { espace: DepotEspace; base: string; depot: DepotBase; colonne: Colonne }

/** Menu d'une colonne : renommer, utiliser comme titre, supprimer (spec §5). */
export function MenuColonne({
  espace,
  base,
  depot,
  colonne,
  fermer,
  ancre,
  masquer,
}: Props & { fermer: () => void; ancre: HTMLElement | null; /** Masque la colonne dans la vue courante. */ masquer?: (() => void) | undefined }) {
  const lancer = useLancer()
  const [nom, setNom] = useState(colonne.nom)
  const [confirmer, setConfirmer] = useState(false)
  const [formule, setFormule] = useState(false)
  const [options, setOptions] = useState(false)
  // Suit le clic tout de suite, sans attendre l'écriture du schéma.
  const [heure, setHeure] = useState(avecHeure(colonne))
  const estTitre = colonne.cle === depot.schema.champTitre

  const renommer = () => {
    if (nom.trim() !== '' && nom !== colonne.nom) void lancer(espace.renommerColonne(base, colonne.cle, nom.trim()))
    fermer()
  }

  if (formule && colonne.type === 'formula') {
    return (
      <Flottant ancre={ancre} fermer={fermer} garderOuvert>
        <div className="titre-panneau">Formule « {colonne.nom} »</div>
        <EditeurFormule
          espace={espace}
          base={base}
          formule={colonne}
          annuler={fermer}
          enregistrer={(expression) => {
            void lancer(espace.modifierFormule(base, colonne.cle, expression))
            fermer()
          }}
        />
      </Flottant>
    )
  }

  if (options && (colonne.type === 'select' || colonne.type === 'multiselect')) {
    return <OptionsColonne espace={espace} base={base} depot={depot} colonne={colonne} fermer={fermer} ancre={ancre} />
  }

  if (confirmer) {
    const touchees = depot.lignes().filter((l) => colonne.cle in l.cellules).length
    const dependants = espace.dependants(base, colonne.cle)
    return (
      <Flottant ancre={ancre} fermer={fermer}>
        <div className="confirmation">
          <strong>Supprimer « {colonne.nom} » ?</strong>
          <p>
            {colonne.type === 'relation'
              ? `La relation et sa colonne miroir dans ${espace.etat().bases.get(colonne.cible)?.depot?.schema.nom ?? colonne.cible} seront supprimées, avec tous les liens.`
              : colonne.type === 'rollup' || colonne.type === 'formula'
                ? 'Colonne calculée : aucune donnée n’est effacée.'
                : touchees === 0
                  ? 'Aucune ligne ne contient de valeur.'
                  : `Le contenu de ${touchees} ligne${touchees > 1 ? 's' : ''} sera effacé.`}
          </p>
          {dependants.length > 0 && (
            <p className="invalide">
              Ces colonnes en dépendent et passeront en erreur : {dependants.join(', ')}
            </p>
          )}
          <div className="boutons">
            <button onClick={fermer}>Annuler</button>
            <button
              className="danger"
              onClick={() => {
                void lancer(espace.supprimerColonne(base, colonne.cle))
                fermer()
              }}
            >
              Supprimer
            </button>
          </div>
        </div>
      </Flottant>
    )
  }

  // Base synchronisée : la colonne vient de la source, seul son affichage dans la vue se règle.
  const source = depot.schema.source
  if (source) {
    return (
      <Flottant ancre={ancre} fermer={fermer}>
        <div className="option discret">Colonne synchronisée depuis {nomSource(source.type)}</div>
        {masquer && !estTitre && (
          <button
            className="option"
            onClick={() => {
              masquer()
              fermer()
            }}
          >
            Masquer dans cette vue
          </button>
        )}
      </Flottant>
    )
  }

  return (
    <Flottant ancre={ancre} fermer={renommer}>
      <input
        className="recherche-option"
        autoFocus
        value={nom}
        onChange={(e) => setNom(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && renommer()}
      />
      {colonne.type === 'rollup' && <ReglagesRollup espace={espace} base={base} colonne={colonne} />}
      {colonne.type === 'date' && (
        // Ne touche que le schéma : une heure déjà écrite reste dans les lignes (spec §3).
        <Interrupteur
          icone={Clock}
          libelle="Inclure l’heure"
          coche={heure}
          changer={(v) => {
            setHeure(v)
            void lancer(espace.regleHeure(base, colonne.cle, v))
          }}
        />
      )}
      {colonne.type === 'formula' && (
        <button className="option" onClick={() => setFormule(true)}>
          <Icone de={ICONES.formula} />
          Modifier la formule…
        </button>
      )}
      {(colonne.type === 'select' || colonne.type === 'multiselect') && colonne.options.length > 0 && (
        <button className="option" onClick={() => setOptions(true)}>
          <Icone de={ICONES[colonne.type]} />
          Options…
          <Icone de={ChevronRight} className="vers" taille={14} />
        </button>
      )}
      {masquer && !estTitre && (
        <button
          className="option"
          onClick={() => {
            masquer()
            fermer()
          }}
        >
          Masquer dans cette vue
        </button>
      )}
      {colonne.type === 'text' && !estTitre && (
        <button
          className="option"
          onClick={() => {
            void lancer(espace.changerTitre(base, colonne.cle))
            fermer()
          }}
        >
          Utiliser comme titre
        </button>
      )}
      {colonne.type === 'relation' && <NettoyerLiens espace={espace} base={base} cle={colonne.cle} fermer={fermer} />}
      {estTitre ? (
        <div className="option discret">Colonne titre : choisis-en une autre pour pouvoir la supprimer</div>
      ) : (
        <button className="option danger-texte" onClick={() => setConfirmer(true)}>
          Supprimer la colonne
        </button>
      )}
    </Flottant>
  )
}

/** Options d'une colonne à choix : en renommer une, ou en retirer une, avec une option de remplacement pour les lignes qui l'ont (spec §3). */
function OptionsColonne({ espace, base, depot, colonne, fermer, ancre }: { espace: DepotEspace; base: string; depot: DepotBase; colonne: ColonneChoix; fermer: () => void; ancre: HTMLElement | null }) {
  const lancer = useLancer()
  const [aRetirer, setARetirer] = useState<string | null>(null)
  const [remplacement, setRemplacement] = useState('')
  const [aRenommer, setARenommer] = useState<string | null>(null)
  const avec = (label: string) =>
    depot.lignes().filter((l) => {
      const v = l.cellules[colonne.cle]
      return v?.etat === 'ok' && (Array.isArray(v.valeur) ? v.valeur.includes(label) : v.valeur === label)
    }).length
  if (aRenommer !== null) {
    return (
      <Flottant ancre={ancre} fermer={fermer}>
        <RenommerOption
          label={aRenommer}
          autres={colonne.options.map((o) => o.label).filter((l) => l !== aRenommer)}
          touchees={avec(aRenommer)}
          apercu={espace.apercuRenommage(base, colonne.cle, aRenommer)}
          annuler={() => setARenommer(null)}
          renommer={(nouveau) => {
            void lancer(espace.renommerOption(base, colonne.cle, aRenommer, nouveau))
            fermer()
          }}
        />
      </Flottant>
    )
  }
  if (aRetirer !== null) {
    const touchees = avec(aRetirer)
    const autres = colonne.options.filter((o) => o.label !== aRetirer)
    return (
      <Flottant ancre={ancre} fermer={fermer}>
        <div className="confirmation">
          <strong>Retirer « {aRetirer} » ?</strong>
          {touchees === 0 ? (
            <p>Aucune ligne ne l’a.</p>
          ) : (
            <>
              <p>
                {touchees} ligne{touchees > 1 ? 's l’ont' : ' l’a'}. Elle{touchees > 1 ? 's' : ''} prendr{touchees > 1 ? 'ont' : 'a'} :
              </p>
              <Choix
                valeur={remplacement}
                entrees={[{ valeur: '', libelle: 'Aucune valeur' }, ...autres.map((o) => ({ valeur: o.label, libelle: o.label, ...(o.couleur && { couleur: o.couleur }) }))]}
                libelle="Option de remplacement"
                changer={setRemplacement}
              />
            </>
          )}
          <div className="boutons">
            <button onClick={() => setARetirer(null)}>Annuler</button>
            <button
              className="danger"
              onClick={() => {
                void lancer(espace.retirerOption(base, colonne.cle, aRetirer, remplacement === '' ? undefined : remplacement))
                fermer()
              }}
            >
              Retirer
            </button>
          </div>
        </div>
      </Flottant>
    )
  }
  return (
    <Flottant ancre={ancre} fermer={fermer}>
      <div className="titre-panneau">Options de « {colonne.nom} »</div>
      {colonne.options.map((o) => (
        <div key={o.label} className="option ligne-option">
          <Pastille label={o.label} couleur={o.couleur} />
          <button className="discret renommer-option" title={`Renommer « ${o.label} »`} aria-label={`Renommer l’option « ${o.label} »`} onClick={() => setARenommer(o.label)}>
            <Icone de={Pencil} taille={13} />
          </button>
          <button className="discret" title={`Retirer « ${o.label} »`} aria-label={`Retirer l’option « ${o.label} »`} onClick={() => (setRemplacement(''), setARetirer(o.label))}>
            <Icone de={X} taille={14} />
          </button>
        </div>
      ))}
    </Flottant>
  )
}

/** Nouveau libellé d'une option : dit combien de lignes sont réécrites, ce qui suit et ce qui reste à corriger (spec §3). */
function RenommerOption(p: { label: string; autres: string[]; touchees: number; apercu: { suivis: string[]; aVerifier: string[] }; annuler: () => void; renommer: (nouveau: string) => void }) {
  const [nom, setNom] = useState(p.label)
  const nouveau = nom.trim()
  const pris = p.autres.includes(nouveau)
  const pret = nouveau !== '' && nouveau !== p.label && !pris
  return (
    <form
      className="confirmation"
      onSubmit={(e) => {
        e.preventDefault()
        if (pret) p.renommer(nouveau)
      }}
    >
      <strong>Renommer « {p.label} »</strong>
      <input className="recherche-option" autoFocus aria-label="Nouveau libellé" value={nom} onChange={(e) => setNom(e.target.value)} onFocus={(e) => e.target.select()} />
      {pris && <p className="invalide">Une option « {nouveau} » existe déjà.</p>}
      <p>{p.touchees === 0 ? 'Aucune ligne ne l’a.' : `${p.touchees} ligne${p.touchees > 1 ? 's seront réécrites' : ' sera réécrite'}, sans annulation possible.`}</p>
      {p.apercu.suivis.length > 0 && <p className="discret">Suivent aussi : {p.apercu.suivis.join(', ')}</p>}
      {p.apercu.aVerifier.length > 0 && <p className="invalide">À corriger à la main : {p.apercu.aVerifier.join(', ')}</p>}
      <div className="boutons">
        <button type="button" onClick={p.annuler}>
          Annuler
        </button>
        <button type="submit" className="principal" disabled={!pret}>
          Renommer
        </button>
      </div>
    </form>
  )
}

/** Retire d'un coup les liens cassés d'une relation (ids qui ne correspondent plus à aucune ligne). */
function NettoyerLiens({ espace, base, cle, fermer }: { espace: DepotEspace; base: string; cle: string; fermer: () => void }) {
  const n = espace.liensCasses(base, cle).reduce((total, x) => total + x.ids.length, 0)
  if (n === 0) return null
  return (
    <button
      className="option"
      title="Liens vers des lignes supprimées ou introuvables : ils sont retirés des fichiers qui les portent"
      onClick={() => {
        espace.nettoyerLiensCasses(base, cle)
        fermer()
      }}
    >
      <Icone de={TriangleAlert} />
      {n === 1 ? 'Retirer le lien cassé' : `Retirer les ${n} liens cassés`}
    </button>
  )
}

/** Relation, colonne remontée et calcul d'un rollup existant, modifiables (spec §5). */
function ReglagesRollup({ espace, base, colonne }: { espace: DepotEspace; base: string; colonne: ColonneRollup }) {
  const lancer = useLancer()
  const { etat } = useEspace()
  const schema = etat.bases.get(base)?.depot?.schema
  const relations = (schema?.colonnes ?? []).filter((c): c is ColonneRelation => c.type === 'relation')
  const relation = relations.find((r) => r.cle === colonne.relation)
  const cible = relation && etat.bases.get(relation.cible)?.depot?.schema
  const champ = cible?.colonnes.find((c) => c.cle === colonne.champ)
  const modifier = (m: Parameters<DepotEspace['modifierRollup']>[2]) => void lancer(espace.modifierRollup(base, colonne.cle, m))

  return (
    <div className="reglages-rollup">
      <Reglage libelle="Relation">
        <Choix
          valeur={colonne.relation}
          entrees={relations.map((r) => ({ valeur: r.cle, libelle: r.nom, icone: ICONES.relation }))}
          libelle="Relation"
          changer={(v) => {
            const r = relations.find((x) => x.cle === v)!
            const s = etat.bases.get(r.cible)?.depot?.schema
            const c = s && (s.colonnes.find((x) => x.cle === colonne.champ) ?? s.colonnes.find((x) => x.cle === s.champTitre))
            if (!c) return
            const calcul = calculsPour(c).includes(colonne.calcul as Calcul) ? (colonne.calcul as Calcul) : 'afficher'
            modifier({ relation: r.cle, champ: c.cle, calcul })
          }}
        />
      </Reglage>
      <Reglage libelle="Colonne">
        <Choix
          valeur={colonne.champ}
          entrees={(cible?.colonnes ?? []).map((c) => ({ valeur: c.cle, libelle: c.nom, icone: ICONES[c.type] }))}
          libelle="Colonne"
          changer={(v) => {
            const c = cible?.colonnes.find((x) => x.cle === v)
            if (!c) return
            const calcul = calculsPour(c).includes(colonne.calcul as Calcul) ? (colonne.calcul as Calcul) : 'afficher'
            modifier({ champ: c.cle, calcul })
          }}
        />
      </Reglage>
      <Reglage libelle="Calcul">
        <Choix
          valeur={colonne.calcul}
          entrees={(champ ? calculsPour(champ) : CALCULS).map((c) => ({ valeur: c, libelle: LIBELLES_CALCULS[c] }))}
          libelle="Calcul"
          changer={(v) => modifier({ calcul: v as Calcul })}
        />
      </Reglage>
    </div>
  )
}

export const LIBELLES_CALCULS: Record<Calcul, string> = {
  afficher: 'Afficher les valeurs',
  afficher_uniques: 'Afficher les valeurs uniques',
  compter: 'Compter les lignes',
  compter_valeurs: 'Compter les valeurs',
  compter_uniques: 'Compter les valeurs uniques',
  compter_vides: 'Compter les vides',
  compter_non_vides: 'Compter les non vides',
  pourcent_coches: '% cochées',
  pourcent_non_coches: '% non cochées',
  somme: 'Somme',
  moyenne: 'Moyenne',
  mediane: 'Médiane',
  min: 'Minimum',
  max: 'Maximum',
  amplitude: 'Amplitude (max − min)',
  date_plus_tot: 'Date la plus tôt',
  date_plus_tard: 'Date la plus tard',
}

type Etape =
  | { type: 'choix' }
  | { type: 'relation' }
  | { type: 'rollup-relation' }
  | { type: 'rollup-champ'; relation: ColonneRelation }
  | { type: 'rollup-calcul'; relation: ColonneRelation; champ: Colonne }
  | { type: 'formule' }

/** Bouton « + » en bout d'en-tête : nom puis type de la nouvelle colonne (relation et rollup en plusieurs étapes). */
export function AjoutColonne({ espace, base }: { espace: DepotEspace; base: string }) {
  const lancer = useLancer()
  const { etat } = useEspace()
  const ancre = useRef<HTMLDivElement>(null)
  const [ouvert, setOuvert] = useState(false)
  const [nom, setNom] = useState('')
  const [etape, setEtape] = useState<Etape>({ type: 'choix' })
  const schema = etat.bases.get(base)?.depot?.schema
  const schemaDe = (id: string) => etat.bases.get(id)?.depot?.schema

  const fermer = () => {
    setOuvert(false)
    setNom('')
    setEtape({ type: 'choix' })
  }
  const creer = (type: TypeCreable) => {
    void lancer(espace.ajouterColonne(base, nom.trim() || NOMS_TYPES[type], type))
    fermer()
  }

  // La base elle-même vient en dernier : une auto-relation (sous-tâches, spec §5).
  const autresBases = [...[...etat.bases.values()].filter((b) => b.id !== base && b.depot), ...[...etat.bases.values()].filter((b) => b.id === base && b.depot)]
  const relations = (schema?.colonnes ?? []).filter((c): c is ColonneRelation => c.type === 'relation')

  return (
    <div ref={ancre} className="cellule-entete ajout" onClick={() => setOuvert(true)} title="Ajouter une colonne">
      <Icone de={Plus} />
      {ouvert && (
        <Flottant ancre={ancre.current} fermer={fermer} garderOuvert={etape.type === 'formule'}>
          {etape.type === 'formule' && (
            <>
              <div className="titre-panneau">Formule « {nom.trim() || 'Formule'} »</div>
              <EditeurFormule
                espace={espace}
                base={base}
                annuler={fermer}
                enregistrer={(expression) => {
                  void lancer(espace.ajouterFormule(base, nom.trim() || 'Formule', expression))
                  fermer()
                }}
              />
            </>
          )}
          {etape.type === 'choix' && (
            <>
              <input
                className="recherche-option"
                autoFocus
                placeholder="Nom de la colonne"
                value={nom}
                onChange={(e) => setNom(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && creer('text')}
              />
              {TYPES_CREABLES.map((t) => (
                <button key={t} className="option" onClick={() => creer(t)}>
                  <Icone de={ICONES[t]} />
                  {NOMS_TYPES[t]}
                </button>
              ))}
              <button className="option" onClick={() => setEtape({ type: 'relation' })} disabled={autresBases.length === 0}>
                <Icone de={ICONES.relation} />
                Relation…
              </button>
              <button className="option" onClick={() => setEtape({ type: 'rollup-relation' })} disabled={relations.length === 0}>
                <Icone de={ICONES.rollup} />
                Rollup…
              </button>
              <button className="option" onClick={() => setEtape({ type: 'formule' })}>
                <Icone de={ICONES.formula} />
                Formule…
              </button>
              {TYPES_HORODATAGE.map((t) => (
                <button
                  key={t}
                  className="option"
                  onClick={() => {
                    void lancer(espace.ajouterHorodatage(base, nom.trim() || NOMS_HORODATAGE[t], t))
                    fermer()
                  }}
                >
                  <Icone de={ICONES[t]} />
                  {NOMS_HORODATAGE[t]}
                </button>
              ))}
            </>
          )}

          {etape.type === 'relation' && (
            <>
              <div className="option discret">Relier à la base :</div>
              {autresBases.map((b) => (
                <button
                  key={b.id}
                  className="option"
                  onClick={() => {
                    void lancer(espace.ajouterRelation(base, nom.trim() || schemaDe(b.id)!.nom, b.id))
                    fermer()
                  }}
                >
                  {b.id === base ? `${schemaDe(b.id)!.nom} (cette base)` : schemaDe(b.id)!.nom}
                </button>
              ))}
            </>
          )}

          {etape.type === 'rollup-relation' && (
            <>
              <div className="option discret">Via la relation :</div>
              {relations.map((r) => (
                <button key={r.cle} className="option" onClick={() => setEtape({ type: 'rollup-champ', relation: r })}>
                  {r.nom}
                  <span className="discret vers">
                    <Icone de={ArrowRight} taille={13} />
                    {schemaDe(r.cible)?.nom ?? r.cible}
                  </span>
                </button>
              ))}
            </>
          )}

          {etape.type === 'rollup-champ' && (
            <>
              <div className="option discret">Remonter la colonne de {schemaDe(etape.relation.cible)?.nom} :</div>
              {(schemaDe(etape.relation.cible)?.colonnes ?? []).map((c) => (
                <button
                  key={c.cle}
                  className="option"
                  onClick={() => setEtape({ type: 'rollup-calcul', relation: etape.relation, champ: c })}
                >
                  <Icone de={ICONES[c.type]} />
                  {c.nom}
                </button>
              ))}
            </>
          )}

          {etape.type === 'rollup-calcul' && (
            <>
              <div className="option discret">Calcul sur « {etape.champ.nom} » :</div>
              {calculsPour(etape.champ).map((calcul) => (
                <button
                  key={calcul}
                  className="option"
                  onClick={() => {
                    const defaut = `${LIBELLES_CALCULS[calcul]} ${etape.champ.nom}`
                    void lancer(espace.ajouterRollup(base, nom.trim() || defaut, etape.relation.cle, etape.champ.cle, calcul))
                    fermer()
                  }}
                >
                  {LIBELLES_CALCULS[calcul]}
                </button>
              ))}
            </>
          )}
        </Flottant>
      )}
    </div>
  )
}
