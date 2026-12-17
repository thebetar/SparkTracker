import { jest } from '@jest/globals';
import { createTracker, shouldTrack } from '../src/tracker.js';

function setViewport({ scrollY = 0, innerHeight = 1000, scrollHeight = 2000 } = {}) {
    Object.defineProperty(window, 'scrollY', { writable: true, configurable: true, value: scrollY });
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: innerHeight });
    Object.defineProperty(document.documentElement, 'scrollHeight', { writable: true, configurable: true, value: scrollHeight });
}

function setVisibility(state) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

const sent = () => global.fetch.mock.calls.map(call => JSON.parse(call[1].body));
const sentNamed = name => sent().filter(body => body.name === name);

describe('tracker', () => {
    let tracker;

    beforeEach(() => {
        global.fetch = jest.fn(() => Promise.resolve({}));
        document.body.innerHTML = '';
        localStorage.clear();
        sessionStorage.clear();
        setViewport();
        setVisibility('visible');
        tracker = createTracker();
    });

    afterEach(() => {
        tracker.stop();
        jest.restoreAllMocks();
        window.history.replaceState({}, '', '/');
    });

    it('sends a page_load event with session and page ids', () => {
        expect(tracker.start()).toBe(true);

        const [body] = sentNamed('page_load');
        expect(body.duration).toBe(0);
        expect(body.metadata.v).toBe(2);
        expect(body.metadata.spa).toBe(false);
        expect(body.metadata.session_id).toMatch(/^[0-9a-f-]{36}$/);
        expect(body.metadata.page_id).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('does not start twice on the same page', () => {
        expect(tracker.start()).toBe(true);
        expect(createTracker().start()).toBe(false);
        expect(sentNamed('page_load')).toHaveLength(1);
    });

    it('strips query string and hash from the url', () => {
        window.history.replaceState({}, '', '/pricing?email=a@b.nl&token=1#top');
        tracker.start();

        expect(sentNamed('page_load')[0].url).toBe('http://localhost/pricing');
    });

    it('sends a button_click for buttons, including dynamically added ones', () => {
        tracker.start();
        document.body.innerHTML = '<button id="late">  Click \n  me </button>';
        global.fetch.mockClear();

        document.getElementById('late').click();

        const [body] = sentNamed('button_click');
        expect(body.metadata.element.tagName).toBe('BUTTON');
        expect(body.metadata.element.id).toBe('late');
    });

    it('records outbound links by path only', () => {
        tracker.start();
        document.body.innerHTML = '<a id="out" href="https://example.com/page?secret=1">Out</a><a id="in" href="/about#team">In</a>';
        global.fetch.mockClear();

        document.getElementById('out').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        document.getElementById('in').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        const [outbound, internal] = sentNamed('button_click');
        expect(outbound.metadata.element.href).toBe('https://example.com/page');
        expect(outbound.metadata.element.outbound).toBe(true);
        expect(internal.metadata.element.href).toBe('http://localhost/about');
        expect(internal.metadata.element.outbound).toBe(false);
    });

    it('sends form_submit without field values', () => {
        tracker.start();
        document.body.innerHTML = `
            <form id="contact" action="/send?x=1">
                <input name="email" type="email" value="secret@example.com">
                <input name="phone" type="text" value="">
                <input name="pw" type="password" value="hunter2">
                <textarea name="message">my private message</textarea>
                <input name="agree" type="checkbox" checked>
                <button type="submit">Send</button>
            </form>`;
        global.fetch.mockClear();

        const form = document.getElementById('contact');
        form.addEventListener('submit', e => e.preventDefault());
        form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

        const raw = global.fetch.mock.calls[0][1].body;
        expect(raw).not.toContain('secret@example.com');
        expect(raw).not.toContain('hunter2');
        expect(raw).not.toContain('my private message');

        const body = JSON.parse(raw);
        expect(body.name).toBe('form_submit');
        expect(body.metadata.form.action).toBe('http://localhost/send');
        expect(body.metadata.form.fields).toEqual([
            { name: 'email', type: 'email', filled: true },
            { name: 'phone', type: 'text', filled: false },
            { name: 'pw', type: 'password', filled: true },
            { name: 'message', type: 'textarea', filled: true },
            { name: 'agree', type: 'checkbox', filled: true }
        ]);
    });

    it('does not report a submit button click as a button_click', () => {
        tracker.start();
        document.body.innerHTML = '<form><button id="go" type="submit">Go</button></form>';
        global.fetch.mockClear();

        const button = document.getElementById('go');
        // jsdom cannot actually submit a form, cancelling the click skips its default action
        button.addEventListener('click', e => e.preventDefault());
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(sentNamed('button_click')).toHaveLength(0);
    });

    it('sends each scroll milestone once', () => {
        tracker.start();
        global.fetch.mockClear();

        setViewport({ scrollY: 500 });
        window.dispatchEvent(new window.Event('scroll'));
        window.dispatchEvent(new window.Event('scroll'));
        setViewport({ scrollY: 1000 });
        window.dispatchEvent(new window.Event('scroll'));

        const keys = sent().map(body => `${body.name}:${body.scroll}`);
        expect(keys.sort()).toEqual([
            'scroll_depth_percentage:100',
            'scroll_depth_percentage:25',
            'scroll_depth_percentage:50',
            'scroll_depth_percentage:75',
            'scroll_depth_pixel:100',
            'scroll_depth_pixel:500'
        ].sort());
    });

    it('fires no percentage milestones on a page that does not scroll', () => {
        setViewport({ innerHeight: 1000, scrollHeight: 800, scrollY: 0 });
        tracker.start();
        global.fetch.mockClear();

        window.dispatchEvent(new window.Event('scroll'));

        expect(sentNamed('scroll_depth_percentage')).toHaveLength(0);
        expect(sentNamed('page_load')).toHaveLength(0);
    });

    it('measures active time and re-arms session_end after the tab was hidden', () => {
        let now = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        tracker.start();
        global.fetch.mockClear();

        now += 10_000;
        setVisibility('hidden');
        document.dispatchEvent(new window.Event('visibilitychange'));

        const [first] = sentNamed('session_end');
        expect(first.duration).toBe(10);
        expect(first.metadata.elapsed).toBe(10);
        expect(first.metadata.reason).toBe('hidden');

        // an hour in the background does not count as active time
        now += 3_600_000;
        setVisibility('visible');
        document.dispatchEvent(new window.Event('visibilitychange'));
        now += 5_000;
        window.dispatchEvent(new window.Event('pagehide'));

        const ends = sentNamed('session_end');
        expect(ends).toHaveLength(2);
        expect(ends[1].duration).toBe(15);
        expect(ends[1].metadata.elapsed).toBe(3615);
        expect(ends[1].metadata.page_id).toBe(first.metadata.page_id);
    });

    it('sends session_end only once on pagehide', () => {
        tracker.start();
        global.fetch.mockClear();

        window.dispatchEvent(new window.Event('pagehide'));
        window.dispatchEvent(new window.Event('pagehide'));

        expect(sentNamed('session_end')).toHaveLength(1);
    });

    it('tracks single page app route changes as new page views', () => {
        tracker.start();
        const firstPageId = sentNamed('page_load')[0].metadata.page_id;
        global.fetch.mockClear();

        window.history.pushState({}, '', '/next?q=1');

        const [end] = sentNamed('session_end');
        const [load] = sentNamed('page_load');
        expect(end.url).toBe('http://localhost/');
        expect(end.metadata.reason).toBe('route');
        expect(end.metadata.page_id).toBe(firstPageId);
        expect(load.url).toBe('http://localhost/next');
        expect(load.metadata.spa).toBe(true);
        expect(load.metadata.page_id).not.toBe(firstPageId);
    });

    it('ignores navigation that keeps the same path', () => {
        tracker.start();
        global.fetch.mockClear();

        window.history.pushState({}, '', '/?tab=2#section');

        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('restores history and listeners when stopped', () => {
        const original = window.history.pushState;
        tracker.start();
        tracker.stop();
        global.fetch.mockClear();

        expect(window.history.pushState).toBe(original);
        window.dispatchEvent(new window.Event('pagehide'));
        expect(global.fetch).not.toHaveBeenCalled();
    });
});

describe('shouldTrack', () => {
    const human = { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/120 Safari/537.36' };
    const doc = { visibilityState: 'visible' };

    it('tracks regular visitors', () => {
        expect(shouldTrack(human, doc)).toBe(true);
    });

    it('skips bots and automated browsers', () => {
        expect(shouldTrack({ userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }, doc)).toBe(false);
        expect(shouldTrack({ userAgent: 'Mozilla/5.0 HeadlessChrome/120' }, doc)).toBe(false);
        expect(shouldTrack({ ...human, webdriver: true }, doc)).toBe(false);
    });

    it('respects Do Not Track and Global Privacy Control', () => {
        expect(shouldTrack({ ...human, doNotTrack: '1' }, doc)).toBe(false);
        expect(shouldTrack({ ...human, globalPrivacyControl: true }, doc)).toBe(false);
    });

    it('skips prerendered pages', () => {
        expect(shouldTrack(human, { visibilityState: 'prerender' })).toBe(false);
    });
});
