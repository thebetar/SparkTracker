const SUPABASE_URL = 'https://qcginwkfkawkktlmdiwa.supabase.co';
const SUPABASE_KEY = 'sb_publishable_qKwdg4z8WaFaMILkWU6a8w_70UrxeQ5';

// Bump when the shape of `metadata` changes, so old and new rows can be told apart.
const SCHEMA_VERSION = 2;

const USER_KEY = 'vonk_tracker_user_id';
const SESSION_KEY = 'vonk_tracker_session';
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_TEXT_LENGTH = 80;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid() {
    try {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID();
        }
    } catch (e) {
        // fall through to the manual version (e.g. insecure contexts)
    }

    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

/**
 * Strips query string and hash so tokens, emails and search terms never end up in the table.
 * Non http(s) links (mailto:, tel:) are reduced to their protocol.
 */
export function cleanUrl(href) {
    if (!href) {
        return '';
    }

    try {
        const url = new URL(href, window.location.href);

        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            return url.protocol;
        }

        return url.origin + url.pathname;
    } catch (e) {
        return '';
    }
}

function readUtm(search) {
    const params = new URLSearchParams(search || '');
    const utm = {};

    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(key => {
        const value = params.get(key);
        if (value) {
            utm[key.replace('utm_', '')] = value.slice(0, 100);
        }
    });

    return Object.keys(utm).length > 0 ? utm : null;
}

function isDevHost(hostname) {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost');
}

function isOutbound(href) {
    try {
        const url = new URL(href, window.location.href);
        return (url.protocol === 'http:' || url.protocol === 'https:') && url.host !== window.location.host;
    } catch (e) {
        return false;
    }
}

// Campaign parameters of the landing page, remembered for the lifetime of this script.
const landingUtm = readUtm(window.location.search);

let pageId = uuid();
let memoryUserId = null;
let memorySession = null;

/** Called by the tracker every time a new page (or SPA route) starts. */
export function startNewPage() {
    pageId = uuid();
    return pageId;
}

function getSessionId() {
    const now = Date.now();
    let session = null;

    try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        session = raw ? JSON.parse(raw) : null;
    } catch (e) {
        session = memorySession;
    }

    if (!session || !session.id || now - session.last > SESSION_TIMEOUT_MS) {
        session = { id: uuid(), last: now };
    } else {
        session.last = now;
    }

    memorySession = session;

    try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) {
        // storage unavailable, the in-memory copy is used
    }

    return session.id;
}

function describeElement(element) {
    if (!element) {
        return null;
    }

    const label = element.innerText || element.value || (element.getAttribute && element.getAttribute('aria-label')) || element.title || '';
    const text = String(label).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH) || null;

    const info = {
        tagName: element.tagName,
        id: element.id || null,
        name: element.name || null,
        text
    };

    if (element.tagName === 'A' && element.href) {
        info.href = cleanUrl(element.href);
        info.outbound = isOutbound(element.href);
    }

    return info;
}

export class Event {
    /**
     * @param {string} name
     * @param {number} scroll
     * @param {number} duration Active (visible) seconds on the page
     * @param {HTMLElement} element
     * @param {HTMLFormElement} form
     * @param {{ url?: string, extra?: object }} options `url` overrides the current location, `extra` is merged into metadata
     */
    constructor(name, scroll = 0, duration = 0, element = null, form = null, options = {}) {
        this.name = name;
        this.element = element;
        this.form = form;
        this.scroll = scroll;
        this.duration = duration;
        this.extra = options.extra || {};
        this.url = cleanUrl(options.url || window.location.href);
        this.referrer = cleanUrl(document.referrer);
        this.language = navigator.language || navigator.userLanguage;
        this.userAgent = navigator.userAgent;
        this.screenWidth = window.screen.width;
        this.screenHeight = window.screen.height;
        this.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    }

    getUserId() {
        try {
            let userId = localStorage.getItem(USER_KEY);

            // The column is a uuid, a corrupted value would make every insert fail
            if (!userId || !UUID_PATTERN.test(userId)) {
                userId = uuid();
                localStorage.setItem(USER_KEY, userId);
            }

            return userId;
        } catch (e) {
            memoryUserId = memoryUserId || uuid();
            return memoryUserId;
        }
    }

    toJSON() {
        const metadata = {
            v: SCHEMA_VERSION,
            session_id: getSessionId(),
            page_id: pageId,
            is_dev: isDevHost(window.location.hostname),
            viewport: { w: window.innerWidth, h: window.innerHeight },
            dpr: window.devicePixelRatio || 1,
            ...(landingUtm ? { utm: landingUtm } : {}),
            ...this.extra,
            element: describeElement(this.element),
            form: this.form ? {
                id: this.form.id || null,
                name: this.form.name || null,
                action: cleanUrl(this.form.action) || null,
                fields: this.__getFormFields()
            } : null
        };

        return {
            // Primary info
            name: this.name,
            url: this.url,
            user_id: this.getUserId(),

            // Secondary info
            scroll: this.scroll,
            duration: this.duration,
            timezone: this.timezone,
            language: this.language,

            // Additional info
            referrer: this.referrer,
            user_agent: this.userAgent,
            screen_width: this.screenWidth,
            screen_height: this.screenHeight,

            metadata
        };
    }

    /**
     * Only field names, types and whether they were filled in. Values are never sent.
     */
    __getFormFields() {
        if (!this.form || !this.form.elements) {
            return null;
        }

        return Array.from(this.form.elements).map(element => {
            if (!element.name || element.type === 'submit' || element.type === 'button') {
                return null;
            }

            const filled = (element.type === 'checkbox' || element.type === 'radio')
                ? Boolean(element.checked)
                : String(element.value == null ? '' : element.value).length > 0;

            return { name: element.name, type: element.type, filled };
        }).filter(Boolean);
    }

    send() {
        try {
            fetch(`${SUPABASE_URL}/rest/v1/events`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': SUPABASE_KEY,
                    'Authorization': `Bearer ${SUPABASE_KEY}`,
                    'Prefer': 'return=minimal'
                },
                keepalive: true,
                body: JSON.stringify(this.toJSON())
            }).catch(() => { /* a tracker should never make noise on the host page */ });
        } catch (e) {
            // ignore
        }
    }
}
