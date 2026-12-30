// What this page adds to the right-click menu of the desktop app. That menu belongs to the
// window (`desktop/main.ts`), which asks here what was clicked. A browser never asks.

interface Offer {
  label: string;
  run: () => void;
}
let offers: Offer[] = [];
let fresh = false;

declare global {
  interface Window {
    frontMatterMenu?: { labels: () => string[]; run: (index: number) => void };
  }
}

if (typeof window !== 'undefined') {
  // Before the place that was clicked can say something: what an earlier click offered is over.
  window.addEventListener('contextmenu', () => ((offers = []), (fresh = true)), true);
  window.frontMatterMenu = {
    labels() {
      // Asked once for every click: one in a frame of another site is not heard here.
      const labels = fresh ? offers.map((o) => o.label) : [];
      fresh = false;
      return labels;
    },
    run: (index) => offers[index]?.run(),
  };
}

/** Call this while a `contextmenu` event is handled. */
export const offerInMenu = (label: string, run: () => void) => void offers.push({ label, run });
