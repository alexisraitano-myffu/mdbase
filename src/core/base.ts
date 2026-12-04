import { enParallele, FichierIntrouvable, joindre, type AdaptateurFichiers } from './fichiers'
import { estConfiguration } from './espace'
import { lireLigne, reecrireLigne, type Ligne, type Modifications } from './ligne'
import { lireSchema, type Schema } from './schema'

export type FichierNonReconnu = { chemin: string; raison: string }

/** Une ligne chargée, avec la date de modification lue (pour l'écriture sûre). */
export type LigneChargee = Ligne & { date: number }

export type BaseChargee = {
  schema: Schema
  /** Toutes les lignes lues, dans l'ordre des fichiers. Un id en double donne deux lignes. */
  lignes: LigneChargee[]
  nonReconnus: FichierNonReconnu[]
  avertissements: string[]
}

export type ChargementBase = { ok: true; base: BaseChargee } | { ok: false; raison: string }

export async function chargerBase(adaptateur: AdaptateurFichiers, idBase: string): Promise<ChargementBase> {
  let texteSchema: string
  try {
    texteSchema = await adaptateur.lire(joindre(idBase, '_schema.yaml'))
  } catch (e) {
    if (e instanceof FichierIntrouvable) return { ok: false, raison: 'pas de _schema.yaml' }
    throw e
  }
  const { schema, avertissements } = lireSchema(texteSchema, idBase)
  if (!schema) return { ok: false, raison: avertissements.join(' ; ') }

  const lignes: LigneChargee[] = []
  const nonReconnus: FichierNonReconnu[] = []
  const chemins = (await adaptateur.lister(idBase))
    .filter((e) => e.type === 'fichier' && !estConfiguration(e.nom) && e.nom.endsWith('.md'))
    .map((e) => joindre(idBase, e.nom))
  // Fichiers lus de front, rangés dans l'ordre de la liste.
  const lus = await enParallele(chemins, async (chemin) => ({ chemin, date: await adaptateur.dateModification(chemin), texte: await adaptateur.lire(chemin) }))
  for (const { chemin, date, texte } of lus) {
    const lecture = lireLigne(chemin, texte, schema)
    if (lecture.ok) lignes.push({ ...lecture.ligne, date })
    else nonReconnus.push({ chemin, raison: lecture.raison })
  }
  return { ok: true, base: { schema, lignes, nonReconnus, avertissements } }
}

/**
 * Écrit des modifications sur une ligne (spec §4, « écriture sûre ») : si le
 * fichier a changé sur le disque depuis la lecture, il est relu et seules les
 * modifications demandées sont réappliquées sur la version du disque.
 *
 * Renvoie la ligne à jour, ou une erreur si le fichier n'est plus une ligne lisible.
 */
export async function enregistrerLigne(
  adaptateur: AdaptateurFichiers,
  schema: Schema,
  ligne: LigneChargee,
  modifs: Modifications,
  corps?: string,
  /** Écrit dans `_modifie` (spec §3) ; omis pour les réécritures liées au schéma. */
  horodatage?: string,
): Promise<LigneChargee> {
  const dateDisque = await adaptateur.dateModification(ligne.chemin)
  const source = dateDisque === ligne.date ? ligne.source : await adaptateur.lire(ligne.chemin)
  const texte = reecrireLigne(source, schema, modifs, corps, horodatage)
  await adaptateur.ecrire(ligne.chemin, texte)
  const relue = lireLigne(ligne.chemin, texte, schema)
  if (!relue.ok) throw new Error(`Relecture impossible après écriture : ${relue.raison}`)
  return { ...relue.ligne, date: await adaptateur.dateModification(ligne.chemin) }
}

/**
 * Lignes changées sur place entre deux états d'une même base : même nombre de
 * lignes, et chaque ligne changée garde son id et sa place. `null` si des
 * lignes ont été ajoutées, retirées ou déplacées. Une ligne non modifiée est
 * reconnue à son identité (`DepotBase` garde l'objet tant qu'elle ne change pas).
 */
export function changeesSurPlace<L extends { id: string }>(avant: readonly L[], apres: readonly L[]): { avant: L; apres: L }[] | null {
  if (avant === apres) return []
  if (avant.length !== apres.length) return null
  const r: { avant: L; apres: L }[] = []
  for (let i = 0; i < apres.length; i++) {
    const a = avant[i]!
    const b = apres[i]!
    if (a === b) continue
    if (a.id !== b.id) return null
    r.push({ avant: a, apres: b })
  }
  return r
}
