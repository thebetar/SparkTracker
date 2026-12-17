import { createTracker } from './tracker.js';

(function () {
    const tracker = createTracker();

    // The script may be added after the window load event already fired (async/deferred snippets)
    if (document.readyState === 'complete') {
        tracker.start();
    } else {
        window.addEventListener('load', () => tracker.start(), { once: true });
    }
})();
