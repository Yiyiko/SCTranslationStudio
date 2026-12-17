// AdvPlayer — coordinator. Mirrors enza's _e class.
// State machine, _onTap, _forward, _onEndText, _changeToWaiting, _playTrack
// reproduce the original behavior. Driven by app.ticker via update(delta).
class AdvPlayer extends PIXI.utils.EventEmitter {
    constructor(app, opts = {}) {
        super();
        this._app    = app;
        this._loader = PIXI.Loader.shared;

        this._bgLayer        = new BgLayer();
        this._middleFgLayer  = new MiddleFgLayer();
        this._characterStage = new CharacterStage(app);
        this._fgLayer        = new FgLayer();
        this._stillLayer     = new StillLayer();
        this._scenarioPlayer = new ScenarioPlayer();
        this._effectLayer    = new EffectLayer();
        this._movieLayer     = new MovieLayer();
        this._soundController = new SoundController(opts);
        this._selectList     = new SelectList(this._soundController);
        this._mainController = new MainController(this._soundController);
        this._scenarioLogLayer = new ScenarioLogLayer();
        this._tapEffectLayer = new TapEffectLayer();

        this._schedule       = new Schedule();
        this._trackManager   = null;

        this._state          = State.FREE;
        this._mode           = SpeedMode.MANUAL;
        this._effectSpeed    = 1;
        this._textSpeed      = 100;
        this._waitTime       = 200;
        this._autoWaitTime   = 0;
        this._isFast4Mode    = false;
        this._skipReserved   = false;
        this._currentSkipActionType = 'no_wait';
        this._currentVoice   = null;
        this._currentVoiceKeepActive = false;
        this._currentVoiceEndHandler = null;
        this._deferredTasks  = [];
        this._fatalError     = null;
        this._isMoviePlaying = false;
        this._instantStillAfterMovie = false;
        this._seekTargetTrack = -1;
        this._seekSavedPreset = null;

        this._container = new PIXI.Container();

        // interactionLayer — full-canvas tap surface. Use Container with an
        // explicit hitArea (more reliable across PIXI v6 builds than a 0-alpha
        // Graphics fill).
        this._interactionLayer = new PIXI.Container();
        this._interactionLayer.interactive = true;
        this._interactionLayer.hitArea = new PIXI.Rectangle(0, 0, 1136, 640);
        this._interactionLayer.on('pointertap', () => this._onTap());

        // Z-order matches enza: interaction layer is below selectable/content layers.
        const layers = [
            { stageObj: this._interactionLayer },
            this._bgLayer, this._middleFgLayer, this._characterStage,
            this._fgLayer, this._stillLayer,
            this._selectList, this._scenarioPlayer, this._effectLayer,
        ];
        layers.forEach(l => this._container.addChild(l.stageObj));
        this._container.addChild(this._mainController.stageObj);
        this._container.addChild(this._movieLayer.stageObj);
        this._container.addChild(this._scenarioLogLayer.stageObj);
        this._container.addChild(this._tapEffectLayer.stageObj);

        // Wire ScenarioPlayer events (per enza _setupScenarioPlayer)
        this._scenarioPlayer.on('play',    this._onPlayText, this);
        this._scenarioPlayer.on('endText', this._onEndText,  this);

        // Wire MainController control events (per enza _setupMainController)
        this._mainController.on('control', this._onControl, this);

        // Log overlay close → resume playback (enza emits 'closeLog')
        this._scenarioLogLayer.on('closeLog', () => this._closeLog());
        this._scenarioLogLayer.on('replayVoice', (voice) => this._replayLogVoice(voice));

        // Wire SelectList
        this._selectList.on('appear', () => this._onAppearSelectList());
        this._selectList.on('select', (e) => this._onSelect(e));
        this._bindGlobalTapEffect();
    }

    get stageObj()         { return this._container; }
    get scenarioPlayer()   { return this._scenarioPlayer; }
    get soundController()  { return this._soundController; }

    // ───────────────────────────────────────────────────────────────────
    // Lifecycle
    // ───────────────────────────────────────────────────────────────────
    start(tracks) {
        this._trackManager = new TrackManager(tracks);
        this._mainController.init(this._scenarioPlayer.stageObj);
        this._setMode(SpeedMode.MANUAL);
        this._playTrack(this._trackManager.currentTrack);
        this.emit('startAdvPlayer');
    }

    update(delta) {
        if (this._fatalError) return;
        try {
            this._tapEffectLayer.update(delta);
            if (this._paused) return;
            this._schedule.update(delta);
            this._runDeferredTasks();
            this._scenarioPlayer.update(delta);
        } catch (err) {
            this._handleFatalError('[AdvPlayer] update failed', err);
        }
    }

    pause()  { this._paused = true; }
    resume() { this._paused = false; }

    applyControlPreset(name) {
        const preset = CONTROL_PRESETS[name];
        if (!preset) return;
        this._onControl(preset);
    }

    setMasterVolume(vol) {
        if (typeof vol !== 'number' || Number.isNaN(vol)) return;
        const clamped = Math.max(0, Math.min(1, vol));
        if (PIXI.sound) PIXI.sound.volumeAll = clamped;
    }

    replayCurrentVoice() {
        const cur = this._trackManager ? this._trackManager.currentTrack : null;
        if (!cur || !cur.voice) return false;
        this._replayLogVoice(cur.voice);
        return true;
    }

    patchLineText(lineIndex, nextText) {
        if (!this._trackManager || !Array.isArray(this._trackManager._tracks)) return;
        const tracks = this._trackManager._tracks;
        for (let i = 0; i < tracks.length; i++) {
            const t = tracks[i];
            if (!t || t._sczhLineIdx !== lineIndex) continue;
            if (typeof t.select === 'string') {
                t.select = nextText;
            } else if (t.select && typeof t.select === 'object' && !Array.isArray(t.select)) {
                t.select = Object.assign({}, t.select, { text: nextText });
            } else {
                t.text = nextText;
            }
        }
        const cur = this._trackManager.currentTrack;
        if (cur && cur._sczhLineIdx === lineIndex && typeof cur.text === 'string') {
            this._scenarioPlayer.replaceDisplayedText(cur.text);
        }
    }

    seekToTrack(targetIndex) {
        if (!this._trackManager || !Array.isArray(this._trackManager._tracks)) return;
        const tracks = this._trackManager._tracks;
        if (!tracks.length) return;
        const clamped = Math.max(0, Math.min(tracks.length - 1, Number(targetIndex) || 0));
        const current = this._trackManager._current;
        if (clamped === current && this._seekTargetTrack === -1) return;

        // Cancel any active timers / audio / deferred tasks before seeking
        this._detachVoiceEndListener();
        this._detachCurrentVoiceEndHandler();
        this._schedule.cancelAll();
        this._deferredTasks = [];
        this._soundController.removeSe();
        this._soundController.removeVoice();
        this._currentVoice = null;
        this._currentVoiceIsLooping = false;
        this._currentVoiceKeepActive = false;
        this._selectList.reset();
        this._isMoviePlaying = false;
        this._instantStillAfterMovie = false;

        const isBackward = clamped < current;
        let startIdx = 0;
        const seekBgmState = { bgm: null, changed: false };

        if (isBackward) {
            this._bgLayer.reset();
            if (this._middleFgLayer.reset) this._middleFgLayer.reset();
            if (this._fgLayer.reset) this._fgLayer.reset();
            this._characterStage.reset();
            this._stillLayer.reset();
            this._effectLayer.reset();
            this._movieLayer.reset();
            this._scenarioPlayer.reset();
            this._soundController.removeAll();
            this._trackManager = new TrackManager(tracks);
            startIdx = 0;
        } else {
            this._endAllLayerEffects();
            startIdx = Math.max(0, current + 1);
        }

        // Synchronously fold all intermediate tracks [startIdx .. clamped - 1]
        // without rendering intermediate frames, animations, voices, or movies.
        this._seekTargetTrack = clamped;
        this._enterSeekMode();
        let idx = startIdx;
        let guard = 0;
        const maxSteps = tracks.length + 16;
        while (idx < clamped && guard < maxSteps) {
            guard += 1;
            const tr = tracks[idx];
            if (tr) {
                this._applyTrackForSeek(tr, seekBgmState);
                if (tr.nextLabel !== undefined && !tr.select && tr.command !== 'conditional_jump') {
                    const dest = tracks.findIndex(item => item && item.label === tr.nextLabel);
                    if (dest > idx && dest <= clamped) {
                        idx = dest;
                        continue;
                    }
                }
            }
            idx += 1;
        }

        // Land cleanly on target track in a single frame
        this._trackManager._current = clamped;
        this._trackManager._nextLabel = null;
        this._endAllLayerEffects();
        this._finishSeekMode();

        const targetTrack = this._trackManager.currentTrack;
        if (seekBgmState.changed && !(targetTrack && targetTrack.bgm)) {
            if (seekBgmState.bgm) {
                this._soundController.control('bgm', seekBgmState.bgm, 0);
            } else if (!isBackward) {
                this._soundController.control('bgm', 'off', 0);
            }
        }

        if (targetTrack) {
            this._playTrack(targetTrack);
        }
    }

    _endAllLayerEffects() {
        [this._bgLayer, this._middleFgLayer, this._fgLayer, this._effectLayer, this._characterStage]
            .forEach(layer => {
                if (layer && typeof layer.endEffect === 'function') layer.endEffect();
                else if (layer && typeof layer.endEffects === 'function') layer.endEffects();
            });
    }

    _applyTrackForSeek(e, seekBgmState) {
        if (!e) return;
        const {
            speaker, text, textCtrl, textFrame,
            bg, bgEffect,
            middleFg, middleFgEffect,
            fg, fgEffect,
            bgm,
            charStill, stillCtrl, still,
            charSpine, charLabel, charPosition, charScale,
            charAnim1, charAnim2, charAnim3, charAnim4, charAnim5,
            charAnim1Loop, charAnim2Loop, charAnim3Loop, charAnim4Loop, charAnim5Loop,
            charEffect,
            effectLabel, effectTarget, effectValue,
        } = e;

        this._scenarioPlayer.applyTextControl();
        if (speaker !== undefined) this._scenarioPlayer.controlSpeaker(speaker);
        if (text) {
            this._scenarioPlayer.setTextControl(textCtrl || 'p');
            if (textCtrl === 'r') {
                this._scenarioPlayer.replaceDisplayedText(text);
            }
        } else if (textCtrl) {
            this._scenarioPlayer.setTextControl(textCtrl);
        }
        if (textFrame !== undefined) this._scenarioPlayer.controlFrame(textFrame);

        if (bg !== undefined) {
            this._bgLayer.control(bg, bgEffect, 0, 10000);
            if (this._bgLayer.endEffect) this._bgLayer.endEffect();
        }
        if (middleFg !== undefined) {
            this._middleFgLayer.control(middleFg, middleFgEffect, 0, 10000);
            if (this._middleFgLayer.endEffect) this._middleFgLayer.endEffect();
        }
        if (fg !== undefined) {
            this._fgLayer.control(fg, fgEffect, 0, 10000);
            if (this._fgLayer.endEffect) this._fgLayer.endEffect();
        }

        if (charStill !== undefined) this._stillLayer.control(charStill, { instant: true });
        if (still     !== undefined) this._stillLayer.control(still, { instant: true });
        if (stillCtrl !== undefined) this._stillLayer.control(stillCtrl, { instant: true });

        if (bgm) {
            seekBgmState.changed = true;
            seekBgmState.bgm = (bgm === 'off' || bgm === 'fade_out' || bgm === 'stop') ? null : bgm;
        }

        if (charSpine || charLabel) {
            this._characterStage.control({
                asset: charSpine, label: charLabel,
                position: charPosition, scale: charScale,
                anim1: charAnim1, anim2: charAnim2, anim3: charAnim3, anim4: charAnim4, anim5: charAnim5,
                anim1Loop: charAnim1Loop, anim2Loop: charAnim2Loop, anim3Loop: charAnim3Loop,
                anim4Loop: charAnim4Loop, anim5Loop: charAnim5Loop,
                lipAnim: null, lipAnimDuration: undefined,
                lipMarks: null, keepsLipAnimation: false,
                voiceObj: null,
                effect: charEffect, effectSpeed: 10000,
            });
            if (this._characterStage.endEffects) this._characterStage.endEffects();
        }

        if (effectValue) {
            this._effectLayer.control(effectLabel, effectTarget, effectValue, 10000);
            if (this._effectLayer.endEffect) this._effectLayer.endEffect();
        }
    }

    _enterSeekMode() {
        this._setMode(SpeedMode.AUTO);
        this._isFast4Mode = true;
        this._effectSpeed = 40;
        this._bgLayer.speed = 40;
        this._scenarioPlayer.speed = 10000;
        this._waitTime = 0;
        if (this._soundController.setSoundDisabled) {
            this._soundController.setSoundDisabled(true);
        }
    }

    _finishSeekMode() {
        this._seekTargetTrack = -1;
        this._isFast4Mode = false;
        this._effectSpeed = CONTROL_PRESETS.NORMAL.effectSpeed;
        this._bgLayer.speed = this._effectSpeed;
        this._scenarioPlayer.speed = CONTROL_PRESETS.NORMAL.speed;
        this._waitTime = CONTROL_PRESETS.NORMAL.waitTime;
        this._setMode(SpeedMode.MANUAL);
        if (this._soundController.setSoundDisabled) {
            this._soundController.setSoundDisabled(false);
        }
    }

    _bindGlobalTapEffect() {
        const view = this._app && this._app.view;
        if (!view) return;
        view.addEventListener('pointerdown', (e) => {
            if (this._isMoviePlaying) return;
            const rect = view.getBoundingClientRect();
            const x = (e.clientX - rect.left) * (1136 / rect.width);
            const y = (e.clientY - rect.top) * (640 / rect.height);
            if (x < 0 || x > 1136 || y < 0 || y > 640) return;
            this._tapEffectLayer.play(x, y);
        });
    }

    // ───────────────────────────────────────────────────────────────────
    // State helpers
    // ───────────────────────────────────────────────────────────────────
    _setMode(m) {
        this._scenarioPlayer.isAuto = (m === SpeedMode.AUTO);
        this._mode = m;
    }
    _isFree()    { return this._state === State.FREE; }
    _isLocked()  { return this._state === State.LOCKED; }
    _isWaiting() { return this._state === State.WAITING; }
    _changeToFree()    { this._state = State.FREE; }
    _changeToPlaying() { this._state = State.PLAYING; }
    _changeToLocked()  { this._state = State.LOCKED; }

    _changeToWaiting() {
        this._state = State.WAITING;
        if (this._mode !== SpeedMode.AUTO) return;
        if (this._autoWaitTime > 0) return;
        if (this._isFast4Mode) {
            this._registerScheduleForward();
            return;
        }

        const v = this._currentVoice;
        // Producer bubble loops forever — don't wait for it; just auto-advance.
        if (!v || this._currentVoiceIsLooping) {
            this._registerScheduleForward();
            return;
        }

        // Regular voice: wait for it to end before auto-advancing (mirrors enza).
        // Attach 'end' listener with a fallback timeout in case the event never fires.
        const onEnd = () => {
            if (this._currentVoice !== v) return;
            this._registerScheduleForward();
        };
        if (typeof v.once === 'function') {
            v.once('end', onEnd);
            const dur = (v.duration && v.duration > 0) ? v.duration * 1000 + 800 : 6000;
            const tid = setTimeout(() => { this._detachVoiceEndListener(); onEnd(); }, dur);
            this._voiceEndListener = { voice: v, fn: onEnd, tid };
        } else {
            this._registerScheduleForward();
        }
    }

    _detachVoiceEndListener() {
        const e = this._voiceEndListener;
        if (!e) return;
        try {
            if (e.voice && typeof e.voice.off === 'function') e.voice.off('end', e.fn);
            else if (e.voice && typeof e.voice.removeListener === 'function') e.voice.removeListener('end', e.fn);
        } catch(_) {}
        if (e.tid != null) clearTimeout(e.tid);
        this._voiceEndListener = null;
    }

    _detachCurrentVoiceEndHandler() {
        const e = this._currentVoiceEndHandler;
        if (!e) return;
        try {
            if (e.voice && typeof e.voice.off === 'function') {
                e.voice.off('end', e.fn);
                e.voice.off('ended', e.fn);
            } else if (e.voice && typeof e.voice.removeListener === 'function') {
                e.voice.removeListener('end', e.fn);
                e.voice.removeListener('ended', e.fn);
            }
        } catch(_) {}
        this._currentVoiceEndHandler = null;
    }

    _bindCurrentVoiceEndHandler(voice, keepActive) {
        this._detachCurrentVoiceEndHandler();
        this._currentVoiceKeepActive = !!keepActive;
        if (!voice || typeof voice.once !== 'function') return;
        let done = false;
        const onEnd = () => {
            if (done || this._currentVoice !== voice) return;
            done = true;
            this._currentVoiceKeepActive = false;
            this._currentVoiceEndHandler = null;
            this._scenarioPlayer.controlVoicePlayingAnimation(null);
        };
        voice.once('end', onEnd);
        voice.once('ended', onEnd);
        this._currentVoiceEndHandler = { voice, fn: onEnd };
    }

    _registerScheduleForward(extra = 0) {
        this._schedule.register(() => this._forward(), this._waitTime + extra);
    }

    _addDeferredTask(fn) {
        if (typeof fn === 'function') this._deferredTasks.push(fn);
    }

    _runDeferredTasks() {
        const tasks = this._deferredTasks;
        if (tasks.length === 0) return;
        this._deferredTasks = [];
        tasks.forEach(fn => {
            try { fn(); }
            catch (err) {
                this._handleFatalError('[AdvPlayer] deferred task failed', err);
            }
        });
    }

    _handleFatalError(message, err, context = {}) {
        if (this._fatalError) return;
        this._fatalError = { message, err, context };
        console.error(message, context, err);
        const box = new PIXI.Container();
        const bg = new PIXI.Graphics();
        bg.beginFill(0x000000, 0.82);
        bg.drawRoundedRect(40, 40, 1056, 220, 16);
        bg.endFill();
        box.addChild(bg);
        const detail = err && (err.stack || err.message || String(err));
        const text = new PIXI.Text(
            `${message}\n${detail || ''}\n${JSON.stringify(context, null, 2)}`,
            { fontFamily: 'monospace', fontSize: 18, fill: 0xffdddd, wordWrap: true, wordWrapWidth: 1010 }
        );
        text.position.set(64, 62);
        box.addChild(text);
        this._container.addChild(box);
    }

    // ───────────────────────────────────────────────────────────────────
    // Tap / forward / control
    // ───────────────────────────────────────────────────────────────────
    _onTap() {
        this.emit('tap');
        if (this._mode !== SpeedMode.MANUAL) return;
        if (this._state === State.PLAYING)      this._endTrack();
        else if (this._state === State.WAITING) this._forward();
    }

    _endTrack() {
        // First click during PLAYING: only finish the typewriter immediately.
        // Voice keeps playing; mouth keeps moving (its stop is owned by
        // CharacterStage, triggered by the voice's own 'end' event).
        // Producer bubble is stopped in _onEndText() which fires from endText() below.
        this._scenarioPlayer.endText();
    }

    _forward() {
        if (!this._trackManager) return;
        if (!this._trackManager.currentTrack) return;
        if (this._selectList.active) return;
        this._scenarioPlayer.hideIndicators();

        // Detach any pending AUTO 'voice end' listener — otherwise it can fire
        // on the now-orphaned voice and stop the next track's lip animation.
        this._detachVoiceEndListener();

        this._soundController.removeSe();

        const cur = this._trackManager.currentTrack;
        const shouldKeepVoice = !!cur.voiceKeep || this._currentVoiceKeepActive;
        if (!shouldKeepVoice) {
            this._soundController.removeVoice();
            this._detachCurrentVoiceEndHandler();
            this._currentVoice = null;
            this._currentVoiceIsLooping = false;
            this._currentVoiceKeepActive = false;
            this._scenarioPlayer.controlVoicePlayingAnimation(null);
            if (cur.text && this._characterStage.stopLipAnimations) {
                this._characterStage.stopLipAnimations();
            }
        }
        if (this._trackManager.reachesStopTrack) {
            this._trackManager.resetStopTrack();
            this.emit('skipped');
            if (!this._isFree()) return;
        }

        const next = this._trackManager.forward();
        if (next) {
            try {
                this._playTrack(next);
            } catch (err) {
                this._handleFatalError('[AdvPlayer] _playTrack failed', err, {
                    current: cur && cur.id,
                    next: next && next.id,
                    nextTrack: next,
                });
            }
        } else {
            this._changeToLocked();
            this.emit('end');
        }
    }

    _onPlayText() { this._changeToPlaying(); }

    _onEndText(ctrl) {
        // Stop the producer looping bubble — fires whether typewriter finished
        // naturally OR via tap (endText() path also goes through here).
        if (this._currentVoiceIsLooping && this._currentVoice) {
            this._soundController.removeVoice();
            this._detachCurrentVoiceEndHandler();
            this._currentVoice = null;
            this._currentVoiceIsLooping = false;
            this._currentVoiceKeepActive = false;
            this._scenarioPlayer.controlVoicePlayingAnimation(null);
        }

        if (ctrl && ctrl.lock) {
            if (!this._isLocked()) this._changeToWaiting();
        } else {
            this._forward();
        }
    }

    _onControl(e) {
        if (!e) return;
        if (e.opensLog) { this._openLog(); return; }
        // Mode change — if waiting and there are scheduled events, complete them;
        // otherwise step forward right now (matches enza _changeMode)
        if (this._isWaiting()) {
            if (this._schedule.hasEvents) this._schedule.completeAll();
            else this._forward();
        }
        this._setMode(e.mode);
        this._effectSpeed = e.effectSpeed || 1;
        this._isFast4Mode = !!e.soundDisabled && this._effectSpeed >= 8;
        this._bgLayer.speed = this._effectSpeed;
        this._scenarioPlayer.speed = e.speed;
        this._waitTime = e.waitTime;
        // FAST mode disables voice/SE per enza soundDisabled flag.
        if (this._soundController.setSoundDisabled) {
            this._soundController.setSoundDisabled(!!e.soundDisabled);
            if (e.soundDisabled) {
                this._detachCurrentVoiceEndHandler();
                this._detachVoiceEndListener();
                this._currentVoice = null;
                this._currentVoiceIsLooping = false;
                this._currentVoiceKeepActive = false;
                this._scenarioPlayer.controlVoicePlayingAnimation(null);
            }
        }
        if (this._isFast4Mode) {
            this._forceEndSkippableTrack();
        }
    }

    _openLog() {
        this.pause();
        this._soundController.pauseSeAndVoice();
        this._scenarioLogLayer.open();
        this.emit('openLog');
    }
    _closeLog() {
        if (this._soundController.removeLogVoice) this._soundController.removeLogVoice();
        this.resume();
        this._soundController.resumeSeAndVoice();
    }

    _replayLogVoice(voice) {
        if (!voice || !this._soundController.playLogVoice) return;
        this._soundController.playLogVoice(voice);
    }

    // ───────────────────────────────────────────────────────────────────
    // Select
    // ───────────────────────────────────────────────────────────────────
    _onAppearSelectList() {
        if (this._seekTargetTrack !== -1) {
            this._finishSeekMode();
        }
        this.emit('appearSelectList');
        this._changeToLocked();
    }
    _addSelectItem(item, fallbackNextLabel) {
        const text = (item && typeof item === 'object') ? item.text : item;
        const nextLabel = (item && typeof item === 'object' && item.nextLabel !== undefined)
            ? item.nextLabel
            : fallbackNextLabel;
        this._selectList.addItem(text, nextLabel);
        // If next track itself is also a select, the original delays appear()
        const nt = this._trackManager.nextTrack;
        if (!nt || !nt.select) this._selectList.appear();
    }
    _onSelect(e) {
        this._scenarioPlayer.setTextControl('cm');
        this.emit('select', e.nextLabel);
        this._trackManager.nextLabel = e.nextLabel;
        this._scenarioLogLayer.stackTrack(e);
        this._forward();
    }

    // ───────────────────────────────────────────────────────────────────
    // _playTrack — full dispatch (mirrors enza)
    // ───────────────────────────────────────────────────────────────────
    _playTrack(e) {
        if (!e) return;
        const currentIdx = this._trackManager ? this._trackManager._current : -1;
        if (this._seekTargetTrack !== -1 && currentIdx >= this._seekTargetTrack) {
            this._finishSeekMode();
        }
        const seeking = this._seekTargetTrack !== -1;
        if (!seeking) {
            this.emit('track', { trackIndex: currentIdx, track: e });
        }
        this._changeToFree();
        this._skipReserved = false;

        const {
            speaker, text, textCtrl, textWait, textFrame,
            bg, bgEffect, bgEffectTime,
            middleFg, middleFgEffect, middleFgEffectTime,
            fg, fgEffect, fgEffectTime,
            bgm, bgmFadeTime, se, voice, voiceKeep, lip,
            select, nextLabel,
            charStill, stillCtrl, still,
            movie, gameEventCommunicationMovie, gameEventCommunicationSe,
            charSpine, charLabel, charPosition, charScale,
            charAnim1, charAnim2, charAnim3, charAnim4, charAnim5,
            charAnim1Loop, charAnim2Loop, charAnim3Loop, charAnim4Loop, charAnim5Loop,
            charLipAnim, charEffect,
            effectLabel, effectTarget, effectValue,
            waitType, waitTime, autoWaitTime,
            command, commandKey,
        } = e;

        const Q = [];
        let lipDuration;
        const skipActionType = (text || movie || gameEventCommunicationMovie) ? 'unskippable'
            : waitType === WaitType.TIME ? 'time'
            : waitType === WaitType.EFFECT ? 'effect'
            : 'no_wait';
        this._currentSkipActionType = skipActionType;

        // Apply previously-stored textCtrl (clear / addLine / noop) BEFORE new text
        this._scenarioPlayer.applyTextControl();

        // Producer bubble: if the speaker is the producer and no voice is specified,
        // play the looping bubble sound (mirrors EventViewer SoundManager lines 54-57)
        const isProducer = (speaker === 'プロデューサー' || speaker === '制作人');
        const effectiveVoice = voice || (isProducer ? PRODUCER_BUBBLE_KEY : null);
        const voiceIsLooping = !voice && isProducer;

        // Voice & lipDuration
        if (e.lipAnimDuration) {
            lipDuration = e.lipAnimDuration;          // seconds (CharacterStage convention)
        } else if (effectiveVoice) {
            this._detachCurrentVoiceEndHandler();
            this._currentVoice = this._soundController.control('voice', effectiveVoice, null, voiceIsLooping);
            this._currentVoiceIsLooping = voiceIsLooping;
            this._bindCurrentVoiceEndHandler(this._currentVoice, !!voice && !!voiceKeep);
            lipDuration = (this._currentVoice && this._currentVoice.duration)
                ? this._currentVoice.duration : undefined;   // already seconds
        }

        const commandJumped = this._handleCommand(command, commandKey, nextLabel);

        // nextLabel (only when select is NOT present)
        if (!commandJumped && nextLabel !== undefined && !select && command !== 'conditional_jump') {
            this._trackManager.nextLabel = nextLabel;
        }

        // Speaker / text / textCtrl
        if (speaker !== undefined) this._scenarioPlayer.controlSpeaker(speaker);
        if (text) {
            this._scenarioPlayer.setTextControl(textCtrl || 'p');
            this._scenarioPlayer.play(text, seeking ? 0 : (textWait || 0));
            if (!seeking) this._scenarioLogLayer.stackTrack(e);
        } else if (textCtrl) {
            this._scenarioPlayer.setTextControl(textCtrl);
        }
        if (textFrame !== undefined) this._scenarioPlayer.controlFrame(textFrame);
        this._scenarioPlayer.controlVoicePlayingAnimation(this._currentVoice);

        // Layers
        if (bg !== undefined)       Q.push(this._bgLayer.control(bg, bgEffect, bgEffectTime, this._effectSpeed));
        if (middleFg !== undefined) Q.push(this._middleFgLayer.control(middleFg, middleFgEffect, middleFgEffectTime, this._effectSpeed));
        if (fg !== undefined)       Q.push(this._fgLayer.control(fg, fgEffect, fgEffectTime, this._effectSpeed));

        // Stills
        const instantStillPending = this._instantStillAfterMovie;
        const instantStill = instantStillPending && (charStill !== undefined || still !== undefined);
        if (charStill !== undefined) this._stillLayer.control(charStill, { instant: instantStill });
        if (still     !== undefined) this._stillLayer.control(still, { instant: instantStill });
        if (stillCtrl !== undefined) this._stillLayer.control(stillCtrl);
        if (instantStillPending) this._instantStillAfterMovie = false;

        // BGM / SE
        if (bgm) this._soundController.control('bgm', bgm, bgmFadeTime);
        if (se && !movie) this._soundController.control('se',  se);

        // Character (asset = converted charSpine URL)
        if (charSpine || charLabel) {
            const p = this._characterStage.control({
                asset: charSpine, label: charLabel,
                position: charPosition, scale: charScale,
                anim1: charAnim1, anim2: charAnim2, anim3: charAnim3, anim4: charAnim4, anim5: charAnim5,
                anim1Loop: charAnim1Loop, anim2Loop: charAnim2Loop, anim3Loop: charAnim3Loop,
                anim4Loop: charAnim4Loop, anim5Loop: charAnim5Loop,
                lipAnim: charLipAnim, lipAnimDuration: lipDuration,
                lipMarks: lip, keepsLipAnimation: voiceKeep,
                voiceObj: this._currentVoice,
                effect: charEffect, effectSpeed: this._effectSpeed,
            });
            Q.push(p);
        }

        // Select
        if (select) this._addSelectItem(select, nextLabel);

        // Effect
        if (effectValue) Q.push(this._effectLayer.control(effectLabel, effectTarget, effectValue, this._effectSpeed));

        // Movie
        if (movie)                       { this._changeToLocked(); this._controlMovie(movie, se); }
        if (gameEventCommunicationMovie) { this._changeToLocked(); this._controlMovie(gameEventCommunicationMovie, gameEventCommunicationSe); }

        // autoWaitTime — enza disables it in FAST4 / instant-skip mode.
        const effectiveAutoWaitTime = this._isFast4Mode ? 0 : autoWaitTime;
        this._autoWaitTime = (effectiveAutoWaitTime > 0 && this._mode === SpeedMode.AUTO)
            ? effectiveAutoWaitTime : 0;
        if (this._autoWaitTime > 0) {
            this._changeToLocked();
            this._registerScheduleForward(this._autoWaitTime);
        }

        // waitType — enza registers time waits as waitTime/effectSpeed, then FAST4
        // completes skippable time waits on the next frame via schedule.completeAll().
        if (waitType) {
            this._changeToLocked();
            if (waitType === WaitType.TIME) {
                const delay = (waitTime || 0) / this._effectSpeed;
                this._schedule.register(() => this._handleWaitEnd(), delay);
            } else if (waitType === WaitType.EFFECT) {
                Promise.all(Q).then(() => {
                    // Enza defers wait completion through FrameTween/update, not a browser timer.
                    this._addDeferredTask(() => this._handleWaitEnd());
                });
            }
        }

        if (this._isFast4Mode && skipActionType !== 'unskippable') {
            this._forceEndSkippableTrack();
        }

        // During silent seek, skip movie playback and auto-complete text tracks immediately
        if (seeking) {
            if (text && !select) {
                this._scenarioPlayer.endText();
            }
            if (movie || gameEventCommunicationMovie) {
                this._changeToFree();
            }
        }

        // _onEndTrack: if still FREE (no text, no wait, no movie, no select) → forward
        this._onEndTrack();
    }

    _onEndTrack() {
        if (this._isFree()) this._forward();
    }

    _handleCommand(command, commandKey, nextLabel) {
        if (command !== 'conditional_jump' || !commandKey || nextLabel === undefined) return false;
        const storageKey = this._commandStorageKey(commandKey);
        let wasRead = false;
        try {
            wasRead = window.localStorage.getItem(storageKey) === '1';
            window.localStorage.setItem(storageKey, '1');
        } catch (_) {
            wasRead = false;
        }
        if (wasRead) {
            this._trackManager.nextLabel = nextLabel;
            return true;
        }
        return false;
    }

    _commandStorageKey(commandKey) {
        const params = new URLSearchParams(window.location.search || '');
        const eventType = params.get('eventType') || 'unknown';
        const eventId = params.get('eventId') || 'unknown';
        return `shinymaster.scenario.command.${eventType}.${eventId}.${commandKey}`;
    }

    _handleWaitEnd() {
        this._addDeferredTask(() => {
            this._changeToFree();
            this._forward();
        });
    }

    _forceEndSkippableTrack() {
        if (this._currentSkipActionType === 'unskippable') return;
        if (this._skipReserved) return;
        this._skipReserved = true;
        [this._bgLayer, this._middleFgLayer, this._fgLayer, this._effectLayer, this._characterStage]
            .forEach(layer => {
                if (layer && typeof layer.endEffect === 'function') layer.endEffect();
                else if (layer && typeof layer.endEffects === 'function') layer.endEffects();
            });
        if (this._currentSkipActionType === 'time') {
            this._addDeferredTask(() => this._schedule.completeAll());
        }
    }

    _controlMovie(url, seUrl) {
        const mainStage = this._mainController.stageObj;
        const prevMainVisible = mainStage.visible;
        const prevMainInteractiveChildren = mainStage.interactiveChildren;
        const prevInteractionInteractive = this._interactionLayer.interactive;

        this._isMoviePlaying = true;
        this._soundController.removeSe();
        mainStage.visible = false;
        mainStage.interactiveChildren = false;
        this._interactionLayer.interactive = false;

        this._movieLayer.control(url, {
            seUrl,
            soundController: this._soundController,
        }).then(() => {
            mainStage.visible = prevMainVisible;
            mainStage.interactiveChildren = prevMainInteractiveChildren;
            this._interactionLayer.interactive = prevInteractionInteractive;
            this._instantStillAfterMovie = true;
            this._handleWaitEnd();
            this._addDeferredTask(() => {
                this._movieLayer.reset();
                this._isMoviePlaying = false;
            });
        });
    }
}
