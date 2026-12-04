
/* VEYA FILES ENGINE 1.0 */

(() => {

    'use strict';

    const BASE = new URL(
        'vendor/veya-files-1.0/',
        document.baseURI
    );

    const MAX_FILE = 10 * 1024 * 1024;
    const MAX_TOTAL = 25 * 1024 * 1024;
    const MAX_TEXT = 120000;
    const SEND_LIMIT = 4200;

    const loads = new Map();

    function load(name, ready) {

        if (ready()) return Promise.resolve();

        if (!loads.has(name)) {

            const task = new Promise((resolve,reject) => {

                const script = document.createElement('script');

                script.src = new URL(name,BASE).href;

                script.onload = () => {
                    ready()
                        ? resolve()
                        : reject(Error('Библиотека недоступна'));
                };

                script.onerror = () =>
                    reject(Error('Не удалось загрузить модуль'));

                document.head.append(script);
            });

            loads.set(name,task);

            task.catch(() => loads.delete(name));
        }

        return loads.get(name);
    }

    function node(tag,cls,text) {

        const n = document.createElement(tag);

        if (cls) n.className = cls;

        if (text !== undefined) {
            n.textContent = String(text);
        }

        return n;
    }

    function extension(name) {
        return name.split('.').pop().toLowerCase();
    }

    function clean(text) {

        return String(text || '')
            .replace(/\u0000/g,'')
            .replace(/\r\n?/g,'\n')
            .trim();
    }

    function trimText(text,limit=MAX_TEXT) {

        if (text.length <= limit) return text;

        return text.slice(0,limit)
            + '\n\n[Достигнут предел извлечения текста]';
    }

    // ======================================
    // SAFE XML / OFFICE ARCHIVES
    // ======================================

    function parseXML(bytes) {

        const text = new TextDecoder().decode(bytes);

        if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
            throw Error('Неподдерживаемый XML');
        }

        const doc = new DOMParser().parseFromString(
            text,
            'application/xml'
        );

        if (doc.getElementsByTagName('parsererror').length) {
            throw Error('Повреждённый документ');
        }

        return doc;
    }

    function elements(root,name) {

        return Array.from(
            root.getElementsByTagNameNS('*',name)
        );
    }

    function textOf(root,name) {

        return elements(root,name)
            .map(n=>n.textContent || '')
            .join('');
    }

    async function officeArchive(file,kind) {

        await load(
            'fflate.js',
            ()=>!!window.fflate
        );

        const bytes = new Uint8Array(
            await file.arrayBuffer()
        );

        let total = 0;
        let entries = 0;

        return window.fflate.unzipSync(bytes,{

            filter(info) {

                const name = info.name;

                const wanted =
                    kind === 'docx'
                        ? name === 'word/document.xml'

                        : kind === 'pptx'
                            ? /^ppt\/slides\/slide\d+\.xml$/
                                .test(name)

                            : /^xl\/worksheets\/sheet\d+\.xml$/
                                .test(name)
                              || name === 'xl/sharedStrings.xml'
                              || name === 'xl/workbook.xml';

                if (!wanted) return false;

                entries++;
                total += info.originalSize;

                if (
                    !Number.isSafeInteger(info.originalSize) ||
                    info.originalSize > 4 * 1024 * 1024 ||
                    total > 16 * 1024 * 1024 ||
                    entries > 100
                ) {

                    throw Error(
                        'Документ слишком сложный или большой'
                    );
                }

                return true;
            }
        });
    }

    // ======================================
    // PDF READER
    // ======================================

    async function readPDF(file) {

        const pdfjs = await import(
            new URL('pdf.min.mjs',BASE).href
        );

        pdfjs.GlobalWorkerOptions.workerSrc =
            new URL('pdf.worker.min.mjs',BASE).href;

        const task = pdfjs.getDocument({

            data: new Uint8Array(
                await file.arrayBuffer()
            ),

            isEvalSupported: false,

            disableFontFace: true,

            cMapUrl: new URL('cmaps/',BASE).href,

            cMapPacked: true,

            standardFontDataUrl:
                new URL('standard_fonts/',BASE).href
        });

        try {

            const pdf = await task.promise;

            const parts = [];

            let size = 0;

            const pages = Math.min(pdf.numPages,30);

            for (let i=1; i<=pages; i++) {

                const page = await pdf.getPage(i);

                const result = await page.getTextContent();

                const text = result.items
                    .map(item =>
                        'str' in item
                            ? item.str + (item.hasEOL?'\n':' ')
                            : ''
                    )
                    .join('');

                parts.push(
                    'Страница ' + i + '\n' +
                    (text.trim() || '[Нет текстового слоя]')
                );

                size += text.length;

                page.cleanup();

                if (size > MAX_TEXT) {

                    parts.push('[Извлечение ограничено]');
                    break;
                }
            }

            if (pdf.numPages > pages) {

                parts.push(
                    '[Извлечены первые ' +
                    pages + ' из ' + pdf.numPages +
                    ' страниц]'
                );
            }

            return parts.join('\n\n');

        } finally {

            await task.destroy();
        }
    }

    // ======================================
    // WORD READER
    // ======================================

    async function readWord(file) {

        const archive = await officeArchive(file,'docx');

        if (!archive['word/document.xml']) {
            throw Error('Не найден текст Word');
        }

        const doc = parseXML(
            archive['word/document.xml']
        );

        return elements(doc,'p')
            .map(p=>textOf(p,'t'))
            .join('\n');
    }

    // ======================================
    // POWERPOINT READER
    // ======================================

    async function readSlides(file) {

        const archive = await officeArchive(file,'pptx');

        const keys = Object.keys(archive)
            .sort((a,b)=>a.localeCompare(b,undefined,{
                numeric:true
            }));

        if (!keys.length) {
            throw Error('Не найдены слайды');
        }

        const parts = keys.slice(0,40).map((key,i)=>{

            const doc = parseXML(archive[key]);

            return 'Слайд ' + (i+1) + '\n' +
                elements(doc,'p')
                    .map(p=>textOf(p,'t'))
                    .filter(Boolean)
                    .join('\n');
        });

        if (keys.length > 40) {
            parts.push('[Извлечены первые 40 слайдов]');
        }

        return parts.join('\n\n');
    }

    // ======================================
    // EXCEL READER
    // ======================================

    async function readExcel(file) {

        const archive = await officeArchive(file,'xlsx');

        const strings = archive['xl/sharedStrings.xml']
            ? elements(
                parseXML(archive['xl/sharedStrings.xml']),
                'si'
              ).map(n=>textOf(n,'t'))
            : [];

        const keys = Object.keys(archive)
            .filter(k=>/^xl\/worksheets\/sheet\d+\.xml$/.test(k))
            .sort((a,b)=>a.localeCompare(b,undefined,{
                numeric:true
            }));

        if (!keys.length) {
            throw Error('Не найдены листы Excel');
        }

        const parts = [];

        for (const [index,key] of keys.slice(0,10).entries()) {

            const doc = parseXML(archive[key]);

            const rows = elements(doc,'row');

            const lines = [];

            for (const row of rows.slice(0,300)) {

                const cells = elements(row,'c').slice(0,40);

                const values = cells.map(cell=>{

                    const type = cell.getAttribute('t');

                    const address =
                        cell.getAttribute('r') || '';

                    let value = textOf(cell,'v');

                    if (type === 's') {
                        value = strings[Number(value)] ?? '';
                    }

                    if (type === 'inlineStr') {
                        value = textOf(cell,'t');
                    }

                    const formula = textOf(cell,'f');

                    if (formula) {

                        value += ' [формула: =' +
                            formula + ']';
                    }

                    return address + ': ' + value;
                });

                lines.push(values.join(' | '));
            }

            parts.push(
                'Лист ' + (index+1) +
                '\n' + lines.join('\n')
            );

            if (rows.length > 300) {

                parts.push(
                    '[Извлечены первые 300 строк листа]'
                );
            }
        }

        if (keys.length > 10) {
            parts.push('[Извлечены первые 10 листов]');
        }

        return parts.join('\n\n');
    }

    // ======================================
    // UNIVERSAL FILE READER
    // ======================================

    async function read(file) {

        if (!file || !file.size) {
            throw Error('Пустой файл');
        }

        if (file.size > MAX_FILE) {
            throw Error('Максимум 10 МБ на файл');
        }

        const ext = extension(file.name);

        let text;

        if (ext === 'pdf') {

            text = await readPDF(file);

        } else if (ext === 'docx') {

            text = await readWord(file);

        } else if (ext === 'xlsx') {

            text = await readExcel(file);

        } else if (ext === 'pptx') {

            text = await readSlides(file);

        } else if (

            /^(txt|md|csv|tsv|json|xml|html|css|js|jsx|ts|tsx|py|sql|log|yaml|yml|java|kt|swift|cpp|c|h|cs|go|rs|php|sh|ini|toml)$/
                .test(ext)

        ) {

            if (file.size > 1024 * 1024) {
                throw Error('Текстовый файл больше 1 МБ');
            }

            text = await file.text();

            if (text.includes('\u0000')) {
                throw Error('Файл не является обычным текстом');
            }

        } else {

            throw Error('Формат пока не поддерживается');
        }

        text = clean(text);

        if (!text) {
            throw Error('Не удалось извлечь текст');
        }

        return {

            name: file.name,

            size: file.size,

            text: trimText(text)
        };
    }

    async function readMany(files) {

        files = Array.from(files);

        if (!files.length || files.length > 5) {
            throw Error('Можно выбрать от 1 до 5 файлов');
        }

        if (files.reduce((n,f)=>n+f.size,0) > MAX_TOTAL) {
            throw Error('Общий размер файлов — до 25 МБ');
        }

        const results = [];

        for (const file of files) {
            results.push(await read(file));
        }

        return results;
    }

    // ======================================
    // EXPORT HELPERS
    // ======================================

    function plain(text) {

        return String(text)
            .replace(/^#{1,6}\s+/gm,'')
            .replace(/^\s*>\s?/gm,'')
            .replace(/\*\*([^*\n]+)\*\*/g,'$1')
            .replace(/`([^`\n]+)`/g,'$1')
            .replace(/^```[^\n]*$/gm,'');
    }

    function tableRows(text) {

        const md = window.markdownit?.();

        if (!md) return [];

        const rows = [];

        let row = null;
        let cell = null;

        for (const token of md.parse(text,{})) {

            if (token.type === 'tr_open') {

                row = [];

            } else if (
                token.type === 'th_open' ||
                token.type === 'td_open'
            ) {

                cell = '';

            } else if (
                row &&
                cell !== null &&
                token.type === 'inline'
            ) {

                cell += plain(token.content);

            } else if (
                row &&
                (
                    token.type === 'th_close' ||
                    token.type === 'td_close'
                )
            ) {

                row.push(cell || '');

                cell = null;

            } else if (
                token.type === 'tr_close' &&
                row
            ) {

                rows.push(row);

                row = null;
            }
        }

        return rows;
    }

    function exportRows(text) {

        const rows = tableRows(text);

        return rows.length
            ? rows
            : [['Текст'],...plain(text)
                .split('\n')
                .filter(Boolean)
                .map(line=>[line])];
    }

    function safeName(name) {

        return String(name || 'VEYA Document')
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-')
            .replace(/\.+$/,'')
            .trim()
            .slice(0,80) || 'VEYA Document';
    }

    // ======================================
    // CREATE WORD
    // ======================================

    async function makeWord(title,text) {

        await load('docx.js',()=>!!window.docx);

        const d = window.docx;

        const children = [

            new d.Paragraph({

                text:title,

                heading:d.HeadingLevel.TITLE
            })
        ];

        for (const line of text.split('\n')) {

            const heading = line.match(/^(#{1,6})\s+(.+)/);

            if (heading) {

                children.push(new d.Paragraph({

                    text:plain(heading[2]),

                    heading:heading[1].length===1
                        ? d.HeadingLevel.HEADING_1
                        : d.HeadingLevel.HEADING_2,

                    spacing:{before:180,after:120}
                }));

            } else {

                children.push(new d.Paragraph({

                    text:plain(line),

                    spacing:{after:100}
                }));
            }
        }

        const doc = new d.Document({

            creator:'VEYA AI',

            title,

            styles:{

                default:{

                    document:{

                        run:{font:'Arial',size:22}
                    }
                }
            },

            sections:[{

                children
            }]
        });

        return d.Packer.toBlob(doc);
    }

    // ======================================
    // CREATE PDF
    // ======================================

    async function makePDF(title,text) {

        await load('pdfmake.js',()=>!!window.pdfMake);

        /* VEYA PDF FONT FIX 1.0.2 */

        await load(
            'vfs_fonts.js',
            () => Boolean(
                window.vfs?.['Roboto-Regular.ttf'] &&
                window.vfs?.['Roboto-Medium.ttf'] &&
                window.vfs?.['Roboto-Italic.ttf'] &&
                window.vfs?.['Roboto-MediumItalic.ttf']
            )
        );

        if (
            typeof window.pdfMake.addVirtualFileSystem
            === 'function'
        ) {
            window.pdfMake.addVirtualFileSystem(
                window.vfs
            );
        } else {
            window.pdfMake.vfs = window.vfs;
        }

        const content = [{

            text:title,

            fontSize:24,

            bold:true,

            margin:[0,0,0,18]
        }];

        for (const line of text.split('\n')) {

            const heading = /^#{1,6}\s/.test(line);

            content.push({

                text:plain(line) || ' ',

                fontSize:heading?15:11,

                bold:heading,

                margin:[0,heading?8:0,0,4]
            });
        }

        return new Promise((resolve,reject)=>{

            try {

                window.pdfMake.createPdf({

                    pageSize:'A4',

                    pageMargins:[40,42,40,42],

                    content,

                    defaultStyle:{

                        font:'Roboto',

                        lineHeight:1.18
                    },

                    info:{

                        title,

                        author:'VEYA AI'
                    },

                    footer:(page,total)=>({

                        text:page+' / '+total,

                        alignment:'center',

                        fontSize:9,

                        color:'#777777'
                    })

                }).getBlob(resolve);

            } catch(e) {

                reject(e);
            }
        });
    }

    // ======================================
    // CREATE EXCEL
    // ======================================

    async function makeExcel(title,text) {

        await load('exceljs.js',()=>!!window.ExcelJS);

        const workbook = new window.ExcelJS.Workbook();

        workbook.creator = 'VEYA AI';

        const sheet = workbook.addWorksheet('Данные');

        const rows = exportRows(text);

        for (const values of rows) {

            sheet.addRow(values.map(value=>{

                const v = String(value);

                if (
                    /^-?\d+(\.\d+)?$/.test(v) &&
                    Number.isFinite(Number(v)) &&
                    v.length < 15 &&
                    !/^0\d/.test(v)
                ) return Number(v);

                // User data remains text.
                // Never execute spreadsheet formulas.

                return v;
            }));
        }

        const header = sheet.getRow(1);

        header.font = {

            bold:true,

            color:{argb:'FFFFFFFF'}
        };

        header.fill = {

            type:'pattern',

            pattern:'solid',

            fgColor:{argb:'FF302642'}
        };

        header.height = 25;

        sheet.columns.forEach(column=>{

            let longest = 12;

            column.eachCell(cell=>{

                longest = Math.max(
                    longest,
                    String(cell.value ?? '').length
                );
            });

            column.width = Math.min(55,longest+3);
        });

        sheet.eachRow(row=>{

            row.alignment = {

                vertical:'top',

                wrapText:true
            };
        });

        sheet.views = [{
            state:'frozen',
            ySplit:1
        }];

        const bytes = await workbook.xlsx.writeBuffer();

        return new Blob([bytes],{

            type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
    }

    // ======================================
    // CREATE POWERPOINT
    // ======================================

    async function makeSlides(title,text) {

        await load(
            'pptxgen.js',
            ()=>!!(window.PptxGenJS || window.pptxgen)
        );

        const Pptx = window.PptxGenJS || window.pptxgen;

        const pptx = new Pptx();

        pptx.layout = 'LAYOUT_WIDE';

        pptx.author = 'VEYA AI';

        pptx.title = title;

        const cover = pptx.addSlide();

        cover.background = {color:'17141E'};

        cover.addText(title,{

            x:0.8,y:1.5,w:11.7,h:3,

            fontSize:30,

            bold:true,

            color:'FFFFFF',

            fontFace:'Arial'
        });

        cover.addText('VEYA AI',{

            x:0.8,y:6.5,w:11,h:0.4,

            fontSize:14,

            color:'BBA8F5'
        });

        let heading = 'Основная информация';

        let lines = [];

        function flush() {

            if (!lines.length) return;

            if (pptx._slides?.length >= 60) {
                throw Error('Презентация слишком большая');
            }

            const slide = pptx.addSlide();

            slide.background = {color:'F8F7FA'};

            slide.addText(heading,{

                x:0.65,y:0.45,w:12,h:0.9,

                fontSize:25,

                bold:true,

                color:'241D32',

                fontFace:'Arial'
            });

            slide.addText(lines.join('\n\n'),{

                x:0.75,y:1.6,w:11.8,h:5.1,

                fontSize:17,

                color:'312C39',

                valign:'top',

                fontFace:'Arial',

                breakLine:false
            });

            lines = [];
        }

        for (const raw of text.split('\n')) {

            if (!raw.trim()) continue;

            if (/^#{1,6}\s/.test(raw)) {

                flush();

                heading = plain(raw).slice(0,150);

                continue;
            }

            let line = plain(raw);

            while (line.length > 240) {

                const part = line.slice(0,240);

                lines.push(part);

                line = line.slice(240);

                if (lines.length >= 3) flush();
            }

            if (line) lines.push(line);

            if (lines.length >= 3) flush();
        }

        flush();

        const blob = await pptx.write({
            outputType:'blob'
        });

        return blob;
    }

    // ======================================
    // EXPORT DOCUMENT
    // ======================================

    async function make(format,title,text) {

        title = safeName(title);

        text = String(text || '');

        if (!text.trim()) {
            throw Error('Введите содержание документа');
        }

        if (text.length > 40000) {
            throw Error('Документ больше 40 000 символов');
        }

        let blob;

        if (format === 'pdf') {

            blob = await makePDF(title,text);

        } else if (format === 'docx') {

            blob = await makeWord(title,text);

        } else if (format === 'xlsx') {

            blob = await makeExcel(title,text);

        } else if (format === 'pptx') {

            blob = await makeSlides(title,text);

        } else if (format === 'csv') {

            const csv = exportRows(text)

                .map(row=>row.map(value=>{

                    let v = String(value);

                    if (
                        /^[\s]*[=+\-@]/.test(v) &&
                        !/^-?\d+(\.\d+)?$/.test(v)
                    ) v = "'" + v;

                    return '"' +
                        v.replace(/"/g,'""') +
                        '"';

                }).join(';'))

                .join('\r\n');

            blob = new Blob(['\uFEFF',csv],{
                type:'text/csv;charset=utf-8'
            });

        } else if (
            format === 'txt' ||
            format === 'md'
        ) {

            blob = new Blob([
                format==='txt'?plain(text):text
            ],{

                type:'text/plain;charset=utf-8'
            });

        } else {

            throw Error('Неподдерживаемый формат');
        }

        return new File(

            [blob],

            title+'.'+format,

            {

                type:blob.type ||
                    'application/octet-stream'
            }
        );
    }

    window.VeyaFiles = {

        version:'1.0.0',

        SEND_LIMIT,

        readMany,

        make,

        node
    };

})();
