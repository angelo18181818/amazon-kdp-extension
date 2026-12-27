// ==UserScript==
// @name         KDP Amazon Scanner - Above Cover Fix
// @namespace    kdp-scanner
// @version      3.1.2
// @description  BSR, recensioni ed editore sopra le copertine; supporto shadow DOM e carousel.
// @author       Angel
// @match        https://www.amazon.com/*
// @match        https://www.amazon.co.uk/*
// @match        https://www.amazon.de/*
// @match        https://www.amazon.fr/*
// @match        https://www.amazon.it/*
// @match        https://www.amazon.es/*
// @match        https://www.amazon.ca/*
// @match        https://www.amazon.com.au/*
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      www.amazon.com
// @connect      www.amazon.co.uk
// @connect      www.amazon.de
// @connect      www.amazon.fr
// @connect      www.amazon.it
// @connect      www.amazon.es
// @connect      www.amazon.ca
// @connect      www.amazon.com.au
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // Tre richieste simultanee: circa un terzo di tempo in meno rispetto a due,
    // quando le risposte Amazon hanno durata simile.
    const MAX_CONCURRENT = 5;
    const ONLY_BOOKS = false;
    const cache = new Map();
    const pending = new Map();
    let states = new WeakMap();
    const observedRoots = new WeakSet();
    const boxesByCard = new WeakMap();
    const queue = [];
    let workers = 0;
    let scanTimer;

    const clean = value => String(value || '')
        .replace(/[\u200e\u200f\u061c\u202a-\u202e]/g, '')
        .replace(/\s+/g, ' ').trim();
    const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
    // textContent funziona anche sui documenti HTML non collegati alla pagina.
    const text = element => clean(element?.textContent);
    const parentOf = element => element?.parentElement || element?.getRootNode?.().host || null;

    const CSS = `
        .kdp-lux {
            display:block !important; position:relative !important;
            width:100% !important; max-width:100% !important;
            height:auto !important; min-height:fit-content !important;
            max-height:none !important; flex:0 0 auto !important;
            align-self:stretch !important; box-sizing:border-box !important;
            margin:0 0 10px !important; padding:8px !important;
            border:1px solid #aa8c36 !important; border-radius:10px !important;
            background:linear-gradient(135deg,#121212,#282311) !important;
            color:#f8f3df !important; font:11px/1.35 Arial,sans-serif !important;
            overflow:visible !important; white-space:normal !important;
            text-align:left !important; pointer-events:auto !important;
        }
        .kdp-lux * { box-sizing:border-box !important; }
        .kdp-lux-row {
            display:flex !important; flex-wrap:wrap !important;
            align-items:flex-start !important; gap:4px !important;
            margin:0 0 4px !important;
        }
        .kdp-lux-brand {
            display:inline-block !important; padding:2px 6px !important;
            background:#d4af37 !important; color:#15120a !important;
            border-radius:8px !important; font-weight:900 !important;
        }
        .kdp-lux-chip {
            display:inline-block !important; min-width:0 !important;
            max-width:100% !important; padding:3px 5px !important;
            border:1px solid #63552d !important; border-radius:6px !important;
            background:#ffffff0d !important; color:#f8f3df !important;
            white-space:normal !important; overflow-wrap:anywhere !important;
        }
        .kdp-lux-chip strong { color:#e7c760 !important; }
        .kdp-lux-sub { display:grid !important; gap:4px !important; }
        .kdp-lux-sub .kdp-lux-chip { color:#f0dd9e !important; font-size:10px !important; }
        .kdp-lux .sp-yes { background:#124b2a !important; }
        .kdp-lux .sp-no { background:#4d1a1a !important; }
        .kdp-lux .sp-unknown { background:#414141 !important; }
        .kdp-lux.kdp-loading { background:#192744 !important; }
        .kdp-lux.kdp-error { background:#572609 !important; }
    `;

    function ensureStyle(root) {
        if (root.querySelector('#kdp-lux-style-v3')) return;
        const style = document.createElement('style');
        style.id = 'kdp-lux-style-v3';
        style.textContent = CSS;
        (root.head || root).appendChild(style);
    }

    function deepQueryAll(selector, root = document) {
        const found = new Set();
        const roots = [root];
        const visited = new Set();
        while (roots.length) {
            const current = roots.pop();
            if (!current || visited.has(current)) continue;
            visited.add(current);
            if (current.shadowRoot) roots.push(current.shadowRoot);
            if (!current.querySelectorAll) continue;
            current.querySelectorAll(selector).forEach(element => found.add(element));
            current.querySelectorAll('*').forEach(element => {
                if (element.shadowRoot) roots.push(element.shadowRoot);
            });
        }
        return [...found];
    }

    function deepClosest(element, selector) {
        for (let count = 0; element && element !== document.body && count < 24; count++) {
            if (element.matches?.(selector)) return element;
            element = parentOf(element);
        }
        return null;
    }

    function asinFrom(value) {
        let source = String(value || '');
        for (let count = 0; count < 3; count++) {
            const match = source.match(/\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN|o\/ASIN)\/([A-Z0-9]{10})(?=[/?#&]|$)/i)
                || source.match(/[?&](?:asin|pd_rd_i)=([A-Z0-9]{10})(?=[&#]|$)/i)
                || source.match(/^([A-Z0-9]{10})$/i);
            if (match) return match[1].toUpperCase();
            try {
                const decoded = decodeURIComponent(source);
                if (decoded === source) break;
                source = decoded;
            } catch { break; }
        }
        return '';
    }

    function getAsin(card) {
        for (const name of ['data-asin', 'data-csa-c-asin', 'data-csa-c-item-id', 'asin']) {
            const asin = asinFrom(card.getAttribute(name));
            if (asin) return asin;
        }
        for (const link of deepQueryAll('a[href]', card)) {
            const asin = asinFrom(link.getAttribute('href'));
            if (asin) return asin;
        }
        // Alcuni provider espongono il prodotto in un attributo JSON.
        if (card.matches('bds-card-product-provider, bds-card')) {
            for (const attribute of card.attributes) {
                const match = attribute.value.match(/"asin"\s*:\s*"([A-Z0-9]{10})"/i);
                if (match) return match[1].toUpperCase();
            }
        }
        return '';
    }

    function cardFrom(element) {
        // Amazon Books Store /amz-books/store usa questo nuovo componente.
        const faceout = deepClosest(element,
            'bds-unified-book-faceout, [data-csa-c-component="BDS-UNIFIED-BOOK-FACEOUT"]');
        if (faceout) return faceout;
        const provider = deepClosest(element, 'bds-card-product-provider');
        if (provider) return provider;
        const result = deepClosest(element, '[data-component-type="s-search-result"]');
        if (result) return result;
        const carouselCard = deepClosest(element, '.a-carousel-card');
        if (carouselCard) return carouselCard;
        return deepClosest(element,
            'bds-card, [data-csa-c-item-type="asin"][data-csa-c-item-id], [data-component-type="s-search-result"], .a-carousel-card, ' +
            '[data-cy="asin-faceout-container"], .puis-card-container, li[data-asin], div[data-asin]');
    }

    function getCards() {
        const cards = new Set();
        const candidates = deepQueryAll(
            'bds-unified-book-faceout, [data-csa-c-component="BDS-UNIFIED-BOOK-FACEOUT"], ' +
            '[data-csa-c-item-type="asin"][data-csa-c-item-id], ' +
            'bds-card-product-provider, bds-card, [data-component-type="s-search-result"], ' +
            '.a-carousel-card, [data-cy="asin-faceout-container"], ' +
            '.puis-card-container, li[data-asin], div[data-asin], a[href]'
        );
        for (const element of candidates) {
            if (element.matches('a[href]') && !asinFrom(element.getAttribute('href'))) continue;
            const card = cardFrom(element);
            if (!card || !card.isConnected || card.closest('.kdp-lux')) continue;
            if (getAsin(card)) cards.add(card);
        }
        return [...cards];
    }

    function expandLayout(card) {
        const cardWidth = card.getBoundingClientRect().width;
        let node = card;
        for (let count = 0; node && node !== document.body && count < 12; count++) {
            if (node.style) {
                node.style.setProperty('height', 'auto', 'important');
                node.style.setProperty('max-height', 'none', 'important');
                node.style.setProperty('min-height', '0', 'important');
            }
            // Nessuna modifica a overflow-x: frecce e scorrimento restano gestiti da Amazon.
            if (node.matches?.('bds-carousel, .a-carousel, .a-carousel-viewport, #carousel-container, #carousel-list')) break;
            // Non risaliamo fino ai grandi contenitori dell'intera pagina.
            if (node !== card && cardWidth > 0 && node.getBoundingClientRect().width > cardWidth * 2.5) break;
            node = parentOf(node);
        }
    }

    function getOrCreateBox(card) {
        const existing = deepQueryAll('.kdp-lux', card);
        const box = boxesByCard.get(card) || existing[0] || document.createElement('div');
        existing.filter(element => element !== box).forEach(element => element.remove());
        boxesByCard.set(card, box);
        if (!box.className) box.className = 'kdp-lux';
        const unified = card.matches(
            'bds-unified-book-faceout, [data-csa-c-component="BDS-UNIFIED-BOOK-FACEOUT"]');
        if (unified && card.parentNode) {
            // Fratello esterno al faceout: funziona anche se il suo shadow root è chiuso.
            // Non inseriamo il badge nel light DOM del faceout, dove può restare invisibile.
            const mount = card.parentNode;
            ensureStyle(mount.getRootNode());
            if (box.parentNode !== mount || box.nextSibling !== card) {
                mount.insertBefore(box, card);
            }
            box.setAttribute('data-kdp-for', getAsin(card));
            if (mount.nodeType === 1 && mount.matches('bds-carousel-item')) {
                mount.style.setProperty('display', 'block', 'important');
            }
            expandLayout(mount.nodeType === 1 ? mount : card);
            return box;
        }
        const actual = card.matches('bds-card')
            ? card : deepQueryAll('bds-card', card)[0] || card;
        const mount = actual.shadowRoot || actual;
        ensureStyle(mount.getRootNode());
        // Il box e il contenuto originale sono fratelli: non entra nel frame dell'immagine.
        if (box.parentNode !== mount || mount.firstChild !== box) {
            mount.insertBefore(box, mount.firstChild);
        }
        if (actual.style) actual.style.setProperty('display', 'block', 'important');
        expandLayout(actual);
        return box;
    }

    function showStatus(card, message, error = false) {
        const box = getOrCreateBox(card);
        box.className = 'kdp-lux ' + (error ? 'kdp-error' : 'kdp-loading');
        box.innerHTML = `<div class="kdp-lux-row"><span class="kdp-lux-brand">KDP</span>
            <span class="kdp-lux-chip">${escape(message)}</span></div>`;
    }

    function request(url) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET', url, timeout: 25000,
                onload(response) {
                    if (response.status < 200 || response.status >= 400) {
                        reject(new Error(`HTTP ${response.status}`));
                    } else resolve(response.responseText);
                },
                onerror: () => reject(new Error('Errore rete')),
                ontimeout: () => reject(new Error('Timeout'))
            });
        });
    }

    const RANK_LABEL = /best\s*sellers?\s*rank|bestseller|classifica|classement|clasificaci[oó]n|mais vendidos|売れ筋ランキング/i;
    const PUBLISHER_LABEL = /^(publisher|editore|éditeur|editeur|herausgeber|editorial|editor|publicador|verlag|出版社)$/i;

    function detailRows(doc) {
        const rows = [];
        const items = doc.querySelectorAll(
            '#detailBulletsWrapper_feature_div li, #detailBullets_feature_div li, ' +
            '#productDetails_detailBullets_sections1 tr, #productDetails_db_sections tr, ' +
            '#productDetails_techSpec_section_1 tr'
        );
        for (const item of items) {
            const labelElement = item.querySelector('th, .a-text-bold');
            const rawLabel = text(labelElement);
            const label = rawLabel.replace(/[:：\s]+$/g, '');
            const value = item.querySelector('td');
            rows.push({
                element: item, label,
                value: value ? text(value) : text(item).replace(rawLabel, '').replace(/^[:：\s]+/, ''),
                text: text(item)
            });
        }
        return rows;
    }

    function cleanCategory(value) {
        return clean(value)
            .replace(/\([^)]*(?:top\s*100|visualizza|vedi|see|voir|ver los|ansehen)[^)]*\)/gi, '')
            .replace(/\s+(?:Customer Reviews|Recensioni clienti|Commentaires client|Kundenrezensionen|Opiniones de clientes|ASIN|Publisher|Editore|Éditeur|Herausgeber)\s*[:：].*$/i, '')
            .trim();
    }

    function parseRanksFromText(source) {
        const result = [];
        const prefix = String.raw`(?:#|n(?:[.º°]|°\s*)?|nr\.?|no\.?)`;
        const connector = String.raw`(?:in der|in den|nella|nelle|nei|nel|dans|in|en|di|em|im)`;
        // Il link "(Voir les 100 premiers en Livres)" contiene "100 ... en": va tolto prima.
        const input = clean(source).replace(/\([^()]*\b100\b[^()]*\)/g, ' ');
        // amazon.fr scrive "12 345 en Livres", senza "#" o "n°" davanti al numero.
        const hasPrefix = new RegExp(`^[^0-9]*(?<!\\p{L})${prefix}\\s*[0-9]`, 'iu').test(input);
        const bareNumber = String.raw`(?:[0-9]{1,3}(?:[.,\s][0-9]{3})+|[0-9]+)`;
        const optionalPrefix = `(?<![\\p{L}0-9])(?:${prefix}\\s*)?`;
        const regex = hasPrefix
            ? new RegExp(
                `${prefix}\\s*([0-9][0-9.,\\s]*)\\s+${connector}\\s+(.+?)(?=\\s*${prefix}\\s*[0-9]|$)`, 'gi')
            : new RegExp(
                `${optionalPrefix}(${bareNumber})\\s+${connector}\\s+(.+?)` +
                `(?=\\s+${optionalPrefix}${bareNumber}\\s+${connector}\\s|$)`, 'giu');
        let match;
        while ((match = regex.exec(input))) {
            const category = cleanCategory(match[2]);
            const number = match[1].replace(/\D/g, '');
            if (number && category && category.length <= 200) {
                result.push({ rank: '#' + Number(number).toLocaleString('it-IT'), category });
            }
        }
        return result;
    }

    function parseRanks(doc, rows) {
        const sources = new Set(rows.filter(row => RANK_LABEL.test(row.label)).map(row => row.element));
        doc.querySelectorAll('#SalesRank, #SalesRank_feature_div, #bsr_feature_div').forEach(el => sources.add(el));
        const result = [];
        const seen = new Set();
        for (const source of sources) {
            // I link alle categorie danno un confine anche quando le righe non hanno spazi.
            const copy = source.cloneNode(true);
            copy.querySelectorAll('a').forEach(link => link.replaceWith(` ${text(link)} `));
            // Nelle tabelle etichetta e numero sono attaccati ("d'Amazon12 345 en Livres").
            copy.querySelectorAll('th, td, li, br').forEach(element => element.before(' '));
            for (const rank of parseRanksFromText(text(copy))) {
                const key = `${rank.rank}|${rank.category}`;
                if (!seen.has(key)) { seen.add(key); result.push(rank); }
            }
        }
        return result;
    }

    function parseReviews(doc, rows) {
        const ratingSource = text(doc.querySelector('#acrPopover .a-icon-alt'))
            || doc.querySelector('#acrPopover')?.getAttribute('title')
            || text(doc.querySelector('#averageCustomerReviews .a-icon-alt'))
            || rows.filter(row => /reviews|recensioni|commentaires|kundenrezensionen|opiniones/i.test(row.label)).map(row => row.text).join(' ');
        const ratingMatch = clean(ratingSource).match(/([0-5](?:[.,]\d+)?)\s*(?:out of|su|sur|von|de)\s*5/i);
        const countSource = text(doc.querySelector('#acrCustomerReviewText'));
        let count = countSource.match(/[0-9][0-9.,\s]*/)?.[0]?.replace(/\D/g, '') || '';
        if (!count) count = clean(ratingSource).match(/\(([0-9][0-9.,\s]*)\)/)?.[1]?.replace(/\D/g, '') || '';
        if (!count) count = clean(ratingSource).match(/([0-9][0-9.,\s]*)\s*(?:ratings|valutazioni|évaluations|bewertungen|valoraciones)/i)?.[1]?.replace(/\D/g, '') || '';
        return { rating: ratingMatch ? ratingMatch[1].replace(',', '.') : '', count };
    }

    function parseBookData(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        if (doc.querySelector('form[action*="validateCaptcha"], #captchacharacters') ||
            /Sorry, we just need to make sure you're not a robot|Enter the characters you see below/i.test(text(doc.body))) {
            return { blocked: true };
        }
        const rows = detailRows(doc);
        const publisher = rows.find(row => PUBLISHER_LABEL.test(row.label))?.value || '';
        const ranks = parseRanks(doc, rows);
        const reviews = parseReviews(doc, rows);
        const selfPublished = publisher ? (
            /independently\s+published|pubblicato\s+indipendentemente|ind[eé]pendamment\s+publi[eé]|publicado\s+de\s+forma\s+independiente/i.test(publisher) ? 'YES' : 'NO'
        ) : '?';
        return {
            blocked: false, publisher, ranks, selfPublished,
            rating: reviews.rating, reviewCount: reviews.count
        };
    }

    function renderData(card, data) {
        const box = getOrCreateBox(card);
        box.className = 'kdp-lux';
        const main = data.ranks[0];
        const mainText = main ? `${main.rank} ${main.category}` : '—';
        const reviewText = [data.rating ? `★ ${data.rating}` : '', data.reviewCount ? `(${Number(data.reviewCount).toLocaleString('it-IT')})` : ''].filter(Boolean).join(' ') || '—';
        const spClass = data.selfPublished === 'YES' ? 'sp-yes' : data.selfPublished === 'NO' ? 'sp-no' : 'sp-unknown';
        box.innerHTML = `
            <div class="kdp-lux-row"><span class="kdp-lux-brand">KDP</span>
                <span class="kdp-lux-chip ${spClass}" title="${escape(data.publisher || 'Editore non trovato: stato sconosciuto')}"><strong>SP</strong> ${escape(data.selfPublished)}</span>
                <span class="kdp-lux-chip"><strong>REV</strong> ${escape(reviewText)}</span></div>
            <div class="kdp-lux-row"><span class="kdp-lux-chip"><strong>BSR</strong> ${escape(mainText)}</span></div>
            <div class="kdp-lux-sub">${data.ranks.slice(1, 5).map(rank =>
                `<span class="kdp-lux-chip">${escape(rank.rank)} ${escape(rank.category)}</span>`
            ).join('') || '<span>SUB —</span>'}</div>`;
        expandLayout(card);
    }

    async function loadData(asin) {
        if (cache.has(asin)) return cache.get(asin);
        if (!pending.has(asin)) {
            const promise = request(`${location.origin}/dp/${asin}`).then(parseBookData);
            pending.set(asin, promise);
            // Cleanup anche in caso di errore; nessuna promise rifiutata resta nella cache.
            promise.then(() => pending.delete(asin), () => pending.delete(asin));
        }
        const data = await pending.get(asin);
        if (!data.blocked) cache.set(asin, data);
        return data;
    }

    async function scanCard(card, asin, state) {
        if (!card.isConnected || getAsin(card) !== asin || states.get(card) !== state) return;
        showStatus(card, `Scan ${asin}`);
        try {
            const data = await loadData(asin);
            if (!card.isConnected || getAsin(card) !== asin || states.get(card) !== state) return;
            if (data.blocked) {
                showStatus(card, 'Amazon CAPTCHA: apri la pagina prodotto', true);
                state.status = 'error';
                return;
            }
            if (ONLY_BOOKS && !/book|kindle|livr|libr|bücher|buch|audible/i.test(data.ranks.map(rank => rank.category).join(' '))) {
                boxesByCard.get(card)?.remove();
                deepQueryAll('.kdp-lux', card).forEach(box => box.remove());
                state.status = 'filtered';
                return;
            }
            renderData(card, data);
            state.status = 'done';
        } catch (error) {
            if (card.isConnected && getAsin(card) === asin && states.get(card) === state) {
                showStatus(card, error.message || 'Errore lettura', true);
                state.status = 'error';
            }
        }
    }

    function pumpQueue() {
        while (workers < MAX_CONCURRENT && queue.length) {
            const { card, asin, state } = queue.shift();
            workers++;
            scanCard(card, asin, state).catch(error => console.warn('[KDP]', error))
                .finally(() => { workers--; pumpQueue(); });
        }
    }

    function scheduleScan() {
        clearTimeout(scanTimer);
        scanTimer = setTimeout(scanResults, 500);
    }

    function observeRoot(root) {
        if (observedRoots.has(root)) return;
        observedRoots.add(root);
        const observer = new MutationObserver(records => {
            const externalChange = records.some(record => {
                if (record.target.nodeType === 1 && record.target.closest('.kdp-lux, #kdp-lux-style-v3')) return false;
                if (record.type === 'attributes') return true;
                return [...record.addedNodes, ...record.removedNodes].some(node => {
                    if (node.nodeType !== 1) return false;
                    return !node.matches('.kdp-lux, #kdp-lux-style-v3');
                });
            });
            if (externalChange) scheduleScan();
        });
        observer.observe(root, {
            childList: true, subtree: true, attributes: true,
            attributeFilter: ['href', 'asin', 'data-asin', 'data-csa-c-asin', 'data-csa-c-item-id']
        });
    }

    function scanResults() {
        observeRoot(document.body);
        // Individua e osserva anche shadow root creati dopo il caricamento iniziale.
        deepQueryAll('*').forEach(element => {
            if (element.shadowRoot) observeRoot(element.shadowRoot);
        });
        for (const card of getCards()) {
            const asin = getAsin(card);
            const old = states.get(card);
            const hasBox = boxesByCard.get(card)?.isConnected || deepQueryAll('.kdp-lux', card).length > 0;
            if (old?.asin === asin && (old.status !== 'done' || hasBox)) continue;
            const state = { asin, status: 'queued' };
            states.set(card, state);
            queue.push({ card, asin, state });
        }
        pumpQueue();
    }

    if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('KDP: ripeti scansione / riprova errori', () => {
            states = new WeakMap();
            cache.clear();
            queue.length = 0;
            scheduleScan();
        });
    }

    ensureStyle(document);
    [400, 1200, 3000, 6000].forEach(delay => setTimeout(scanResults, delay));
    // Serve anche quando un componente aggiunge uno shadow root senza mutazioni visibili.
    setInterval(() => { if (!document.hidden) scanResults(); }, 7000);
})();
