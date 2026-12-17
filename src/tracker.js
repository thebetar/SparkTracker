import { Event, startNewPage, cleanUrl } from './event.js';

const CLICK_SELECTOR = 'button, a, input[type="button"], input[type="submit"]';
const BOT_PATTERN = /bot|crawl|spider|headless|lighthouse|pagespeed|prerender|phantom|puppeteer|playwright|selenium|curl|python-requests|axios/i;

const SCROLL_MILESTONES = [
    { type: 'pixel', value: 100 },
    { type: 'pixel', value: 500 },
    { type: 'percentage', value: 25 },
    { type: 'percentage', value: 50 },
    { type: 'percentage', value: 75 },
    { type: 'percentage', value: 100 }
];

/**
 * Skips bots, automated browsers, prerenders and visitors who asked not to be tracked.
 */
export function shouldTrack(nav = navigator, doc = document) {
    if (nav.doNotTrack === '1' || nav.doNotTrack === 'yes' || nav.globalPrivacyControl === true) {
        return false;
    }

    if (nav.webdriver || BOT_PATTERN.test(nav.userAgent || '')) {
        return false;
    }

    return doc.visibilityState !== 'prerender';
}

function getNavigationTiming() {
    try {
        const entry = performance.getEntriesByType('navigation')[0];

        if (!entry) {
            return undefined;
        }

        return {
            ttfb: Math.round(entry.responseStart),
            dom_ready: Math.round(entry.domContentLoadedEventEnd),
            nav_type: entry.type
        };
    } catch (e) {
        return undefined;
    }
}

export function createTracker() {
    const cleanups = [];
    let page = null;

    function listen(target, type, handler, options) {
        target.addEventListener(type, handler, options);
        cleanups.push(() => target.removeEventListener(type, handler, options));
    }

    function resetPage() {
        page = {
            url: window.location.href,
            key: cleanUrl(window.location.href),
            startedAt: Date.now(),
            activeMs: 0,
            visibleSince: document.visibilityState === 'hidden' ? null : Date.now(),
            maxScroll: 0,
            milestones: new Set(),
            endSent: false
        };

        startNewPage();
    }

    function pauseClock() {
        if (page.visibleSince) {
            page.activeMs += Date.now() - page.visibleSince;
            page.visibleSince = null;
        }
    }

    // Seconds the page was actually visible, so a tab left open overnight does not count as a 9 hour visit
    function activeSeconds() {
        const running = page.visibleSince ? Date.now() - page.visibleSince : 0;
        return Math.round((page.activeMs + running) / 1000);
    }

    function elapsedSeconds() {
        return Math.round((Date.now() - page.startedAt) / 1000);
    }

    function emit(name, { scroll = 0, duration = activeSeconds(), element = null, form = null, extra = {} } = {}) {
        new Event(name, scroll, duration, element, form, {
            url: page.url,
            extra: { elapsed: elapsedSeconds(), ...extra }
        }).send();
    }

    function sendPageLoad(spa) {
        const timing = spa ? undefined : getNavigationTiming();
        const scrollable = document.documentElement.scrollHeight > window.innerHeight;

        emit('page_load', { duration: 0, extra: { spa, scrollable, ...(timing ? { perf: timing } : {}) } });
    }

    function endPage(reason) {
        if (page.endSent) {
            return;
        }

        page.endSent = true;
        emit('session_end', { scroll: page.maxScroll, extra: { reason } });
    }

    function onClick(event) {
        const target = event.target && event.target.closest ? event.target.closest(CLICK_SELECTOR) : null;

        if (!target) {
            return;
        }

        // Submit buttons inside a form are reported by the submit listener
        if (target.type === 'submit' && target.closest('form')) {
            return;
        }

        emit('button_click', { scroll: page.maxScroll, element: target });
    }

    function onSubmit(event) {
        const form = event.target;

        if (!form || form.tagName !== 'FORM') {
            return;
        }

        emit('form_submit', { scroll: page.maxScroll, element: event.submitter || null, form });
    }

    function onScroll() {
        const scrollable = document.documentElement.scrollHeight - window.innerHeight;
        const scrollTop = Math.max(0, window.scrollY);
        // A page that does not scroll has no meaningful percentage, so it fires no percentage milestones
        const percentage = scrollable > 0 ? Math.round((scrollTop / scrollable) * 100) : null;

        page.maxScroll = Math.max(page.maxScroll, scrollTop);

        SCROLL_MILESTONES.forEach(milestone => {
            const key = `${milestone.type}-${milestone.value}`;

            if (page.milestones.has(key)) {
                return;
            }

            const reached = milestone.type === 'pixel'
                ? scrollTop >= milestone.value
                : percentage !== null && percentage >= milestone.value;

            if (reached) {
                page.milestones.add(key);
                emit(`scroll_depth_${milestone.type}`, { scroll: milestone.value });
            }
        });
    }

    function onVisibilityChange() {
        if (document.visibilityState === 'hidden') {
            pauseClock();
            endPage('hidden');
        } else {
            page.visibleSince = Date.now();
            // Coming back re-arms the end event, the latest session_end per page_id is the final one
            page.endSent = false;
        }
    }

    function onPageHide() {
        pauseClock();
        endPage('pagehide');
    }

    // Single page apps change the URL without a page load, so route changes are tracked as page views
    function onRouteChange() {
        if (cleanUrl(window.location.href) === page.key) {
            return;
        }

        pauseClock();
        endPage('route');
        resetPage();
        sendPageLoad(true);
    }

    function patchHistory() {
        ['pushState', 'replaceState'].forEach(method => {
            const original = history[method];

            history[method] = function () {
                const result = original.apply(this, arguments);

                try {
                    onRouteChange();
                } catch (e) {
                    // never break the host page's navigation
                }

                return result;
            };

            cleanups.push(() => { history[method] = original; });
        });
    }

    function start() {
        if (!shouldTrack() || window.__sparkTrackerActive) {
            return false;
        }

        window.__sparkTrackerActive = true;
        cleanups.push(() => { delete window.__sparkTrackerActive; });

        resetPage();

        listen(document, 'click', onClick, true);
        listen(document, 'submit', onSubmit, true);
        listen(window, 'scroll', onScroll, { passive: true });
        listen(document, 'visibilitychange', onVisibilityChange);
        listen(window, 'pagehide', onPageHide);
        listen(window, 'popstate', onRouteChange);
        patchHistory();

        sendPageLoad(false);

        return true;
    }

    function stop() {
        while (cleanups.length > 0) {
            cleanups.pop()();
        }
    }

    return { start, stop };
}
