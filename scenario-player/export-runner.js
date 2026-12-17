'use strict';

/**
 * Deterministic Offline Video & Subtitle Exporter Runner (runs inside isolated export.html iframe).
 *
 * Uses ExportClock (virtual clock) + AdvPlayer + OfflineSound + WebCodecs (VideoEncoder H.264 /
 * AudioEncoder AAC) + OfflineAudioContext (48 kHz stereo mastering) and streams encoded chunks
 * zero-copy to the parent SCTranslationStudio window for mp4-muxer packaging & .ass generation.
 */
(function initOfflineExportRunner() {
    const parentOrigin = (window.location.origin && window.location.origin !== 'null')
        ? window.location.origin
        : '*';

    function postParent(payload, transfer) {
        try {
            window.parent.postMessage(payload, parentOrigin, transfer || []);
        } catch (_) {
            try {
                window.parent.postMessage(payload, '*', transfer || []);
            } catch (__) {}
        }
    }

    const SCZH_FONT_YUANTI_PRIMARY = 'https://yiyiko.github.io/ShinyColors-zh/data/font/yuanti.woff2';
    const SCZH_FONT_YUANTI_FALLBACK = 'https://cdn.jsdelivr.net/gh/Yiyiko/ShinyColors-zh@gh-pages/data/font/yuanti.woff2';
    const SCZH_FONT_HEITI_PRIMARY = 'https://yiyiko.github.io/ShinyColors-zh/data/font/heiti.woff2';
    const SCZH_FONT_HEITI_FALLBACK = 'https://cdn.jsdelivr.net/gh/Yiyiko/ShinyColors-zh@gh-pages/data/font/heiti.woff2';

    function injectExportFonts(language) {
        const existing = document.getElementById('sczh-export-fonts');
        if (existing) existing.remove();
        const style = document.createElement('style');
        style.id = 'sczh-export-fonts';
        const isCn = language === 'cn';
        const yuantiSrc = `url('${SCZH_FONT_YUANTI_PRIMARY}') format('woff2'), url('${SCZH_FONT_YUANTI_FALLBACK}') format('woff2'), url('${ASSET_PATH}/fonts/yuanti.woff2') format('woff2')`;
        const heitiSrc = `url('${SCZH_FONT_HEITI_PRIMARY}') format('woff2'), url('${SCZH_FONT_HEITI_FALLBACK}') format('woff2')`;
        style.textContent = isCn
            ? `
@font-face { font-family: 'Yuanti'; font-display: swap; src: ${yuantiSrc}; }
@font-face { font-family: 'HummingStd-E-1'; font-display: swap; src: ${yuantiSrc}; }
@font-face { font-family: 'HummingStd-E-2'; font-display: swap; src: ${yuantiSrc}; }
@font-face { font-family: 'UDKakugo'; font-weight: 400; font-display: swap; src: ${heitiSrc}, url('${ASSET_PATH}/fonts/primula-UDKakugo_SmallPr6-B-1.woff2') format('woff2'); }
@font-face { font-family: 'UDKakugo'; font-weight: 700; font-display: swap; src: ${yuantiSrc}, url('${ASSET_PATH}/fonts/primula-UDKakugo_SmallPr6-B-1.woff2') format('woff2'); }
`
            : `
@font-face { font-family: 'UDKakugo'; src: url('${ASSET_PATH}/fonts/primula-UDKakugo_SmallPr6-B-1.woff2') format('woff2'); font-weight: bold; }
@font-face { font-family: 'UDKakugo'; src: url('${ASSET_PATH}/fonts/primula-UDKakugo_SmallPr6-B-2.woff2') format('woff2'); font-weight: bold; unicode-range: U+20000-2FA1F; }
@font-face { font-family: 'HummingStd-E-1'; src: url('${ASSET_PATH}/fonts/primula-HummingStd-E-1.woff2') format('woff2'); }
@font-face { font-family: 'HummingStd-E-2'; src: url('${ASSET_PATH}/fonts/primula-HummingStd-E-2.woff2') format('woff2'); }
@font-face { font-family: 'Yuanti'; font-display: swap; src: ${yuantiSrc}; }
`;
        document.head.appendChild(style);
        if (isCn) {
            USED_FONT.length = 0;
            USED_FONT.push('Yuanti', 'UDKakugo', 'HummingStd-E-1', 'HummingStd-E-2');
            USED_FONT_SPEAKER.length = 0;
            USED_FONT_SPEAKER.push('Yuanti', 'UDKakugo', 'HummingStd-E-1', 'HummingStd-E-2');
        }
    }

    function nativeSleep(ms) {
        return new Promise((resolve) => exportNative.timeout(resolve, ms));
    }

    function recordGain(gains, at, value) {
        const last = gains[gains.length - 1];
        const prev = gains[gains.length - 2];
        if (last && prev && Math.abs(last[1] - value) < 1e-4 && Math.abs(prev[1] - value) < 1e-4) {
            last[0] = at;
        } else {
            gains.push([at, value]);
        }
    }

    function isAudioUrl(url) {
        return /\.(?:m4a|mp3|ogg|wav)(?:[?#].*)?$/i.test(String(url || ''));
    }

    function cloneBufferSource(src) {
        if (!src) return undefined;
        if (src instanceof ArrayBuffer) return src.slice(0);
        if (ArrayBuffer.isView(src)) {
            return src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
        }
        return undefined;
    }

    function encodeWavStereo16(audioBuffer) {
        const numChannels = 2;
        const sampleRate = audioBuffer.sampleRate;
        const length = audioBuffer.length;
        const left = audioBuffer.getChannelData(0);
        const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
        const dataBytes = length * numChannels * 2;
        const buffer = new ArrayBuffer(44 + dataBytes);
        const view = new DataView(buffer);
        const writeStr = (off, s) => {
            for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
        };
        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + dataBytes, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, numChannels, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * numChannels * 2, true);
        view.setUint16(32, numChannels * 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, dataBytes, true);
        let offset = 44;
        for (let i = 0; i < length; i++) {
            const l = Math.max(-1, Math.min(1, left[i]));
            const r = Math.max(-1, Math.min(1, right[i]));
            view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
            view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
            offset += 4;
        }
        return buffer;
    }

    let cancelled = false;
    let running = false;

    async function selectVideoEncoderConfig(width, height, fps, bitrate) {
        if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') {
            throw new Error('当前浏览器不支持 WebCodecs VideoEncoder，请使用 Edge / Chrome 或桌面端进行视频导出（或切换为「极速仅导出 ASS 字幕」）。');
        }
        const codecs = fps >= 60
            ? ['avc1.64002a', 'avc1.4d002a', 'avc1.42e02a', 'avc1.640028', 'avc1.42e028']
            : width >= 1920
                ? ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']
                : ['avc1.42e01f', 'avc1.4d001f', 'avc1.64001f'];
        const accelList = ['no-preference', 'prefer-hardware', 'prefer-software'];
        for (const codec of codecs) {
            for (const hardwareAcceleration of accelList) {
                const candidate = {
                    codec,
                    width,
                    height,
                    bitrate,
                    framerate: fps,
                    hardwareAcceleration,
                    // 'realtime' disables H.264 B-frame reordering so chunk DTS/PTS stay strictly monotonic for mp4-muxer
                    latencyMode: 'realtime',
                    avc: { format: 'avc' },
                };
                try {
                    const res = await VideoEncoder.isConfigSupported(candidate);
                    if (res && res.supported) {
                        return Object.assign({}, res.config || candidate, { latencyMode: 'realtime' });
                    }
                } catch (_) {}
            }
        }
        throw new Error(`当前运行环境不支持 H.264 ${width}x${height}@${fps}fps 编码`);
    }

    async function selectAudioEncoderConfig(sampleRate, channels) {
        if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') {
            return null;
        }
        const candidates = [
            { codec: 'mp4a.40.2', muxCodec: 'aac', bitrate: 192000 },
            { codec: 'opus', muxCodec: 'opus', bitrate: 160000 },
        ];
        for (const item of candidates) {
            const candidate = {
                codec: item.codec,
                sampleRate,
                numberOfChannels: channels,
                bitrate: item.bitrate,
            };
            try {
                const res = await AudioEncoder.isConfigSupported(candidate);
                if (res && res.supported) {
                    return { config: res.config || candidate, muxCodec: item.muxCodec };
                }
            } catch (_) {}
        }
        return null;
    }

    async function runExportJob(job) {
        if (running) return;
        running = true;
        cancelled = false;

        const {
            rawTracks,
            language = 'cn',
            assOnly = false,
            hideDialogueBox = false,
            width = 1920,
            height = 1080,
            fps = 60,
            bitrate = 16_000_000,
            endHoldSeconds = 1.8,
            masterVolume = 0.85,
        } = job;

        const emitProgress = (phase, pct, detail, extra) => {
            postParent(Object.assign({
                type: 'sczh:export:progress',
                phase,
                progress: Math.max(0, Math.min(100, Math.round(pct))),
                detail,
            }, extra || {}));
        };

        let app = null;
        let player = null;
        let videoEncoder = null;
        let audioEncoder = null;

        const cleanupAll = () => {
            try { if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close(); } catch (_) {}
            try { if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close(); } catch (_) {}
            try { player && player._movieLayer && player._movieLayer.reset && player._movieLayer.reset(); } catch (_) {}
            try { app && app.destroy(true, { children: true, texture: true, baseTexture: true }); } catch (_) {}
            app = null;
            player = null;
        };

        try {
            emitProgress('preparing', 2, '正在准备离线渲染引擎与字体...');

            const targetAudioSelection = assOnly ? null : await selectAudioEncoderConfig(48000, 2);
            const targetAudioConfig = targetAudioSelection ? targetAudioSelection.config : null;
            const targetAudioMuxCodec = targetAudioSelection ? targetAudioSelection.muxCodec : null;
            const targetVideoConfig = assOnly ? null : await selectVideoEncoderConfig(width, height, fps, bitrate);

            // Tell parent muxer what tracks to expect BEFORE encoding begins
            postParent({
                type: 'sczh:export:initMuxer',
                assOnly,
                width,
                height,
                fps,
                hasAudioTrack: Boolean(targetAudioConfig),
                audioMuxCodec: targetAudioMuxCodec || 'aac',
                sampleRate: 48000,
                channels: 2,
            });

            injectExportFonts(language);
            if (!assOnly) {
                try {
                    const fontTasks = [];
                    if (document.fonts && typeof document.fonts.load === 'function') {
                        fontTasks.push(document.fonts.load('22px "Yuanti"', '原来如此您在打听大家想要的真乃約束'));
                        fontTasks.push(document.fonts.load('24px "Yuanti"', 'はづきプロデューサー'));
                    }
                    await Promise.race([Promise.allSettled(fontTasks), nativeSleep(8000)]);
                } catch (_) {}
            }

            if (cancelled) throw new Error('用户已取消导出');

            // Apply language to tracks
            const localizedTracks = rawTracks.map((track) => {
                if (!track || typeof track !== 'object') return track;
                const next = Object.assign({}, track);
                if (language === 'cn') {
                    if (next.speaker && !next.speaker_ja) next.speaker_ja = next.speaker;
                    if (typeof next.text_cn === 'string' && next.text_cn.trim()) next.text = next.text_cn;
                    if (typeof next.select_cn === 'string' && next.select_cn.trim()) next.select = next.select_cn;
                }
                return next;
            });

            const converter = new AdvResourceConverter();
            const convertedTracks = converter.convertResourcePaths(localizedTracks);
            const resourceUrls = converter.extractResourceList(convertedTracks, { includeLogTextFrames: false });

            // Build manifest: split audio URLs (for OfflineSound + OfflineAudioContext) vs visual URLs (for PIXI)
            const audioUrlMap = new Map(); // key -> url
            const visualItems = [];

            const addManifestItem = (key, url) => {
                if (!url) return;
                if (isAudioUrl(url)) {
                    if (!audioUrlMap.has(key)) audioUrlMap.set(key, url);
                } else {
                    visualItems.push([key, url]);
                }
            };

            addManifestItem('uiParts', UI_PARTS_URL);
            addManifestItem('uiCommonParts', UI_COMMON_PARTS_URL);
            addManifestItem('uiCommonAtlas', UI_COMMON_ATLAS_URL);
            addManifestItem('uiInitPop', `${ASSET_PATH}/images/ui/init/parts_pop.json`);
            addManifestItem(UI_TAP_SE_KEY, UI_TAP_SE_URL);
            addManifestItem(UI_CANCEL_SE_KEY, UI_CANCEL_SE_URL);
            addManifestItem(SELECT_ANSWER_SE_KEY, SELECT_ANSWER_SE_URL);
            addManifestItem(PRODUCER_BUBBLE_KEY, PRODUCER_BUBBLE_URL);
            addManifestItem(TAP_EFFECT_PARTICLES_KEY, TAP_EFFECT_PARTICLES_URL);
            addManifestItem(TAP_EFFECT_PARTICLE_CONFIG_KEY, TAP_EFFECT_PARTICLE_CONFIG_URL);
            addManifestItem(TAP_EFFECT_FEATHER_CONFIG_KEY, TAP_EFFECT_FEATHER_CONFIG_URL);

            let maxSelects = 0;
            let curSelects = 0;
            convertedTracks.forEach((t) => {
                if (t.select) {
                    curSelects += Array.isArray(t.select) ? t.select.length : 1;
                    maxSelects = Math.max(maxSelects, curSelects);
                } else {
                    curSelects = 0;
                }
            });
            for (let i = 1; i <= Math.min(maxSelects, 5); i++) {
                addManifestItem(`selectFrame${i}`, SELECT_FRAME_URL(i));
            }
            for (const u of resourceUrls) {
                addManifestItem(u, u);
            }

            // Step 1: Decode audio metadata (and retain decoded AudioBuffers for offline mixing)
            const decodeCtx = new OfflineAudioContext(1, 2, 48000);
            const decodedAudioByUrl = new Map(); // url -> AudioBuffer
            const uniqueAudioUrls = Array.from(new Set(audioUrlMap.values()));

            emitProgress('loading_audio', 5, `正在解析 ${uniqueAudioUrls.length} 个音频素材时长...`);
            let audioDone = 0;
            // Concurrency-limited decode (4 at a time)
            const audioQueue = uniqueAudioUrls.slice();
            async function decodeWorker() {
                while (audioQueue.length > 0 && !cancelled) {
                    const url = audioQueue.shift();
                    if (!url) continue;
                    try {
                        const resp = await fetch(url, { mode: 'cors' });
                        if (resp.ok) {
                            const ab = await resp.arrayBuffer();
                            if (ab.byteLength > 64) {
                                const decoded = await decodeCtx.decodeAudioData(ab);
                                if (decoded && decoded.duration > 0) {
                                    decodedAudioByUrl.set(url, decoded);
                                }
                            }
                        }
                    } catch (_) {
                        // Optional audio failure should not abort entire export
                    }
                    audioDone += 1;
                    if (audioDone % 4 === 0 || audioDone === uniqueAudioUrls.length) {
                        const pct = 5 + (audioDone / Math.max(1, uniqueAudioUrls.length)) * (assOnly ? 25 : 13);
                        emitProgress('loading_audio', pct, `音频解析 ${audioDone}/${uniqueAudioUrls.length}`);
                    }
                }
            }
            await Promise.all(Array.from({ length: 4 }, () => decodeWorker()));
            if (cancelled) throw new Error('用户已取消导出');

            // Step 2: Create PIXI renderer & load visual assets
            PIXI.utils.skipHello();
            gsap.registerPlugin(PixiPlugin);
            PixiPlugin.registerPIXI(PIXI);

            const renderRes = assOnly ? 1 : Math.min(2.5, Math.max(1.5, height / 640));
            if (typeof ScenarioRenderQuality !== 'undefined') {
                ScenarioRenderQuality.configurePixi(PIXI, renderRes, renderRes);
            }
            app = new PIXI.Application({
                width: 1136,
                height: 640,
                backgroundColor: 0x000000,
                antialias: !assOnly,
                autoDensity: false,
                resolution: renderRes,
                autoStart: false,
                preserveDrawingBuffer: !assOnly,
                sharedTicker: false,
            });
            document.body.appendChild(app.view);

            const loader = PIXI.Loader.shared;
            loader.reset();
            loader.pre((resource, next) => {
                if (/^https?:\/\//i.test(resource.url)) resource.crossOrigin = 'anonymous';
                next();
            });

            // Wire OfflineSound mocks into PIXI.Loader.shared.resources
            const recordedSounds = [];
            const activeSoundInstances = [];
            const nowSec = () => exportClock.ms / 1000;

            class OfflineSound extends PIXI.utils.EventEmitter {
                constructor(url, duration, options) {
                    super();
                    this.url = url;
                    this.duration = duration;
                    this.loop = !!(options && options.loop);
                    this.stopped = false;
                    this._volume = 1;
                    this.record = {
                        url,
                        start: nowSec(),
                        duration,
                        loop: this.loop,
                        gains: [[nowSec(), 1]],
                        stop: null,
                    };
                    recordedSounds.push(this.record);
                    activeSoundInstances.push(this);
                    if (!this.loop) {
                        this.timer = exportClock.setTimeout(() => {
                            this.stopped = true;
                            this.record.stop = nowSec();
                            this.emit('end');
                        }, Math.max(50, duration * 1000));
                    }
                }
                get volume() { return this._volume; }
                set volume(val) {
                    this._volume = val;
                    recordGain(this.record.gains, nowSec(), val);
                }
                stop() {
                    if (this.stopped) return;
                    this.stopped = true;
                    this.record.stop = nowSec();
                    if (this.timer) exportClock.clearTimeout(this.timer);
                }
                get paused() { return false; }
                set paused(_) {}
            }

            for (const [key, url] of audioUrlMap.entries()) {
                const decoded = decodedAudioByUrl.get(url);
                const duration = decoded ? decoded.duration : 1.5;
                const soundObj = {
                    url,
                    duration,
                    volume: 1,
                    play: (options) => new OfflineSound(url, duration, options),
                };
                loader.resources[key] = { url, sound: soundObj };
                if (!loader.resources[url]) {
                    loader.resources[url] = loader.resources[key];
                }
            }

            // Load visual assets (in ass_only mode, only load lightweight UI parts so TextPlayer/AdvPlayer run cleanly)
            const visualToLoad = assOnly
                ? visualItems.filter(([k]) => ['uiParts', 'uiCommonParts', 'uiCommonAtlas'].includes(k))
                : visualItems;
            const seenKeys = new Set();
            for (const [key, url] of visualToLoad) {
                if (seenKeys.has(key) || loader.resources[key]) continue;
                seenKeys.add(key);
                loader.add(key, url, { crossOrigin: /^https?:\/\//i.test(url) ? 'anonymous' : undefined });
            }

            emitProgress('loading_assets', assOnly ? 32 : 20, `正在载入演出视觉素材 (${seenKeys.size} 项)...`);
            const onProg = (ldr) => {
                const p = (assOnly ? 32 : 20) + ((ldr.progress || 0) / 100) * (assOnly ? 10 : 12);
                emitProgress('loading_assets', p, `视觉素材加载 ${Math.round(ldr.progress || 0)}%`);
            };
            loader.onProgress.add(onProg);
            loader.onError.add(() => { /* tolerate non-critical missing assets */ });
            await new Promise((resolve) => loader.load(resolve));
            loader.onProgress.detachAll();
            loader.onError.detachAll();

            if (cancelled) throw new Error('用户已取消导出');

            // Step 3: Construct AdvPlayer and install deterministic virtual clock hooks
            player = new AdvPlayer(app, { masterVolume });
            app.stage.addChild(player.stageObj);

            // Hide dialogue box & HUD when exporting "clean video for external ASS subtitles"
            if (hideDialogueBox && !assOnly) {
                if (player._scenarioPlayer && player._scenarioPlayer.stageObj) {
                    player._scenarioPlayer.stageObj.renderable = false;
                }
                if (player._mainController && player._mainController.stageObj) {
                    player._mainController.stageObj.visible = false;
                }
            } else if (player._mainController && player._mainController.stageObj) {
                // Always hide interactive HUD buttons (AUTO/SKIP/LOG) in exported video
                player._mainController.stageObj.visible = false;
            }

            // Install subtitle frame change tracker
            const subtitleChanges = [];
            let currentSegment = null;
            let lastSegment = null;
            let currentFrame = 0;

            const dialogue = player._scenarioPlayer;
            dialogue.on('play', () => {
                const prefix = (dialogue._textPlayer && dialogue._textPlayer._content) || '';
                const idx = player._trackManager ? player._trackManager._current : -1;
                currentSegment = {
                    index: idx,
                    append: Boolean(prefix),
                    newline: prefix.endsWith('\n'),
                };
            });

            const captureSubtitle = () => {
                const textContent = (dialogue._textPlayer && dialogue._textPlayer._content) || '';
                const bodyObj = dialogue._textObj;
                const activeDialogue = Boolean(
                    bodyObj &&
                    bodyObj.visible &&
                    textContent &&
                    !player._selectList.active &&
                    !player._isMoviePlaying,
                );
                const cur = activeDialogue ? currentSegment : null;
                if (cur === lastSegment) return;
                lastSegment = cur;
                subtitleChanges.push(cur ? Object.assign({ frame: currentFrame }, cur) : { frame: currentFrame, index: null });
            };

            // Install ending & choice auto-flow
            const outroIndex = typeof OfflineFlow !== 'undefined' ? OfflineFlow.terminalOutro(localizedTracks) : -1;
            const storyNodes = typeof OfflineFlow !== 'undefined'
                ? new Set(OfflineFlow.storyNodeIndices(localizedTracks))
                : new Set();
            const seenNodes = new Set();
            let ending = null;
            let endedAt = null;
            let choiceReadyAt = null;
            let choicePickedCount = 0;

            const completeExport = () => {
                if (endedAt != null) return;
                endedAt = nowSec();
                try { player.pause(); } catch (_) {}
            };

            const beginEnding = () => {
                if (ending || endedAt != null) return;
                ending = { startedAt: null, deadline: null };
            };

            const advanceEnding = () => {
                if (!ending || endedAt != null) return;
                if (ending.startedAt == null) {
                    if (player._scenarioPlayer.playing || (player._currentVoiceEndHandler && !player._currentVoiceIsLooping)) {
                        return;
                    }
                    ending.startedAt = nowSec();
                    ending.deadline = nowSec() + endHoldSeconds;
                }
                if (nowSec() >= ending.deadline - 1e-6) {
                    completeExport();
                }
            };

            const origForward = player._forward;
            player._forward = function wrappedForward() {
                if (ending || endedAt != null) return;
                const mgr = this._trackManager;
                if (mgr && mgr.currentTrack && mgr.currentTrack.text && !this._selectList.active) {
                    const isTerminal = typeof OfflineFlow !== 'undefined' &&
                        OfflineFlow.terminalDialogue(localizedTracks, mgr._current, mgr._nextLabel);
                    if (isTerminal) {
                        beginEnding();
                        return;
                    }
                }
                return origForward.apply(this, arguments);
            };

            const origPlayTrack = player._playTrack;
            player._playTrack = function wrappedPlayTrack(track) {
                if (ending || endedAt != null) return;
                const idx = this._trackManager ? this._trackManager._current : -1;
                if (idx === outroIndex && outroIndex >= 0) {
                    completeExport();
                    return;
                }
                if (storyNodes.has(idx)) seenNodes.add(idx);
                return origPlayTrack.call(this, track);
            };

            player.on('end', () => beginEnding());

            const advanceChoices = () => {
                if (ending || endedAt != null) return;
                const list = player._selectList;
                if (!list || !list.active || list._selecting) {
                    choiceReadyAt = null;
                    return;
                }
                if (choiceReadyAt == null) choiceReadyAt = nowSec();
                if (nowSec() - choiceReadyAt < 2.0) return;
                const items = list._items || [];
                if (items.length === 0) return;
                const chosen = items[choicePickedCount % items.length];
                choicePickedCount += 1;
                choiceReadyAt = null;
                list._onSelectItem(chosen, chosen._textValue, chosen._ssvNextLabel, chosen._metadata);
            };

            // Step 4: Prepare offscreen 16:9 blit canvas & WebCodecs VideoEncoder
            let blitCanvas = null;
            let blitCtx = null;
            let encoderError = null;
            let encodedVideoFrames = 0;

            if (!assOnly) {
                blitCanvas = document.createElement('canvas');
                blitCanvas.width = width;
                blitCanvas.height = height;
                blitCtx = blitCanvas.getContext('2d', { alpha: false });
                blitCtx.imageSmoothingEnabled = true;
                blitCtx.imageSmoothingQuality = 'high';

                videoEncoder = new VideoEncoder({
                    output(chunk, metadata) {
                        const bytes = new Uint8Array(chunk.byteLength);
                        chunk.copyTo(bytes);
                        const decoderConfig = metadata && metadata.decoderConfig
                            ? {
                                codec: metadata.decoderConfig.codec,
                                codedWidth: metadata.decoderConfig.codedWidth,
                                codedHeight: metadata.decoderConfig.codedHeight,
                                description: cloneBufferSource(metadata.decoderConfig.description),
                            }
                            : null;
                        const transfer = [bytes.buffer];
                        if (decoderConfig && decoderConfig.description) {
                            transfer.push(decoderConfig.description);
                        }
                        postParent({
                            type: 'sczh:export:videoChunk',
                            chunkType: chunk.type,
                            timestamp: chunk.timestamp,
                            duration: chunk.duration,
                            data: bytes.buffer,
                            decoderConfig,
                        }, transfer);
                        encodedVideoFrames += 1;
                    },
                    error(err) {
                        encoderError = err instanceof Error ? err : new Error(String(err));
                    },
                });
                videoEncoder.configure(targetVideoConfig);
            }

            // Lock virtual clock right before starting playback
            app.ticker.stop();
            PIXI.Ticker.shared.stop();
            PIXI.Ticker.system.stop();
            gsap.ticker.sleep();
            gsap.ticker.lagSmoothing(0);
            window.requestAnimationFrame = () => 0;
            window.cancelAnimationFrame = () => {};
            window.setTimeout = exportClock.setTimeout.bind(exportClock);
            window.clearTimeout = exportClock.clearTimeout.bind(exportClock);

            player.start(convertedTracks);
            player.applyControlPreset('AUTO');

            const dtPixi = 60 / fps;
            const dtSec = 1 / fps;
            const maxFrames = fps * 60 * 20; // 20 min safety guard
            const batchSize = assOnly ? 45 : 4;
            const aspectFitScale = Math.min(width / 1136, height / 640);
            const drawW = Math.round(1136 * aspectFitScale);
            const drawH = Math.round(640 * aspectFitScale);
            const drawX = Math.floor((width - drawW) / 2);
            const drawY = Math.floor((height - drawH) / 2);
            const tStartReal = exportNative.now();

            emitProgress('rendering', assOnly ? 45 : 34, assOnly ? '极速推进虚拟时钟采集帧级字幕时间轴...' : '开始确定性逐帧渲染与 H.264 编码...');

            while (endedAt == null && currentFrame < maxFrames) {
                if (cancelled) throw new Error('用户已取消导出');
                if (encoderError) throw encoderError;

                for (let b = 0; b < batchSize && endedAt == null && currentFrame < maxFrames; b++) {
                    if (cancelled) throw new Error('用户已取消导出');
                    exportClock.advanceTo((currentFrame * 1000) / fps);

                    if (currentFrame > 0) {
                        player.update(dtPixi);
                        // Advance Spine character skeletons deterministically on virtual clock
                        if (player._characterStage && player._characterStage._spineMap) {
                            for (const spine of player._characterStage._spineMap.values()) {
                                if (spine && spine.autoUpdate && typeof spine.update === 'function') {
                                    try { spine.update(dtSec); } catch (_) {}
                                }
                            }
                        }
                    }

                    gsap.ticker.tick();
                    gsap.ticker.sleep();
                    advanceChoices();
                    advanceEnding();

                    if (!assOnly) {
                        app.renderer.render(app.stage);
                        blitCtx.fillStyle = '#000000';
                        blitCtx.fillRect(0, 0, width, height);
                        blitCtx.drawImage(app.view, drawX, drawY, drawW, drawH);

                        const timestamp = Math.round((currentFrame * 1_000_000) / fps);
                        const duration = Math.round(1_000_000 / fps);
                        const vFrame = new VideoFrame(blitCanvas, {
                            timestamp,
                            duration,
                            alpha: 'discard',
                        });
                        try {
                            videoEncoder.encode(vFrame, { keyFrame: currentFrame % (fps * 2) === 0 });
                        } finally {
                            vFrame.close();
                        }
                    }

                    captureSubtitle();
                    for (const inst of activeSoundInstances) {
                        if (!inst.stopped) recordGain(inst.record.gains, nowSec(), inst.volume);
                    }

                    currentFrame += 1;

                    // Backpressure guard so VideoEncoder queue never grows unbounded
                    if (videoEncoder && videoEncoder.encodeQueueSize > 4) {
                        while (videoEncoder.encodeQueueSize > 2 && !cancelled && !encoderError) {
                            await nativeSleep(4);
                        }
                    }
                }

                const storyPct = storyNodes.size > 0 ? seenNodes.size / storyNodes.size : 0;
                const progressBase = assOnly ? 45 : 34;
                const progressSpan = assOnly ? 52 : 46;
                const elapsedSec = ((exportNative.now() - tStartReal) / 1000).toFixed(1);
                const videoSec = (currentFrame / fps).toFixed(1);
                emitProgress(
                    'rendering',
                    progressBase + storyPct * progressSpan,
                    assOnly
                        ? `时间轴扫描：${videoSec}s（第 ${currentFrame} 帧 · 进度 ${seenNodes.size}/${Math.max(1, storyNodes.size)}）`
                        : `渲染编码：已出 ${currentFrame} 帧（成片 ${videoSec}s · 耗时 ${elapsedSec}s）`,
                    { frame: currentFrame, durationSec: currentFrame / fps },
                );

                // Yield cleanly to browser event loop
                await nativeSleep(0);
            }

            if (cancelled) throw new Error('用户已取消导出');

            // Flush video encoder
            if (videoEncoder) {
                emitProgress('flushing_video', 81, '正在冲刷 H.264 视频帧缓冲区...');
                await videoEncoder.flush();
                if (encoderError) throw encoderError;
                videoEncoder.close();
                videoEncoder = null;
            }

            const totalDurationSec = Math.max(0.2, currentFrame / fps);

            // Release heavy WebGL/Spine GPU textures before allocating full stereo PCM buffer
            try { player && player._movieLayer && player._movieLayer.reset && player._movieLayer.reset(); } catch (_) {}
            try { app && app.destroy(true, { children: true, texture: true, baseTexture: true }); } catch (_) {}
            app = null;
            player = null;

            // Step 5: Deterministic 48 kHz Offline Audio Mix & AAC encoding
            let audioFallbackWav = null;
            if (!assOnly) {
                emitProgress('mixing_audio', 84, `正在离线合成 48kHz 立体声音轨（${recordedSounds.length} 条音频事件）...`);
                const sampleRate = 48000;
                const totalSamples = Math.max(sampleRate, Math.ceil(totalDurationSec * sampleRate));
                const mixCtx = new OfflineAudioContext(2, totalSamples, sampleRate);
                const compressor = mixCtx.createDynamicsCompressor();
                compressor.threshold.value = -14;
                compressor.knee.value = 18;
                compressor.ratio.value = 4;
                compressor.attack.value = 0.005;
                compressor.release.value = 0.15;

                const masterGain = mixCtx.createGain();
                masterGain.gain.value = Math.max(0, Math.min(1.5, masterVolume));
                masterGain.connect(compressor);
                compressor.connect(mixCtx.destination);

                for (const rec of recordedSounds) {
                    const buf = decodedAudioByUrl.get(rec.url);
                    if (!buf) continue;
                    const startAt = Math.max(0, rec.start);
                    if (startAt >= totalDurationSec) continue;
                    const stopAt = rec.stop != null
                        ? Math.min(totalDurationSec, rec.stop)
                        : (rec.loop ? totalDurationSec : Math.min(totalDurationSec, startAt + buf.duration));
                    if (stopAt <= startAt + 0.005) continue;

                    const src = mixCtx.createBufferSource();
                    src.buffer = buf;
                    src.loop = Boolean(rec.loop);
                    const g = mixCtx.createGain();
                    const gains = rec.gains && rec.gains.length > 0 ? rec.gains : [[startAt, 1]];
                    g.gain.setValueAtTime(Math.max(0, gains[0][1]), startAt);
                    for (let i = 1; i < gains.length; i++) {
                        const t = Math.max(startAt, Math.min(stopAt, gains[i][0]));
                        g.gain.linearRampToValueAtTime(Math.max(0, gains[i][1]), t);
                    }
                    src.connect(g);
                    g.connect(masterGain);
                    src.start(startAt);
                    try { src.stop(stopAt); } catch (_) {}
                }

                const renderedAudio = await mixCtx.startRendering();
                if (cancelled) throw new Error('用户已取消导出');

                if (targetAudioConfig) {
                    emitProgress('encoding_audio', 91, `正在编码 ${String(targetAudioMuxCodec || 'aac').toUpperCase()} 立体声音轨...`);
                    let audioErr = null;
                    audioEncoder = new AudioEncoder({
                        output(chunk, metadata) {
                            const bytes = new Uint8Array(chunk.byteLength);
                            chunk.copyTo(bytes);
                            const decoderConfig = metadata && metadata.decoderConfig
                                ? {
                                    codec: metadata.decoderConfig.codec,
                                    sampleRate: metadata.decoderConfig.sampleRate,
                                    numberOfChannels: metadata.decoderConfig.numberOfChannels,
                                    description: cloneBufferSource(metadata.decoderConfig.description),
                                }
                                : null;
                            const transfer = [bytes.buffer];
                            if (decoderConfig && decoderConfig.description) {
                                transfer.push(decoderConfig.description);
                            }
                            postParent({
                                type: 'sczh:export:audioChunk',
                                chunkType: chunk.type,
                                timestamp: chunk.timestamp,
                                duration: chunk.duration,
                                data: bytes.buffer,
                                decoderConfig,
                            }, transfer);
                        },
                        error(err) {
                            audioErr = err instanceof Error ? err : new Error(String(err));
                        },
                    });
                    audioEncoder.configure(targetAudioConfig);

                    const ch0 = renderedAudio.getChannelData(0);
                    const ch1 = renderedAudio.numberOfChannels > 1 ? renderedAudio.getChannelData(1) : ch0;
                    const chunkSamples = sampleRate; // 1 second per AudioData
                    for (let offset = 0; offset < renderedAudio.length; offset += chunkSamples) {
                        if (cancelled) throw new Error('用户已取消导出');
                        if (audioErr) throw audioErr;
                        const count = Math.min(chunkSamples, renderedAudio.length - offset);
                        const planar = new Float32Array(count * 2);
                        planar.set(ch0.subarray(offset, offset + count), 0);
                        planar.set(ch1.subarray(offset, offset + count), count);
                        const audioData = new AudioData({
                            format: 'f32-planar',
                            sampleRate,
                            numberOfFrames: count,
                            numberOfChannels: 2,
                            timestamp: Math.round((offset * 1_000_000) / sampleRate),
                            data: planar,
                        });
                        try {
                            audioEncoder.encode(audioData);
                        } finally {
                            audioData.close();
                        }
                        if (audioEncoder.encodeQueueSize > 4) await nativeSleep(4);
                    }
                    await audioEncoder.flush();
                    if (audioErr) throw audioErr;
                    audioEncoder.close();
                    audioEncoder = null;
                } else {
                    emitProgress('encoding_audio', 92, '浏览器不支持 AAC 编码，已生成无损 .wav 伴音...');
                    audioFallbackWav = encodeWavStereo16(renderedAudio);
                }
            }

            emitProgress('finalizing', 98, '正在封装成片与生成 ASS 字幕...');
            const transfer = audioFallbackWav ? [audioFallbackWav] : [];
            postParent({
                type: 'sczh:export:done',
                encodedFrames: currentFrame,
                encodedVideoFrames,
                fps,
                durationSec: totalDurationSec,
                subtitleChanges,
                audioFallbackWav,
                hasAudioTrack: Boolean(targetAudioConfig),
            }, transfer);
        } catch (err) {
            cleanupAll();
            postParent({
                type: 'sczh:export:error',
                message: err && err.message ? err.message : String(err),
                cancelled,
            });
        } finally {
            running = false;
        }
    }

    window.addEventListener('message', (event) => {
        if (event.source !== window.parent) return;
        if (parentOrigin !== '*' && event.origin !== parentOrigin) return;
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'sczh:export:start') {
            void runExportJob(msg);
        } else if (msg.type === 'sczh:export:cancel') {
            cancelled = true;
        }
    });

    postParent({ type: 'sczh:export:ready' });
})();
