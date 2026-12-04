import type { CSSProperties } from 'react'

// Couleurs des options de select (noms stockés dans `_schema.yaml`).
const NOMS = ['gris', 'marron', 'orange', 'jaune', 'vert', 'bleu', 'violet', 'rose', 'rouge']

/** Couleurs d'une option : variables CSS du `:root` de `app.css` (`--option-bleu`, `--option-bleu-texte`), qui suivent le thème. */
const PALETTE: Record<string, { fond: string; texte: string }> = Object.fromEntries(
  NOMS.map((n) => [n, { fond: `var(--option-${n})`, texte: `var(--option-${n}-texte)` }]),
)

export function couleurOption(couleur: string | undefined) {
  return PALETTE[couleur ?? 'gris'] ?? PALETTE.gris!
}

/**
 * Barre colorée (vues temporelles) : la couleur nommée passe par des variables
 * CSS, que `app.css` utilise pour le fond, le texte et le bord.
 */
export function styleCouleur(couleur: string | undefined): CSSProperties | undefined {
  if (!couleur) return undefined
  const c = couleurOption(couleur)
  return { '--barre-fond': c.fond, '--barre-texte': c.texte } as CSSProperties
}
