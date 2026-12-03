/** Utilitaires pour les composants de messages (boutons, menus), y compris dans les conteneurs Components V2. */

const INTERACTIVE = new Set([2, 3, 5, 6, 7, 8]); // bouton, menus de selection
const LINK_STYLE = 5;

type Node = { type?: number; style?: number; disabled?: boolean; components?: Node[]; accessory?: Node };

function disable(node: Node): void {
  if (node.type !== undefined && INTERACTIVE.has(node.type) && node.style !== LINK_STYLE) node.disabled = true;
  node.components?.forEach(disable);
  if (node.accessory) disable(node.accessory);
}

/**
 * Copie des composants d'un message avec tous les boutons et menus desactives (les boutons lien restent
 * cliquables). Sert a figer une carte une fois la decision prise (candidature, appel...).
 */
export function disabledComponents(components: readonly { toJSON(): unknown }[]): unknown[] {
  return components.map((c) => {
    const json = structuredClone(c.toJSON()) as Node;
    disable(json);
    return json;
  });
}
