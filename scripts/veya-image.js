
/* VEYA IMAGE ENGINE 1.0 */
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

            if (final) placeholder.remove();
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

    function actions(value) {
        const row = node('div', 'vi-actions');

        const edit = button(
            'Редактировать',
            () => openDialog(value)
        );

        const save = button(
            'Сохранить',
            () => deliver(value, save)
        );

        row.append(edit, save);
        return row;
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

        bubble.append(view.root, actions(message.veyaImage));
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
            content: (source ? 'Измени изображение: ' :
                'Создай изображение: ') + prompt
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

            bubble.append(actions(result));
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

    // IMAGE PROMPT DIALOG

    function openDialog(source = null, consume = false) {
        if (busy() || readingFile) return;

        const dialog = node('dialog', 'vi-dialog');

        const title = node(
            'h2', '',
            source ? 'Редактировать изображение' :
                'Создать изображение'
        );

        const text = node('textarea', 'vi-input');

        text.placeholder = source
            ? 'Что изменить на фотографии?'
            : 'Опиши изображение…';

        text.maxLength = 2000;
        text.value = consume ? input.value.trim() : '';
        text.setAttribute('aria-label', text.placeholder);

        const cancel = button('Отмена', () => dialog.close());

        const create = button('Создать', () => {
            const prompt = text.value.trim();

            if (!prompt) return;

            dialog.close();
            start(prompt, source, consume);
        });

        create.classList.add('vi-primary');

        const controls = node('div', 'vi-dialog-actions');

        controls.append(cancel, create);
        dialog.append(title, text, controls);

        document.body.append(dialog);

        dialog.addEventListener(
            'close', () => dialog.remove(), { once: true }
        );

        dialog.showModal();
    }

    icons.generateImage =
        '<rect x="3" y="3" width="18" height="18" rx="4"/>' +
        '<circle cx="8.5" cy="8.5" r="1.5"/>' +
        '<path d="m3 17 5-5 4 4 4-6 5 7"/>';

    menuItem(
        'plusMenu',
        'generateImage',
        'Создать изображение',
        () => {
            closePopover();

            if (attachment?.kind === 'text') {
                notify('Сначала убери документ из вложений');
                return;
            }

            openDialog(
                attachment?.kind === 'image'
                    ? attachment.data : null,
                true
            );
        }
    );

    const previousSend = sendMessage;

    sendMessage = function(spokenText) {
        const text = input.value.trim();

        const create =
            /^(?:создай|сгенерируй|нарисуй)\s+(?:мне\s+)?(?:фото|фотографию|изображение|картинку|рисунок)(?:\s|$|[,:])/i
                .test(text);

        const edit =
            attachment?.kind === 'image' &&
            /^(?:измени|отредактируй)\s/i.test(text);

        if (
            typeof spokenText !== 'string' &&
            attachment?.kind !== 'text' &&
            (create || edit)
        ) {
            return start(
                text,
                attachment?.kind === 'image'
                    ? attachment.data : null,
                true
            );
        }

        return previousSend(spokenText);
    };

    window.VeyaImage = { version: '1.0.0' };

    render();

})();
