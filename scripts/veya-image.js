
/* VEYA IMAGE ENGINE 1.2 */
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

                root.querySelector(
                    '.vi-quick-actions'
                )?.remove();

                const tools = node(
                    'div','vi-quick-actions'
                );

                tools.append(downloadButton(value));
                root.append(tools);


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



    // VEYA IMAGE LIBRARY 1.2

    function imageFile(value) {
        if (!valid(value)) throw Error('Неверное фото');

        const parts = value.split(',');
        const mime = parts[0].split(':')[1].split(';')[0];
        const binary = atob(parts[1]);
        const bytes = new Uint8Array(binary.length);

        for (let i=0; i<binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        const ext = mime === 'image/jpeg'
            ? 'jpg' : mime.split('/')[1];

        return new File(
            [bytes],
            'VEYA-'+Date.now()+'.'+ext,
            {type:mime}
        );
    }

    async function saveDevice(value,control) {
        if (control.disabled) return;

        control.disabled = true;

        try {
            const file = imageFile(value);
            const payload = {files:[file]};

            try {
                if (
                    typeof navigator.share === 'function' &&
                    navigator.canShare?.(payload)
                ) {
                    await navigator.share(payload);
                    return;
                }
            } catch(error) {
                if (error.name === 'AbortError') return;
            }

            const agreed = await ask({
                title:'Сохранение фотографии',
                description:
                    'Системное сохранение недоступно. '+
                    'Отправить фотографию в личный чат с Веей?',
                confirm:'Отправить'
            });

            if (agreed) {
                await deliver(value,control);
            }

        } catch {
            notify('Не удалось сохранить изображение');
        } finally {
            control.disabled = false;
        }
    }

    function downloadButton(value) {
        const b = button('',()=>{
            saveDevice(value,b);
        });

        b.classList.add('vi-download');
        b.title = 'Сохранить изображение';

        b.setAttribute(
            'aria-label','Сохранить изображение'
        );

        b.innerHTML = `
            <svg viewBox="0 0 24 24">
                <path d="M12 3v12"/>
                <path d="m7 10 5 5 5-5"/>
                <path d="M4 16v3a2 2 0 0 0 2 2h12
                         a2 2 0 0 0 2-2v-3"/>
            </svg>
        `;

        return b;
    }

    // PER-ACCOUNT IMAGE STORAGE

    let libraryDBPromise = null;
    let libraryInitPromise = null;

    function libraryDB() {
        if (!tg?.initData || userId === 'browser') {
            return Promise.reject(Error('Unauthorized'));
        }

        if (libraryDBPromise) return libraryDBPromise;

        libraryDBPromise = new Promise((resolve,reject)=>{
            const request = indexedDB.open(
                'veya_image_library_'+userId,1
            );

            request.onupgradeneeded = ()=>{
                const db = request.result;

                const tiles = db.createObjectStore(
                    'tiles',{keyPath:'id'}
                );

                tiles.createIndex('created','created');
                tiles.createIndex('chatId','chatId');

                db.createObjectStore('photos');
            };

            request.onsuccess = ()=>{
                const db = request.result;

                db.onversionchange = ()=>{
                    db.close();
                    libraryDBPromise = null;
                    libraryInitPromise = null;
                };

                resolve(db);
            };

            request.onerror = ()=>reject(request.error);
        }).catch(error=>{
            libraryDBPromise = null;
            throw error;
        });

        return libraryDBPromise;
    }

    async function libTx(stores,mode,work) {
        const db = await libraryDB();

        return new Promise((resolve,reject)=>{
            const tx = db.transaction(stores,mode);
            let result;

            tx.oncomplete = ()=>resolve(result);

            tx.onabort = ()=>reject(
                tx.error || Error('Storage error')
            );

            try {
                work(tx,value=>{result=value});
            } catch(error) {
                try {tx.abort()} catch {}
                reject(error);
            }
        });
    }

    // IMPORT EXISTING CHAT IMAGES ONCE

    function libraryReady() {
        if (libraryInitPromise) return libraryInitPromise;

        libraryInitPromise = libTx(
            ['tiles','photos'],
            'readwrite',
            tx=>{
                const tiles = tx.objectStore('tiles');
                const photos = tx.objectStore('photos');

                const marker = tiles.get('__import__');

                marker.onsuccess = ()=>{
                    if (marker.result) return;

                    if (storageBroken) {
                        tx.abort();
                        return;
                    }

                    let order = Date.now();

                    for (const conversation of chats) {
                        if (isLocked(conversation)) continue;

                        for (
                            let i=conversation.messages.length-1;
                            i>=0;
                            i--
                        ) {
                            const m = conversation.messages[i];

                            if (
                                m.role !== 'assistant' ||
                                !valid(m.veyaImage)
                            ) continue;

                            const id = crypto.randomUUID();

                            tiles.put({
                                id,
                                chatId:conversation.id,
                                created:order--,
                                thumb:m.veyaImage.length<=400000
                                    ? m.veyaImage : '',
                                imported:true
                            });

                            photos.put(m.veyaImage,id);
                        }
                    }

                    tiles.put({id:'__import__'});
                };
            }
        ).catch(error=>{
            libraryInitPromise = null;
            throw error;
        });

        return libraryInitPromise;
    }

    async function libraryStore(conversation,message) {
        if (
            isLocked(conversation) ||
            !valid(message.veyaImage)
        ) return;

        await libraryReady();

        const id = crypto.randomUUID();

        const record = {
            id,
            chatId:conversation.id,
            created:Date.now(),
            thumb:valid(message.veyaImagePreview)
                ? message.veyaImagePreview
                : message.veyaImage.length<=400000
                    ? message.veyaImage : ''
        };

        await libTx(
            ['tiles','photos'],
            'readwrite',
            tx=>{
                tx.objectStore('tiles').put(record);

                tx.objectStore('photos').put(
                    message.veyaImage,id
                );
            }
        );
    }

    async function libraryDelete(id) {
        await libTx(
            ['tiles','photos'],
            'readwrite',
            tx=>{
                tx.objectStore('tiles').delete(id);
                tx.objectStore('photos').delete(id);
            }
        );
    }

    async function libraryRemoveChat(chatId) {
        await libraryReady();

        await libTx(
            ['tiles','photos'],
            'readwrite',
            tx=>{
                const tiles = tx.objectStore('tiles');
                const photos = tx.objectStore('photos');

                const req = tiles.index('chatId')
                    .openCursor(IDBKeyRange.only(chatId));

                req.onsuccess = ()=>{
                    const cursor = req.result;

                    if (!cursor) return;

                    photos.delete(cursor.primaryKey);
                    cursor.delete();
                    cursor.continue();
                };
            }
        );
    }

    // REMOVE UNENCRYPTED LIBRARY COPIES BEFORE LOCKING

    const originalWallpaperLock = removeWallpaperForLock;

    removeWallpaperForLock = async function(id) {
        try {
            await libraryRemoveChat(id);
        } catch {
            notify(
                'Не удалось безопасно очистить копии фото'
            );
            return false;
        }

        return originalWallpaperLock(id);
    };

    function libraryPage(offset) {
        return libTx(['tiles'],'readonly',(tx,done)=>{
            const rows = [];
            let skipped = 0;

            const req = tx.objectStore('tiles')
                .index('created')
                .openCursor(null,'prev');

            req.onsuccess = ()=>{
                const cursor = req.result;

                if (!cursor || rows.length>=13) {
                    done(rows);
                    return;
                }

                const record = cursor.value;

                const ownerChat = chats.find(
                    x=>x.id===record.chatId
                );

                if (!ownerChat || !isLocked(ownerChat)) {
                    if (skipped<offset) skipped++;
                    else rows.push(record);
                }

                cursor.continue();
            };
        });
    }

    function libraryPhoto(id) {
        return libTx(['photos'],'readonly',(tx,done)=>{
            const request = tx.objectStore('photos').get(id);

            request.onsuccess = ()=>{
                done(request.result);
            };
        });
    }

    // LIBRARY INTERFACE

    async function openLibrary() {
        if (busy()) return;

        if (document.getElementById('viLibrary')) return;

        closeMenu();

        const dialog = node('dialog','vi-library');
        dialog.id = 'viLibrary';

        const header = node('div','vi-library-header');
        const title = node('h2','','Библиотека');

        const close = button('×',()=>dialog.close());

        close.setAttribute('aria-label','Закрыть');

        header.append(title,close);

        const body = node('div','vi-library-body');

        const status = node(
            'div','vi-library-status','Загрузка…'
        );

        status.setAttribute('role','status');

        const grid = node('div','vi-library-grid');

        const more = button('Показать ещё',()=>{
            load(false);
        });

        more.classList.add('vi-library-more');
        more.hidden = true;

        body.append(status,grid,more);
        dialog.append(header,body);

        document.body.append(dialog);

        let offset = 0;
        let loading = false;

        async function load(reset) {
            if (loading) return;

            loading = true;
            more.disabled = true;

            try {
                await libraryReady();

                if (reset) {
                    offset = 0;
                    grid.replaceChildren();
                }

                const rows = await libraryPage(offset);
                const visible = rows.slice(0,12);

                if (!dialog.open) return;

                for (const record of visible) {
                    const tile = button('',async()=>{
                        if (tile.disabled) return;

                        tile.disabled = true;

                        try {
                            const value = await libraryPhoto(
                                record.id
                            );

                            if (!dialog.open) return;
                            if (!valid(value)) {
                                throw Error('Image unavailable');
                            }

                            openViewer(value,async()=>{
                                await libraryDelete(record.id);
                                tile.remove();
                                offset = Math.max(0,offset-1);

                                if (!grid.children.length) {
                                    await load(true);
                                }
                            });

                        } catch {
                            status.hidden = false;
                            status.textContent =
                                'Не удалось открыть фото';
                        } finally {
                            tile.disabled = false;
                        }
                    });

                    tile.classList.add('vi-library-tile');

                    tile.setAttribute(
                        'aria-label','Открыть изображение'
                    );

                    if (valid(record.thumb)) {
                        const img = node('img');

                        img.src = record.thumb;
                        img.alt = 'Изображение Веи';
                        img.loading = 'lazy';

                        tile.append(img);

                    } else {
                        tile.textContent = 'Изображение';
                    }

                    grid.append(tile);
                }

                offset += visible.length;
                more.hidden = rows.length<=12;

                status.hidden = !!grid.children.length;

                status.textContent =
                    'Здесь будут твои изображения';

            } catch {
                status.hidden = false;
                status.textContent =
                    'Библиотека временно недоступна';
            } finally {
                loading = false;
                more.disabled = false;
            }
        }

        dialog.addEventListener('close',()=>{
            dialog.remove();
        },{once:true});

        dialog.showModal();

        await load(true);
    }

    const libraryLink = node(
        'button','sidebar-button vi-library-link'
    );

    libraryLink.id = 'veyaLibraryButton';
    libraryLink.type = 'button';

    libraryLink.innerHTML = `
        <span aria-hidden="true">
            <svg viewBox="0 0 24 24">
                <rect x="3" y="3" width="18" height="18" rx="4"/>
                <circle cx="8.5" cy="8.5" r="1.5"/>
                <path d="m3 17 5-5 4 4 4-6 5 7"/>
            </svg>
        </span>
        <span>Библиотека</span>
    `;

    libraryLink.onclick = openLibrary;

    document.getElementById('archiveButton')
        .before(libraryLink);

    if (tg?.initData) {
        libraryReady().catch(()=>{
            console.warn('VEYA_LIBRARY_INIT_FAILED');
        });
    }

    function openViewer(value,onDelete=null) {
        if (!valid(value)) return;

        if (document.getElementById('viImageViewer')) return;

        const dialog = node('dialog','vi-viewer');
        dialog.id = 'viImageViewer';

        const header = node('div','vi-viewer-header');

        const title = node('span','','Изображение');

        const save = downloadButton(value);

        const close = button('×',()=>{
            dialog.close();
        });

        close.setAttribute('aria-label','Закрыть');

        
        header.append(title,save);

        if (onDelete) {
            const remove = button('',async()=>{
                const agreed = await ask({
                    title:'Удалить изображение?',
                    description:
                        'Фото будет удалено из библиотеки. '+
                        'Копия в переписке может остаться.',
                    confirm:'Удалить'
                });

                if (!agreed) return;

                try {
                    await onDelete();
                    dialog.close();
                } catch {
                    notify('Не удалось удалить фото');
                }
            });

            remove.classList.add('vi-download');

            remove.setAttribute(
                'aria-label','Удалить изображение'
            );

            remove.innerHTML = `
                <svg viewBox="0 0 24 24">
                    <path d="M3 6h18M9 6V3h6v3"/>
                    <path d="m5 6 1 15h12l1-15"/>
                    <path d="M10 10v7M14 10v7"/>
                </svg>
            `;

            header.append(remove);
        }

        header.append(close);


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

            
            try {
                await libraryStore(c,message);
            } catch {
                notify(
                    'Фото создано, но не сохранено в библиотеке'
                );
            }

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

    window.VeyaImage = { version: '1.2.0' };

    render();

})();
