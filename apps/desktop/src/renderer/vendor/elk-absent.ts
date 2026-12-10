/**
 * Stands in for `elkjs/lib/elk.bundled.js` inside mermaid (Fase 2.2a, alias in vite.config.ts).
 *
 * elkjs is "EPL-2.0 OR GPL-3.0-or-later" and the bundle stays free of copyleft npm packages
 * (scripts/notices.mjs). Mermaid only uses it for diagrams that ask for the ELK layout by hand
 * (`layout: elk` in their config); every other diagram uses dagre and is not affected. Those few
 * get this message instead of a drawing, and the block shows it with their source.
 */
export default class ElkAbsent {
  layout(): Promise<never> {
    return Promise.reject(
      new Error(
        'The ELK layout is not included in Varen Studio. Remove "layout: elk" to draw this diagram with the default layout.',
      ),
    );
  }
  knownLayoutAlgorithms(): Promise<never[]> {
    return Promise.resolve([]);
  }
  knownLayoutOptions(): Promise<never[]> {
    return Promise.resolve([]);
  }
  knownLayoutCategories(): Promise<never[]> {
    return Promise.resolve([]);
  }
  terminateWorker(): void {}
}
