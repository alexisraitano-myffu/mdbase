import { useEffect, useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'
import { ouvrirAdresse } from '../adapters/tauri/bureau'
import { aChercher, annonceVisible, chercherVersion, garderSuivi, installerVersion, lireSuivi, PAGE_VERSIONS, versionInstallee, type SuiviVersions } from '../adapters/tauri/maj'
import { aujourdhui } from '../adapters/navigateur'
import type { DepotEspace } from '../core/depot-espace'
import { Icone } from './icones'
import { Interrupteur, Section } from './reglages'
import { useAujourdhui } from './useAujourdhui'

// Nouvelles versions de l'app de bureau (spec §17) : une annonce en bas à
// droite, avec de quoi installer sans quitter l'app, et le réglage qui la coupe
// dans le menu Affichage. Rien de tout ça dans le navigateur.

type Etape = { type: 'repos' } | { type: 'recherche' } | { type: 'resultat'; texte: string } | { type: 'telechargement'; pourcent: number } | { type: 'installation' } | { type: 'echec'; raison: string }
type EtatVersions = { version: string | null; suivi: SuiviVersions; etape: Etape }

let courant: EtatVersions = { version: null, suivi: lireSuivi(), etape: { type: 'repos' } }
const abonnes = new Set<() => void>()
const poser = (m: Partial<EtatVersions>) => {
  courant = { ...courant, ...m }
  if (m.suivi) garderSuivi(m.suivi)
  for (const f of abonnes) f()
}
const useVersions = () =>
  useSyncExternalStore(
    (f) => {
      abonnes.add(f)
      return () => abonnes.delete(f)
    },
    () => courant,
  )

const enCours = () => courant.etape.type === 'recherche' || courant.etape.type === 'telechargement' || courant.etape.type === 'installation'

/** `demandee` : lancée à la main, dont on dit le résultat ; celle du jour échoue en silence (hors ligne, GitHub bloqué). */
async function chercher(demandee: boolean) {
  if (enCours()) return
  poser({ etape: { type: 'recherche' } })
  try {
    const version = courant.version ?? (await versionInstallee())
    const annonce = await chercherVersion()
    const { annonce: _, repousseeLe, ...reste } = courant.suivi
    poser({
      version,
      suivi: { ...reste, chercheLe: aujourdhui(), ...(!demandee && repousseeLe && { repousseeLe }), ...(annonce && { annonce: { ...annonce, depuis: version } }) },
      etape: demandee ? { type: 'resultat', texte: annonce ? `La version ${annonce.version} est disponible.` : 'mdbase est à jour.' } : { type: 'repos' },
    })
  } catch {
    poser({ etape: demandee ? { type: 'resultat', texte: 'GitHub ne répond pas : réessaie plus tard.' } : { type: 'repos' } })
  }
}

async function installer(espace: DepotEspace | null) {
  if (enCours()) return
  poser({ etape: { type: 'telechargement', pourcent: 0 } })
  try {
    await installerVersion(
      (pourcent) => poser({ etape: { type: 'telechargement', pourcent } }),
      async () => {
        poser({ etape: { type: 'installation' } })
        await espace?.toutEcrire()
      },
    )
  } catch (e) {
    poser({ etape: { type: 'echec', raison: e instanceof Error ? e.message : String(e) } })
  }
}

export function AnnonceVersion({ espace }: { espace: DepotEspace | null }) {
  const { version, suivi, etape } = useVersions()
  const jour = useAujourdhui()
  useEffect(() => {
    if (courant.version === null) void versionInstallee().then((v) => poser({ version: v }))
  }, [])
  // Au lancement, puis au changement de jour d'une app laissée ouverte.
  useEffect(() => {
    if (aChercher(courant.suivi, jour)) void chercher(false)
  }, [jour, suivi.actif])

  const annonce = version === null ? null : annonceVisible(suivi, jour, version)
  if (!annonce) return null
  const occupe = etape.type === 'telechargement' || etape.type === 'installation'
  const telecharger = () => ouvrirAdresse(PAGE_VERSIONS)
  return (
    <div className="annonce-version" role="status">
      <Icone de={Download} taille={16} />
      <div>
        <strong>mdbase {annonce.version} est disponible</strong>
        {etape.type === 'telechargement' && <p className="discret">Téléchargement : {etape.pourcent} %. Tu peux continuer à travailler.</p>}
        {etape.type === 'installation' && <p className="discret">Installation, mdbase va redémarrer.</p>}
        {etape.type === 'echec' && <p className="invalide">Mise à jour impossible, rien n’a changé ({etape.raison}).</p>}
        {!occupe && etape.type !== 'echec' && <p className="discret">{annonce.installable ? `Tu as la ${version}. L’app redémarre après l’installation.` : `Tu as la ${version}. Cette copie se remplace à la main.`}</p>}
        {!occupe && (
          <div className="boutons">
            <button className="discret" onClick={() => poser({ suivi: { ...suivi, repousseeLe: jour }, etape: { type: 'repos' } })}>
              Plus tard
            </button>
            {annonce.installable && etape.type === 'echec' && <button onClick={telecharger}>Télécharger</button>}
            <button className="principal" onClick={annonce.installable ? () => void installer(espace) : telecharger}>
              {annonce.installable ? (etape.type === 'echec' ? 'Réessayer' : 'Mettre à jour') : 'Télécharger'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Section du menu Affichage : la version installée, l'interrupteur, et chercher tout de suite. */
export function ReglageVersions() {
  const { version, suivi, etape } = useVersions()
  return (
    <Section titre={version ? `mdbase ${version}` : 'mdbase'} aide="Une fois par jour, l’app demande à GitHub le numéro de la dernière version. Rien de ton dossier n’est envoyé.">
      <Interrupteur libelle="Annoncer les nouvelles versions" coche={suivi.actif} changer={(v) => poser({ suivi: { ...suivi, actif: v } })} />
      {suivi.actif && (
        <button className="option" disabled={enCours()} onClick={() => void chercher(true)}>
          {etape.type === 'recherche' ? 'Recherche…' : 'Vérifier maintenant'}
        </button>
      )}
      {etape.type === 'resultat' && <p className="discret aide-reglage" role="status">{etape.texte}</p>}
    </Section>
  )
}
