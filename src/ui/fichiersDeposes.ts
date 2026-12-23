import { convertirFichier } from '../adapters/conversion/convertir'

/**
 * Convertit en Markdown des fichiers déposés (inbox, documents) et range chacun
 * par `ranger`. Renvoie ce qu'il faut dire : limites de la conversion, échecs.
 */
export async function rangerFichiers(fichiers: readonly File[], ranger: (d: { titre: string; texte: string; source: string }) => Promise<unknown>): Promise<string[]> {
  const dites: string[] = []
  for (const f of fichiers) {
    try {
      const c = await convertirFichier(f.name, new Uint8Array(await f.arrayBuffer()))
      if (c.texte.trim() === '') dites.push(`${f.name} : aucun texte lu, non ajouté.`)
      else {
        await ranger({ titre: c.titre, texte: c.texte, source: f.name })
        dites.push(...c.avertissements.map((a) => `${f.name} : ${a}.`))
      }
    } catch (e) {
      dites.push(`${f.name} : ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return dites
}
