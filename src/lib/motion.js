/**
 * Small motion helpers that pair with the classes in index.css. No library:
 * CSS does the animating, these only add a class at the right moment.
 */

export const reducedMotion = () => {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
};

/** onLoad for an <img className="sp-img-fade">: fade it in once it has arrived. */
export const fadeInOnLoad = (event) => {
  event?.currentTarget?.classList?.add('sp-img-in');
};

let observer = null;
const seen = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

function revealObserver() {
  if (observer) return observer;
  observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('sp-reveal-in');
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -8% 0px' });
  return observer;
}

/**
 * ref={revealRef}: the block fades up once when it first scrolls into view.
 * Only blocks that start below the first screen are hidden, so nothing that
 * is already visible ever flashes; without IntersectionObserver or with
 * "reduce motion" on, nothing happens and the block simply shows.
 */
export function revealRef(el) {
  if (!el || !seen || seen.has(el)) return;
  seen.add(el);
  if (typeof IntersectionObserver === 'undefined' || reducedMotion()) return;
  const top = el.getBoundingClientRect().top;
  if (top < (window.innerHeight || 0)) return;
  el.classList.add('sp-reveal-armed');
  revealObserver().observe(el);
}
