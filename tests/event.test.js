import { Event, cleanUrl } from '../src/event.js';
import { jest } from '@jest/globals';

describe('Event', () => {
    beforeEach(() => {
        global.fetch = jest.fn(() => Promise.resolve({ json: () => Promise.resolve({}) }));
        localStorage.clear();
        sessionStorage.clear();
    });

    it('should create an Event instance with correct properties', () => {
        const event = new Event('test_event', 10, 5, document.body);

        expect(event.name).toBe('test_event');
        expect(event.scroll).toBe(10);
        expect(event.duration).toBe(5);
        expect(event.element).toBe(document.body);

        expect(typeof event.url).toBe('string');
        expect(typeof event.referrer).toBe('string');
        expect(typeof event.language).toBe('string');
        expect(typeof event.userAgent).toBe('string');
        expect(typeof event.screenWidth).toBe('number');
        expect(typeof event.screenHeight).toBe('number');
        expect(typeof event.timezone).toBe('string');
    });

    it('should generate a user id and store it in localStorage', () => {
        const event = new Event('test');
        const userId = event.getUserId();

        expect(typeof userId).toBe('string');
        expect(localStorage.getItem('vonk_tracker_user_id')).toBe(userId);
    });

    it('should replace a corrupted stored user id, the column is a uuid', () => {
        localStorage.setItem('vonk_tracker_user_id', 'not-a-uuid');

        const userId = new Event('test').getUserId();

        expect(userId).toMatch(/^[0-9a-f-]{36}$/);
        expect(localStorage.getItem('vonk_tracker_user_id')).toBe(userId);
    });

    it('should still produce a user id when storage is unavailable', () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });

        const event = new Event('test');
        const first = event.getUserId();

        expect(first).toMatch(/^[0-9a-f-]{36}$/);
        expect(event.getUserId()).toBe(first);

        jest.restoreAllMocks();
    });

    it('should keep the session id within the timeout and rotate it after', () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        const first = new Event('a').toJSON().metadata.session_id;

        now.mockReturnValue(1_000_000 + 10 * 60 * 1000);
        expect(new Event('b').toJSON().metadata.session_id).toBe(first);

        now.mockReturnValue(1_000_000 + 10 * 60 * 1000 + 31 * 60 * 1000);
        expect(new Event('c').toJSON().metadata.session_id).not.toBe(first);

        jest.restoreAllMocks();
    });

    it('should return a valid JSON object', () => {
        const json = new Event('test_event', 10, 5, document.body).toJSON();

        expect(json.name).toBe('test_event');
        expect(json.scroll).toBe(10);
        expect(json.duration).toBe(5);
        expect(json.metadata.element.tagName).toBe('BODY');
        expect(json.metadata.is_dev).toBe(true);
        expect(json.metadata.viewport).toEqual({ w: expect.any(Number), h: expect.any(Number) });
    });

    it('should merge extra metadata and honour the url override', () => {
        const json = new Event('x', 0, 0, null, null, {
            url: 'https://example.com/a?b=1#c',
            extra: { reason: 'route' }
        }).toJSON();

        expect(json.url).toBe('https://example.com/a');
        expect(json.metadata.reason).toBe('route');
    });

    it('should truncate and normalise element text', () => {
        const button = document.createElement('button');
        button.innerText = ` ${'long '.repeat(40)} `;
        document.body.appendChild(button);

        const { text } = new Event('x', 0, 0, button).toJSON().metadata.element;

        expect(text.length).toBeLessThanOrEqual(80);
        expect(text.startsWith('long long')).toBe(true);
    });

    it('should call fetch with correct arguments when send is called', () => {
        new Event('send_event', 42, 7, document.body).send();
        expect(global.fetch).toHaveBeenCalledTimes(1);

        const [url, options] = global.fetch.mock.calls[0];
        expect(url).toMatch(/supabase/);
        expect(options.method).toBe('POST');
        expect(options.keepalive).toBe(true);
        expect(options.headers['Content-Type']).toBe('application/json');

        const body = JSON.parse(options.body);
        expect(body.name).toBe('send_event');
        expect(body.scroll).toBe(42);
        expect(body.duration).toBe(7);
        expect(body.metadata.element.tagName).toBe('BODY');
    });

    it('should not throw when fetch fails', async () => {
        global.fetch = jest.fn(() => Promise.reject(new Error('offline')));

        expect(() => new Event('x').send()).not.toThrow();
        await Promise.resolve();
    });
});

describe('cleanUrl', () => {
    it('removes query and hash', () => {
        expect(cleanUrl('https://a.nl/x/y?z=1#h')).toBe('https://a.nl/x/y');
    });

    it('reduces non-web links to their protocol', () => {
        expect(cleanUrl('mailto:someone@example.com')).toBe('mailto:');
        expect(cleanUrl('tel:+31123456789')).toBe('tel:');
    });

    it('returns an empty string for empty input', () => {
        expect(cleanUrl('')).toBe('');
        expect(cleanUrl(undefined)).toBe('');
    });
});
