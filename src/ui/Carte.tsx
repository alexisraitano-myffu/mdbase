import type { LigneChargee } from '../core/base'
import { natureDe, type Colonne, type Schema } from '../core/schema'
import type { Cellule } from '../core/valeurs'
import { ValeurCompacte } from './cellules'

type Props = {
  base: string
  schema: Schema
  ligne: LigneChargee
  /** Champs affichés sous le titre (spec §7, `champs_carte`). */
  champs: Colonne[]
  apercuCorps?: boolean
  sortira?: boolean
  ouvrir: () => void
}

/** Carte d'une ligne : titre, champs choisis, et en option le début du corps. */
export function Carte({ base, schema, ligne, champs, apercuCorps, sortira, ouvrir }: Props) {
  const t = ligne.cellules[schema.champTitre]
  const titre = t?.etat === 'ok' && String(t.valeur) !== '' ? String(t.valeur) : 'Sans titre'
  const apercu = apercuCorps ? debutDuCorps(ligne.corps) : ''
  return (
    <div
      className={`carte ${sortira ? 'sortira' : ''}`}
      onClick={ouvrir}
      title={sortira ? 'Sortira de la vue au prochain rafraîchissement' : undefined}
    >
      <div className={`titre-carte ${titre === 'Sans titre' ? 'discret' : ''}`}>{titre}</div>
      {champs.map((c) => (
        <ChampCarte key={c.cle} base={base} ligne={ligne} colonne={c} />
      ))}
      {apercu && <div className="apercu-corps">{apercu}</div>}
    </div>
  )
}

/**
 * Un nombre, une date ou un texte ne disent pas ce qu'ils sont (« 24 », « 15/10/2026 ») :
 * le nom du champ les précède. Les pastilles (options, liens) se lisent seules, et une
 * case cochée porte déjà son nom.
 */
const avecLibelle = (c: Colonne) => c.type !== 'checkbox' && natureDe(c) !== 'choix' && natureDe(c) !== 'liste'

const estVide = (c: Cellule | undefined) => !c || (c.etat === 'ok' && (c.valeur === '' || c.valeur === null || (Array.isArray(c.valeur) && c.valeur.length === 0)))

/** Un champ d'une carte, d'un événement du calendrier ou d'une barre de timeline : son nom quand la valeur ne dit pas ce qu'elle est, puis la valeur. */
export function ChampCarte({ base, ligne, colonne, enLigne, sansLibelle }: { base: string; ligne: LigneChargee; colonne: Colonne; enLigne?: boolean; sansLibelle?: boolean }) {
  const Balise = enLigne ? 'span' : 'div'
  return (
    <Balise className="champ-carte">
      {!sansLibelle && avecLibelle(colonne) && !estVide(ligne.cellules[colonne.cle]) && <span className="libelle-champ">{colonne.nom}</span>}
      <ValeurCompacte base={base} ligne={ligne} colonne={colonne} />
    </Balise>
  )
}

/** Premières lignes du corps, sans la syntaxe Markdown la plus visible. */
function debutDuCorps(corps: string): string {
  return corps
    .split('\n')
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ x]\]\s+)?|>\s?|\d+\.\s+)/, '').replace(/[*_`~]/g, '').trim())
    .filter((l) => l !== '')
    .slice(0, 3)
    .join(' · ')
}
