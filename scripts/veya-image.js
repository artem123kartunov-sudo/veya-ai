
/* VEYA IMAGE ENGINE 1.1 */
(() => {
    'use strict';

    const valid = value =>
        typeof value === 'string' &&
        value.length <= 5600000 &&
        /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(value);

    function node(tag, cls, text) {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    }

    function button(text, fn) {
        const b = node('button', 'vi-button', text);
        b.type = 'button';
        b.onclick = fn;
        return b;
    }

    // IMAGE GENERATION ANIMATION

    function stage() {
        const root = node('div', 'vi-card');
        const frame = node('div', 'vi-frame');
        const placeholder = node('div', 'vi-placeholder');
        const status = node(
            'div', 'vi-status', 'Создаю изображение…'
        );

        status.setAttribute('role', 'status');

        frame.append(placeholder);
        root.append(frame, status);

        async function show(value, final = false) {
            if (!valid(value)) {
                throw Error('Некорректное изображение');
            }

            const img = node(
                'img',
                final ? 'vi-photo vi-final' : 'vi-photo vi-partial'
            );

            img.alt = 'Изображение Веи';
            img.src = value;

            if (img.decode) {
                await img.decode();
            }

            const old = Array.from(
                frame.querySelectorAll('img')
            );

            frame.append(img);

            setTimeout(() => {
                old.forEach(n => n.remove());
            }, 500);

            status.textContent = final
                ? 'Изображение готово'
                : 'Уточняю детали…';

            
            if (final) {
                placeholder.remove();

                frame.classList.add('vi-ready');

                status.hidden = true;

                frame.tabIndex = 0;
                frame.setAttribute('role','button');

                frame.setAttribute(
                    'aria-label',
                    'Открыть изображение'
                );

                frame.onclick = () => openViewer(value);

                frame.onkeydown = event => {
                    if (
                        event.key === 'Enter' ||
                        event.key === ' '
                    ) {
                        event.preventDefault();
                        openViewer(value);
                    }
                };
            }

        }

        return { root, frame, status, show };
    }

    // STREAMING IMAGE API

    async function generate(prompt, source, signal, onFrame) {
        const response = await fetch(API_URL + '/image', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'text/event-stream'
            },
            signal,
            body: JSON.stringify({
                initData: tg.initData,
                prompt,
                image: source || null
            })
        });

        if (!response.ok) {
            const data = await response.json().catch(() => null);

            throw Error(
                typeof data?.error === 'string'
                    ? data.error
                    : 'Генерация недоступна: ' + response.status
            );
        }

        function imageValue(data) {
            const b64 = data.b64_json;
            const format = data.output_format || 'jpeg';

            return typeof b64 === 'string'
                ? 'data:image/' + format + ';base64,' + b64
                : null;
        }

        if (!(response.headers.get('content-type') || '')
            .includes('text/event-stream')) {

            const data = await response.json();

            const value = imageValue({
                ...data,
                ...data.data?.[0]
            });

            if (!valid(value)) throw Error('Пустой ответ');

            await onFrame(value, true);
            return value;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        let buffer = '';
        let finalImage = null;

        async function event(block) {
            const raw = block.split(/\r?\n/)
                .filter(s => s.startsWith('data:'))
                .map(s => s.slice(5).trimStart())
                .join('\n');

            if (!raw || raw === '[DONE]') return;

            const data = JSON.parse(raw);

            if (data.type === 'error' || data.error) {
                throw Error('Ошибка генерации изображения');
            }

            const value = imageValue(data);

            if (!valid(value)) return;

            const type = String(data.type || '');

            if (type.endsWith('.partial_image')) {
                await onFrame(value, false);
            }

            if (type.endsWith('.completed')) {
                finalImage = value;
                await onFrame(value, true);
            }
        }

        try {
            while (!finalImage) {
                const part = await reader.read();

                if (part.done) {
                    buffer += decoder.decode();
                    if (buffer.trim()) await event(buffer);
                    break;
                }

                buffer += decoder.decode(
                    part.value, { stream: true }
                );

                let match;

                while ((match = /\r?\n\r?\n/.exec(buffer))) {
                    const block = buffer.slice(0, match.index);

                    buffer = buffer.slice(
                        match.index + match[0].length
                    );

                    await event(block);

                    if (finalImage) break;
                }

                if (buffer.length > 8000000) {
                    throw Error('Превышен размер потока');
                }
            }

            if (!finalImage) {
                throw Error('Генерация не завершена');
            }

            return finalImage;

        } finally {
            try { await reader.cancel(); } catch {}
            reader.releaseLock();
        }
    }

    // SAVE THROUGH TELEGRAM

    async function deliver(value, control) {
        if (!valid(value) || !tg?.initData) return;

        control.disabled = true;

        try {
            const response = await fetch(
                API_URL + '/image/deliver?name=VEYA-Image.jpg',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        initData: tg.initData,
                        image: value
                    })
                }
            );

            const data = await response.json().catch(() => null);

            if (!response.ok || data?.ok === false || data?.error) {
                throw Error(
                    typeof data?.error === 'string'
                        ? data.error
                        : 'Не удалось отправить фотографию'
                );
            }

            notify('Фотография отправлена в чат с Веей');

        } catch (error) {
            notify(error.message || 'Ошибка сохранения');
        } finally {
            control.disabled = false;
        }
    }


    function openViewer(value) {
        if (!valid(value)) return;

        if (document.getElementById('viImageViewer')) return;

        const dialog = node('dialog','vi-viewer');
        dialog.id = 'viImageViewer';

        const header = node('div','vi-viewer-header');

        const title = node('span','','Изображение');

        const save = button('Сохранить',()=>{
            deliver(value,save);
        });

        const close = button('×',()=>{
            dialog.close();
        });

        close.setAttribute('aria-label','Закрыть');

        header.append(title,save,close);

        const img = node('img','vi-viewer-photo');
        img.src = value;
        img.alt = 'Изображение Веи';

        dialog.append(header,img);

        document.body.append(dialog);

        dialog.addEventListener('close',()=>{
            dialog.remove();
        },{once:true});

        dialog.showModal();
    }

    // COMPACT HISTORY PREVIEW

    async function preview(value) {
        if (value.length <= 400000) return value;

        const img = new Image();
        img.src = value;
        await img.decode();

        const canvas = document.createElement('canvas');
        const scale = Math.min(
            1, 768 / Math.max(img.width, img.height)
        );

        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));

        const ctx = canvas.getContext('2d');

        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const result = canvas.toDataURL('image/jpeg', 0.72);

        return valid(result) && result.length <= 400000
            ? result
            : '';
    }

    // INTEGRATION WITH VEYA CHAT

    const previousRender = renderMessage;

    renderMessage = function(message, target) {
        if (
            message.role !== 'assistant' ||
            !valid(message.veyaImage)
        ) {
            return previousRender(message, target);
        }

        const row = node('article', 'message assistant');
        const bubble = node('div', 'bubble');
        const view = stage();

        bubble.append(view.root);
        row.append(bubble);
        target.append(row);

        view.show(message.veyaImage, true).catch(() => {
            view.status.textContent = 'Не удалось открыть изображение';
        });
    };

    async function start(prompt, source = null, consume = false) {
        prompt = String(prompt || '').trim();

        if (busy() || readingFile || !prompt) return;

        if (!tg?.initData) {
            notify('Открой Вею через Telegram');
            return;
        }

        if (prompt.length > 2000) {
            notify('Описание слишком длинное');
            return;
        }

        if (source && !valid(source)) {
            notify('Фотография слишком большая');
            return;
        }

        const c = currentChat() || createChat(prompt.slice(0, 50));

        if (isLocked(c) && unlocked?.id !== c.id) return;

        const job = {
            controller: new AbortController(),
            stopped: false
        };

        chatGeneration = job;
        pending = true;

        const originalText = input.value;
        const originalAttachment = attachment;

        c.messages.push({
            role: 'user',
            content: prompt
        });

        stopRecognition();

        if (consume) {
            input.value = '';
            clearAttachment();
            resizeInput();
        }

        updateControls();
        render();

        const row = node('article', 'message assistant');
        const bubble = node('div', 'bubble');
        const view = stage();

        bubble.append(view.root);
        row.append(bubble);

        chat.querySelector('.chat-inner').append(row);
        scrollBottom();

        const timer = setTimeout(
            () => job.controller.abort(), 180000
        );

        try {
            const result = await generate(
                prompt,
                source,
                job.controller.signal,
                async (value, final) => {
                    if (!job.stopped) {
                        await view.show(value, final);
                    }
                }
            );

            if (job.stopped) throw Error('Генерация остановлена');

            const message = {
                role: 'assistant',
                content: 'Изображение создано.',
                veyaImage: result,
                veyaImagePreview: await preview(result)
                    .catch(() => '')
            };

            c.messages.push(message);

            if (!await persistChat(c)) {
                message.veyaImagePreview = '';
                await persistChat(c);

                notify(
                    'Сохрани фото: в истории недостаточно места'
                );
            }

            await commitStagedWallpaper(c.id);

            scrollBottom();
            haptic();

        } catch (error) {
            row.remove();

            c.messages.pop();

            if (consume) {
                input.value = originalText;
                attachment = originalAttachment;
                if (attachment) showAttachment();
            }

            render();

            notify(
                job.stopped ? 'Генерация остановлена' :
                error.name === 'AbortError' ? 'Время ожидания истекло' :
                error.message || 'Ошибка генерации'
            );

        } finally {
            clearTimeout(timer);

            chatGeneration = null;
            pending = false;

            updateControls();
            resizeInput();
            renderHistory();

            await handleRelock();
        }
    }


    // AUTOMATIC IMAGE REQUEST DETECTION

    function imageIntent(text,source) {

        const t = String(text || '')
            .toLowerCase()
            .replace(/ё/g,'е')
            .trim();

        if (!t) return false;

        if (/^(?:не\s|как\s|почему\s|что\s)/i.test(t)) {
            return false;
        }

        const visual =
            /(?:фото|фотографи|изображени|картинк|рисунок|иллюстраци|аватар|обои|портрет|логотип|арт)/i;

        const command =
            /(?:^|[\s,])(?:создай|сгенерируй|нарисуй|сделай|нарисуйте|создайте|изобрази|generate|draw|create)(?=\s|$)/i;

        const textTask =
            /^(?:пожалуйста[, ]+)?(?:создай|сделай|напиши|сгенерируй)\s+(?:мне\s+)?(?:текст|код|промпт|описание|отчет|таблицу|презентацию|документ|инструкцию|обзор|список|план)/i;

        if (textTask.test(t)) return false;

        if (command.test(t) && visual.test(t)) {
            return true;
        }

        if (/^(?:пожалуйста[, ]+)?(?:нарисуй|изобрази|draw)\s/i.test(t)) {
            return true;
        }

        if (
            source &&
            /^(?:измени|отредактируй|перекрась|замени|убери|удали|добавь|сделай|осветли|затемни)\s/i.test(t)
        ) {
            return true;
        }

        const car =
            /(?:бмв|bmw|porsche|порше|мерседес|mercedes|audi|ауди)/i;

        const color =
            /(?:черн|бел|красн|син|зелен|серебрист|серую)/i;

        return /^(?:сделай|создай)\s/i.test(t)
            && car.test(t)
            && color.test(t);
    }

    function previousImage() {

        const messages =
            currentChat()?.messages || [];

        const last = [...messages].reverse()
            .find(m=>m.role==='assistant');

        return valid(last?.veyaImage)
            ? last.veyaImage
            : null;
    }

    const previousSend = sendMessage;

    sendMessage = function(spokenText) {

        if (typeof spokenText === 'string') {
            return previousSend(spokenText);
        }

        const text = input.value.trim();

        if (attachment?.kind === 'text') {
            return previousSend(spokenText);
        }

        let source =
            attachment?.kind === 'image'
                ? attachment.data
                : null;

        const edit =
            /^(?:измени|отредактируй|перекрась|замени|убери|удали|добавь|сделай|осветли|затемни)\s/i
                .test(text);

        if (!source && edit) {
            source = previousImage();
        }

        if (imageIntent(text,source)) {
            return start(text,source,true);
        }

        return previousSend(spokenText);
    };

    window.VeyaImage = { version: '1.1.0' };

    render();

})();
