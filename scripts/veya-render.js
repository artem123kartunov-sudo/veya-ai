
/* VEYA RENDER ENGINE 1.0 */

(() => {

    'use strict';

    const ready = Boolean(
        window.markdownit &&
        window.DOMPurify &&
        window.DOMPurify.isSupported
    );

    if (!ready) return;

    const md = window.markdownit({
        html: false,
        linkify: true,
        typographer: false,
        breaks: true,
        maxNesting: 30
    });

    // Never execute HTML from AI responses.
    // Do not automatically load external images.

    md.disable('image');

    md.validateLink = url =>
        /^https?:\/\//i.test(url);

    const escape = md.utils.escapeHtml;


    // ======================================
    // LATEX MATHEMATICS
    // ======================================

    function escapedAt(text, index) {

        let count = 0;

        while (
            index > 0 &&
            text[--index] === '\\'
        ) count++;

        return count % 2 === 1;
    }


    function mathInline(state, silent) {

        const pos = state.pos;
        const src = state.src;

        let open;
        let close;
        let display = false;

        if (src.startsWith('$$', pos)) {

            open = close = '$$';
            display = true;

        } else if (src.startsWith('\\[', pos)) {

            open = '\\[';
            close = '\\]';
            display = true;

        } else if (src.startsWith('\\(', pos)) {

            open = '\\(';
            close = '\\)';

        } else if (src[pos] === '$') {

            open = close = '$';

        } else {

            return false;
        }

        const start = pos + open.length;

        if (
            open === '$' &&
            /\s/.test(src[start] || ' ')
        ) return false;

        let end = src.indexOf(close, start);

        while (
            end >= 0 &&
            end < state.posMax &&
            end - start <= 4000
        ) {

            if (!escapedAt(src, end)) {

                const value =
                    src.slice(start, end);

                const valid =
                    value.trim() &&
                    (
                        open !== '$' ||
                        (
                            !value.includes('\n') &&
                            !/\s$/.test(value) &&
                            !/\d/.test(
                                src[end + 1] || ''
                            )
                        )
                    );

                if (
                    valid &&
                    end + close.length <= state.posMax
                ) {

                    if (!silent) {

                        const token = state.push(
                            'veya_math_inline',
                            '',
                            0
                        );

                        token.content = value;
                        token.meta = {
                            open,
                            close,
                            display
                        };
                    }

                    state.pos =
                        end + close.length;

                    return true;
                }
            }

            end = src.indexOf(
                close,
                end + close.length
            );
        }

        return false;
    }


    function mathBlock(
        state,
        start,
        end,
        silent
    ) {

        if (
            state.sCount[start] -
            state.blkIndent >= 4
        ) return false;

        const lineText = i =>
            state.src.slice(
                state.bMarks[i] + state.tShift[i],
                state.eMarks[i]
            );

        const first = lineText(start);

        const open =
            first.startsWith('$$')
                ? '$$'
                : first.startsWith('\\[')
                    ? '\\['
                    : null;

        if (!open) return false;

        const close =
            open === '$$' ? '$$' : '\\]';

        const parts = [];

        for (
            let i = start;
            i < Math.min(end, start + 80);
            i++
        ) {

            const line = (
                i === start
                    ? first.slice(open.length)
                    : lineText(i)
            ).trimEnd();

            if (line.endsWith(close)) {

                parts.push(
                    line.slice(0, -close.length)
                );

                const value =
                    parts.join('\n').trim();

                if (
                    !value ||
                    value.length > 4000
                ) return false;

                if (silent) return true;

                const token = state.push(
                    'veya_math_block',
                    '',
                    0
                );

                token.block = true;
                token.content = value;
                token.map = [start, i + 1];

                token.meta = {
                    open,
                    close,
                    display: true
                };

                state.line = i + 1;

                return true;
            }

            parts.push(line);
        }

        return false;
    }


    md.inline.ruler.before(
        'escape',
        'veya_math_inline',
        mathInline
    );

    md.block.ruler.before(
        'fence',
        'veya_math_block',
        mathBlock,
        {
            alt: [
                'paragraph',
                'reference',
                'blockquote'
            ]
        }
    );


    function mathPlaceholder(token, block) {

        const tag = block ? 'div' : 'span';

        const meta = token.meta;

        return '<' + tag +
            ' class="veya-math-source"' +
            ' data-tex="' +
            escape(token.content) + '"' +
            ' data-display="' +
            String(meta.display) + '">' +
            escape(
                meta.open +
                token.content +
                meta.close
            ) +
            '</' + tag + '>';
    }


    md.renderer.rules.veya_math_inline =
        (tokens, index) =>
            mathPlaceholder(tokens[index], false);

    md.renderer.rules.veya_math_block =
        (tokens, index) =>
            mathPlaceholder(tokens[index], true)
            + '\n';


    // ======================================
    // SAFE MARKDOWN PARSING
    // ======================================

    function parseMarkdown(text) {

        const html = md.render(
            String(text || '')
        );

        const fragment =
            window.DOMPurify.sanitize(html, {

                RETURN_DOM_FRAGMENT: true,

                ALLOWED_TAGS: [
                    'p', 'br',
                    'h1', 'h2', 'h3',
                    'h4', 'h5', 'h6',
                    'strong', 'em', 's',
                    'del', 'mark',
                    'ul', 'ol', 'li',
                    'blockquote', 'hr',
                    'pre', 'code',
                    'table', 'thead',
                    'tbody', 'tr',
                    'th', 'td',
                    'a', 'div', 'span'
                ],

                ALLOWED_ATTR: [
                    'href',
                    'class',
                    'start',
                    'data-tex',
                    'data-display'
                ],

                ALLOW_DATA_ATTR: false
            });

        return fragment;
    }


    // ======================================
    // CODE BLOCKS
    // ======================================

    const languageNames = {

        js: 'JavaScript',
        javascript: 'JavaScript',

        ts: 'TypeScript',
        typescript: 'TypeScript',

        py: 'Python',
        python: 'Python',

        html: 'HTML',
        xml: 'XML',

        css: 'CSS',
        json: 'JSON',

        bash: 'Bash',
        sh: 'Shell',
        shell: 'Shell',

        sql: 'SQL',
        swift: 'Swift',
        kotlin: 'Kotlin',
        java: 'Java',

        cpp: 'C++',
        c: 'C',
        csharp: 'C#',

        php: 'PHP',
        rust: 'Rust',
        go: 'Go',

        yaml: 'YAML',
        yml: 'YAML',

        markdown: 'Markdown',
        plaintext: 'Текст'
    };


    function element(tag, name, value) {

        const node =
            document.createElement(tag);

        if (name) node.className = name;

        if (value !== undefined) {

            node.textContent =
                String(value);
        }

        return node;
    }


    function decorateCode(pre) {

        const code =
            pre.querySelector('code');

        if (!code) return pre;

        const match =
            code.className.match(
                /(?:^|\s)language-([^\s]+)/
            );

        const lang = (
            match?.[1] || 'plaintext'
        ).toLowerCase();

        const title =
            languageNames[lang] ||
            lang.slice(0, 32);

        // Explicit languages only:
        // no expensive automatic detection.

        if (
            window.hljs &&
            window.hljs.getLanguage(lang) &&
            code.textContent.length <= 24000
        ) {

            try {

                window.hljs.highlightElement(code);

            } catch {

                // Plain text remains available.
            }
        }

        const card = element(
            'div',
            'veya-code'
        );

        const header = element(
            'div',
            'veya-code-header'
        );

        const label = element(
            'span',
            'veya-code-language',
            title
        );

        const copy = element(
            'button',
            'veya-code-copy'
        );

        copy.type = 'button';

        copy.dataset.veyaCopy = '1';

        copy.setAttribute(
            'aria-label',
            'Копировать блок кода'
        );

        // Static trusted SVG.

        copy.innerHTML = `
            <svg viewBox="0 0 24 24"
                 width="17"
                 height="17"
                 fill="none"
                 stroke="currentColor"
                 stroke-width="1.7"
                 stroke-linecap="round"
                 stroke-linejoin="round"
                 aria-hidden="true">
                <rect x="8" y="8"
                      width="12" height="12"
                      rx="2.5"/>
                <path d="M16 5V4H6
                         a2 2 0 0 0-2 2v10h1"/>
            </svg>
            <span>Копировать</span>
        `;

        header.append(label, copy);

        pre.replaceWith(card);

        card.append(header, pre);

        return card;
    }


    // ======================================
    // RESPONSIVE TABLES
    // ======================================

    function decorateTable(table) {

        const wrapper = element(
            'div',
            'veya-table'
        );

        wrapper.tabIndex = 0;

        wrapper.setAttribute(
            'role',
            'region'
        );

        wrapper.setAttribute(
            'aria-label',
            'Таблица ответа'
        );

        table.replaceWith(wrapper);

        wrapper.append(table);

        return wrapper;
    }


    // ======================================
    // MATH RENDERING
    // ======================================

    function decorateMath(node) {

        if (!window.katex) return;

        const formula =
            node.dataset.tex || '';

        if (
            !formula ||
            formula.length > 4000
        ) return;

        const original =
            node.textContent;

        try {

            window.katex.render(
                formula,
                node,
                {
                    displayMode:
                        node.dataset.display === 'true',

                    throwOnError: true,
                    trust: false,

                    strict: 'ignore',

                    maxExpand: 300,
                    maxSize: 12,

                    macros: {}
                }
            );

            node.classList.add(
                'veya-math-ready'
            );

        } catch {

            node.textContent = original;
        }
    }


    function decorateBlock(node) {

        if (node.nodeType !== 1) {
            return node;
        }

        for (const pre of [
            ...node.querySelectorAll('pre')
        ]) {

            decorateCode(pre);
        }

        for (const table of [
            ...node.querySelectorAll('table')
        ]) {

            decorateTable(table);
        }

        for (const math of [
            ...node.querySelectorAll(
                '.veya-math-source'
            )
        ]) {

            decorateMath(math);
        }

        if (node.matches('pre')) {

            node = decorateCode(node);

        } else if (node.matches('table')) {

            node = decorateTable(node);

        } else if (
            node.matches('.veya-math-source')
        ) {

            decorateMath(node);
        }

        for (const link of
            node.querySelectorAll('a')
        ) {

            link.target = '_blank';

            link.rel =
                'noopener noreferrer';
        }

        return node;
    }


    // ======================================
    // RENDERER
    // Preserve completed blocks and scroll.
    // ======================================

    function createRenderer(bubble, options) {

        const root = element(
            'div',
            'veya-rich'
        );

        bubble.append(root);

        let blocks = [];

        let lastText = null;

        root.addEventListener(
            'click',
            async event => {

                const copy =
                    event.target.closest(
                        '[data-veya-copy]'
                    );

                if (copy && root.contains(copy)) {

                    const code =
                        copy.closest('.veya-code')
                            ?.querySelector('pre code');

                    if (!code) return;

                    const text =
                        code.textContent || '';

                    try {

                        await options.copy(text);

                    } catch {

                        // Existing copy handler
                        // provides error feedback.
                    }

                    return;
                }

                const link =
                    event.target.closest('a[href]');

                if (
                    link &&
                    root.contains(link) &&
                    /^https?:\/\//i.test(link.href)
                ) {

                    if (options.open(link.href)) {

                        event.preventDefault();
                    }
                }
            }
        );


        function update(text) {

            text = String(text || '');

            if (text === lastText) return;

            try {

                const fragment =
                    parseMarkdown(text);

                const rawNodes = [
                    ...fragment.children
                ];

                const next = [];

                for (
                    let i = 0;
                    i < rawNodes.length;
                    i++
                ) {

                    const raw = rawNodes[i];

                    const signature =
                        raw.outerHTML;

                    const previous = blocks[i];

                    if (
                        previous &&
                        previous.signature === signature
                    ) {

                        next.push(previous);

                        continue;
                    }

                    const node =
                        decorateBlock(raw);

                    if (previous) {

                        const oldScroll =
                            previous.node.matches('.veya-table')
                            ? previous.node
                            : previous.node.querySelector(
                                'pre,.veya-table'
                            );

                        const newScroll =
                            node.matches('.veya-table')
                            ? node
                            : node.querySelector(
                                'pre,.veya-table'
                            );

                        const left =
                            oldScroll?.scrollLeft || 0;

                        previous.node.replaceWith(
                            node
                        );

                        if (newScroll) {

                            newScroll.scrollLeft =
                                left;
                        }

                    } else {

                        root.append(node);
                    }

                    next.push({
                        signature,
                        node
                    });
                }

                for (
                    let i = next.length;
                    i < blocks.length;
                    i++
                ) {

                    blocks[i].node.remove();
                }

                blocks = next;

                lastText = text;

            } catch {

                // If formatting fails, never lose
                // the actual response.

                root.textContent = text;

                root.style.whiteSpace =
                    'pre-wrap';

                blocks = [];

                lastText = null;
            }
        }

        return { root, update };
    }


    // ======================================
    // SAVED CHAT RENDERING
    // ======================================

    function render(bubble, value, options) {

        const renderer =
            createRenderer(bubble, options);

        renderer.update(value);
    }


    // ======================================
    // LIVE MARKDOWN STREAMING
    // Adaptive typing speed, no artificial
    // delay after the model finishes.
    // ======================================

    function createStream(
        bubble,
        viewport,
        options
    ) {

        const reduced = matchMedia(
            '(prefers-reduced-motion: reduce)'
        ).matches;

        let renderer = null;

        let queue = [];

        let visible = '';

        let timer = null;
        let lastFrame = 0;

        let finishing = false;
        let closed = false;

        let finishTimer = null;

        let resolver = null;
        let finishPromise = null;


        function nearBottom() {

            return viewport.scrollHeight
                - viewport.clientHeight
                - viewport.scrollTop < 100;
        }


        function draw() {

            const follow = nearBottom();

            if (!renderer) {

                bubble.replaceChildren();

                bubble.style.whiteSpace =
                    'normal';

                renderer = createRenderer(
                    bubble,
                    options
                );

                renderer.root.classList.add(
                    'veya-live'
                );
            }

            renderer.update(visible);

            if (follow) {

                viewport.scrollTop =
                    viewport.scrollHeight;
            }
        }


        function settle() {

            clearInterval(timer);
            clearTimeout(finishTimer);

            timer = null;
            finishTimer = null;

            closed = true;

            renderer?.root.classList.remove(
                'veya-live'
            );

            if (resolver) {

                const resolve = resolver;

                resolver = null;

                resolve();
            }
        }


        function flush() {

            if (closed) return;

            visible += queue.splice(0).join('');

            if (visible) draw();

            settle();
        }


        function tick() {

            if (closed) return;

            if (!queue.length) {

                clearInterval(timer);

                timer = null;

                if (finishing) settle();

                return;
            }

            const now = performance.now();

            const dt = Math.min(
                100,
                Math.max(20, now - lastFrame)
            );

            lastFrame = now;

            const speed = Math.min(
                2000,
                Math.max(
                    115,
                    queue.length * 3.2
                )
            );

            const count = reduced
                ? queue.length
                : Math.max(
                    1,
                    Math.ceil(speed * dt / 1000)
                );

            visible += queue
                .splice(0, count)
                .join('');

            draw();

            if (!queue.length && finishing) {

                settle();
            }
        }


        function start() {

            if (
                timer !== null ||
                closed
            ) return;

            lastFrame =
                performance.now();

            timer = setInterval(
                tick,
                48
            );
        }


        return {

            push(text) {

                if (
                    closed ||
                    finishing ||
                    !text
                ) return;

                queue.push(
                    ...Array.from(String(text))
                );

                start();
            },


            finish(immediately = false) {

                if (closed) {

                    return Promise.resolve();
                }

                finishing = true;

                if (
                    immediately ||
                    reduced ||
                    !queue.length
                ) {

                    flush();

                    return Promise.resolve();
                }

                if (finishPromise) {

                    return finishPromise;
                }

                finishPromise =
                    new Promise(resolve => {

                        resolver = resolve;

                        start();

                        // Finish quickly, even
                        // if browser timers slow down.

                        finishTimer =
                            setTimeout(flush, 650);
                    });

                return finishPromise;
            }
        };
    }


    window.VeyaRender = {

        version: '1.0.0',

        render,

        createStream
    };

})();
