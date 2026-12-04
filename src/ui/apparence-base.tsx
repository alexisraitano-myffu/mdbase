import {
  BookOpen,
  Briefcase,
  Building2,
  Bug,
  Calendar,
  ChartLine,
  Clock,
  FileText,
  Flag,
  FolderKanban,
  Globe,
  GraduationCap,
  Heart,
  House,
  Layers,
  Lightbulb,
  Mail,
  MapPin,
  Package,
  Rocket,
  ShoppingCart,
  SquareCheck,
  Star,
  Table2,
  Tag,
  Target,
  Ticket,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { COULEURS } from '../core/couleurs'
import { Icone } from './icones'

// Apparence d'une base (spec §3, `icone` et `couleur` de `_schema.yaml`) :
// une pastille devant son nom, pour la reconnaître d'un coup d'œil dans la
// barre latérale et en tête de ses vues. Sans réglage : son initiale, en gris.

/** Icônes proposées, par leur nom Lucide (celui écrit dans le fichier). */
export const ICONES_BASES: readonly (readonly [string, LucideIcon])[] = [
  ['table-2', Table2],
  ['folder-kanban', FolderKanban],
  ['square-check', SquareCheck],
  ['users', Users],
  ['building-2', Building2],
  ['briefcase', Briefcase],
  ['calendar', Calendar],
  ['clock', Clock],
  ['file-text', FileText],
  ['book-open', BookOpen],
  ['target', Target],
  ['flag', Flag],
  ['rocket', Rocket],
  ['lightbulb', Lightbulb],
  ['bug', Bug],
  ['ticket', Ticket],
  ['package', Package],
  ['shopping-cart', ShoppingCart],
  ['wallet', Wallet],
  ['chart-line', ChartLine],
  ['layers', Layers],
  ['tag', Tag],
  ['star', Star],
  ['heart', Heart],
  ['map-pin', MapPin],
  ['mail', Mail],
  ['house', House],
  ['globe', Globe],
  ['graduation-cap', GraduationCap],
  ['wrench', Wrench],
]
const PAR_NOM = new Map(ICONES_BASES)

/** Une couleur que l'espace connaît, sinon le gris. */
const couleurConnue = (c: string | undefined) => (c && (COULEURS as readonly string[]).includes(c) ? c : 'gris')

const initiale = (nom: string) => (nom.trim()[0] ?? '?').toLocaleUpperCase('fr')

export type Apparence = { nom: string; icone?: string; couleur?: string }

/** Pastille d'une base : son icône (ou son initiale) sur sa couleur. */
export function PastilleBase({ nom, icone, couleur, grande }: Apparence & { grande?: boolean }) {
  const dessin = icone ? PAR_NOM.get(icone) : undefined
  const c = couleurConnue(couleur)
  return (
    // L'initiale passe par CSS (`attr(data-initiale)`) : hors du texte de l'entrée, qui reste le nom seul.
    <span
      className={`pastille-base ${grande ? 'grande' : ''}`}
      style={{ background: `var(--option-${c})`, color: `var(--option-${c}-texte)` }}
      data-initiale={dessin ? undefined : initiale(nom)}
      aria-hidden="true"
    >
      {dessin && <Icone de={dessin} taille={grande ? 18 : 13} />}
    </span>
  )
}

/** Choix de l'icône et de la couleur d'une base : chaque clic s'écrit aussitôt dans `_schema.yaml`. */
export function ChoixApparence(p: Apparence & { changer: (a: { icone?: string | null; couleur?: string | null }) => void }) {
  const c = couleurConnue(p.couleur)
  return (
    <div className="choix-apparence" role="dialog" aria-label={`Icône et couleur de ${p.nom}`} onClick={(e) => e.stopPropagation()}>
      <div className="titre-apparence">Couleur</div>
      <div className="couleurs-apparence">
        {COULEURS.map((nom) => (
          <button
            key={nom}
            className={`nuance-apparence ${nom === c ? 'choisie' : ''}`}
            style={{ background: `var(--option-${nom})`, color: `var(--option-${nom}-texte)` }}
            aria-label={nom}
            aria-pressed={nom === c}
            title={nom}
            onClick={() => p.changer({ couleur: nom === 'gris' ? null : nom })}
          />
        ))}
      </div>
      <div className="titre-apparence">Icône</div>
      <div className="icones-apparence">
        <button className={`icone-apparence ${!p.icone ? 'choisie' : ''}`} aria-label="Initiale" aria-pressed={!p.icone} title="Initiale du nom" onClick={() => p.changer({ icone: null })}>
          {initiale(p.nom)}
        </button>
        {ICONES_BASES.map(([nom, dessin]) => (
          <button key={nom} className={`icone-apparence ${p.icone === nom ? 'choisie' : ''}`} aria-label={nom} aria-pressed={p.icone === nom} title={nom} onClick={() => p.changer({ icone: nom })}>
            <Icone de={dessin} taille={16} />
          </button>
        ))}
      </div>
    </div>
  )
}
