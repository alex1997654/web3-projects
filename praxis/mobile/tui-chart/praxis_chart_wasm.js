let wasm_bindgen = (function(exports) {
    let script_src;
    if (typeof document !== 'undefined' && document.currentScript !== null) {
        script_src = new URL(document.currentScript.src, location.href).toString();
    }

    class TuiChart {
        __destroy_into_raw() {
            const ptr = this.__wbg_ptr;
            this.__wbg_ptr = 0;
            TuiChartFinalization.unregister(this);
            return ptr;
        }
        free() {
            const ptr = this.__destroy_into_raw();
            wasm.__wbg_tuichart_free(ptr, 0);
        }
        /**
         * @returns {boolean}
         */
        basis_is_mc() {
            const ret = wasm.tuichart_basis_is_mc(this.__wbg_ptr);
            return ret !== 0;
        }
        /**
         * @returns {string}
         */
        camera_json() {
            let deferred1_0;
            let deferred1_1;
            try {
                const ret = wasm.tuichart_camera_json(this.__wbg_ptr);
                deferred1_0 = ret[0];
                deferred1_1 = ret[1];
                return getStringFromWasm0(ret[0], ret[1]);
            } finally {
                wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
            }
        }
        /**
         * 1s clock tick: close aged buckets. Returns true when any book
         * changed (the caller then renders; mirrors the actor dirty gate).
         * @param {number} now_unix
         * @returns {boolean}
         */
        clock(now_unix) {
            const ret = wasm.tuichart_clock(this.__wbg_ptr, now_unix);
            return ret !== 0;
        }
        /**
         * Drag pan: `dcols` is the horizontal drag in canvas columns,
         * positive = finger/cursor moved right/down (content follows:
         * view moves to older candles / the window slides UP in price
         * space, so oy -- the bottom-row price -- GROWS by dpy/sy). dpx/dpy
         * are POINTER PIXEL deltas -- the pan is 1:1 with the pointer in
         * both axes at every zoom level. A y component releases live-follow
         * (the y domain would otherwise snap back under the head on the
         * next follow tick).
         * @param {number} dpx
         * @param {number} dpy
         */
        drag(dpx, dpy) {
            wasm.tuichart_drag(this.__wbg_ptr, dpx, dpy);
        }
        /**
         * @returns {boolean}
         */
        following() {
            const ret = wasm.tuichart_following(this.__wbg_ptr);
            return ret !== 0;
        }
        /**
         * @returns {boolean}
         */
        has_older() {
            const ret = wasm.tuichart_has_older(this.__wbg_ptr);
            return ret !== 0;
        }
        /**
         * @param {number} tf_index
         * @returns {boolean}
         */
        is_seeded(tf_index) {
            const ret = wasm.tuichart_is_seeded(this.__wbg_ptr, tf_index);
            return ret !== 0;
        }
        /**
         * @param {number} cols
         * @param {number} rows
         */
        constructor(cols, rows) {
            const ret = wasm.tuichart_new(cols, rows);
            this.__wbg_ptr = ret;
            TuiChartFinalization.register(this, this.__wbg_ptr, this);
            return this;
        }
        /**
         * The full pane is the chart (web): geometry derives from the
         * whole canvas, exactly like the TUI derives it from ChartArea.
         * @returns {number}
         */
        plot_w() {
            const ret = wasm.tuichart_plot_w(this.__wbg_ptr);
            return ret >>> 0;
        }
        /**
         * @returns {number}
         */
        price_h() {
            const ret = wasm.tuichart_price_h(this.__wbg_ptr);
            return ret >>> 0;
        }
        /**
         * Fold a live trade into every book (firehose live_trade, with
         * the 100ms coalescing deltas already applied by the caller).
         * When the VIEWED book changed, the snapshot refresh runs NOW --
         * at bucket CREATION, not when the 1s clock later ages the
         * bucket out -- so live-follow translates the view one candle
         * width the moment a new candle forms (user rule 2026-11-17).
         * Returns true when the viewed book changed.
         * @param {number} ts_secs
         * @param {number} slot
         * @param {number} tx_index
         * @param {number} price_lamports
         * @param {number} mc_lamports
         * @param {number} buy_vol
         * @param {number} sell_vol
         * @returns {boolean}
         */
        push_trade(ts_secs, slot, tx_index, price_lamports, mc_lamports, buy_vol, sell_vol) {
            const ret = wasm.tuichart_push_trade(this.__wbg_ptr, ts_secs, slot, tx_index, price_lamports, mc_lamports, buy_vol, sell_vol);
            return ret !== 0;
        }
        /**
         * FIT action (double-click / fit button, user tuning 2026-11-17):
         * fit the candles CURRENTLY ON SCREEN into the pane -- both modes.
         * The default views (whole history / pos tail) remain the
         * first-paint behavior; FIT never jumps back to them.
         */
        refit() {
            wasm.tuichart_refit(this.__wbg_ptr);
        }
        /**
         * Render the chart into the internal Buffer and return the packed
         * cells (3 u32 per cell, row-major). The JS painter maps them onto
         * the canvas grid.
         * @param {number} now_unix
         * @param {string} title_extra
         * @returns {Uint32Array}
         */
        render(now_unix, title_extra) {
            const val2 = +now_unix;
            const ptr0 = passStringToWasm0(title_extra, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            const ret = wasm.tuichart_render(this.__wbg_ptr, val2, ptr0, len0);
            var v3 = getArrayU32FromWasm0(ret[0], ret[1]).slice();
            wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
            return v3;
        }
        /**
         * @param {number} cols
         * @param {number} rows
         */
        resize(cols, rows) {
            wasm.tuichart_resize(this.__wbg_ptr, cols, rows);
        }
        /**
         * Pointer released (user rule 2026-11-17: an untouched chart
         * keeps following the head). Re-engages live-follow when the
         * head candle is still on screen (grace: one candle width past
         * the right edge); a view panned away into history stays put.
         */
        resume_follow_at_head() {
            wasm.tuichart_resume_follow_at_head(this.__wbg_ptr);
        }
        /**
         * Seed one tf from /api/klines rows. `json` is an array of Candle
         * objects (serde shape of praxis-chart-core Candle). Mirrors the
         * CandleActor SeedKlines path: all but the newest are closed
         * buckets, the newest seeds the forming candle; then the snapshot
         * refresh runs (genesis refinement, first-paint refit).
         * @param {number} tf_index
         * @param {string} json
         */
        seed_klines(tf_index, json) {
            const val2 = +tf_index;
            const ptr0 = passStringToWasm0(json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            const ret = wasm.tuichart_seed_klines(this.__wbg_ptr, val2, ptr0, len0);
            if (ret[1]) {
                throw takeFromExternrefTable0(ret[0]);
            }
        }
        /**
         * Token birth second (server created_at); <= 0 clears it.
         * f64 on the wire (wasm-bindgen maps i64/u64 to BigInt -- f64 keeps
         * the JS side plain numbers; exact for these magnitudes).
         * @param {number} unix_secs
         */
        set_birth(unix_secs) {
            wasm.tuichart_set_birth(this.__wbg_ptr, unix_secs);
        }
        /**
         * Entry/exit markers (strategy_detail position_markers shape:
         * [{"ts_unix":..,"price":..,"entry":..}, ...]). Stored and drawn
         * at render; pass "[]" to clear.
         * @param {string} json
         */
        set_markers(json) {
            const ptr0 = passStringToWasm0(json, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len0 = WASM_VECTOR_LEN;
            const ret = wasm.tuichart_set_markers(this.__wbg_ptr, ptr0, len0);
            if (ret[1]) {
                throw takeFromExternrefTable0(ret[0]);
            }
        }
        /**
         * Switch this instance to position-card semantics (call right
         * after construction). Idempotent.
         */
        set_pos_mode() {
            wasm.tuichart_set_pos_mode(this.__wbg_ptr);
        }
        /**
         * Switch the viewed tf (click on the TF row). Caller fetches
         * klines first when is_seeded(idx) is false. TUI parity: the old
         * snapshot is CLEARED on switch, so the new tf's first snapshot is
         * a first paint -> full camera refit (not follow).
         * @param {number} tf_index
         */
        set_tf(tf_index) {
            wasm.tuichart_set_tf(this.__wbg_ptr, tf_index);
        }
        /**
         * @returns {number}
         */
        snapshot_len() {
            const ret = wasm.tuichart_snapshot_len(this.__wbg_ptr);
            return ret >>> 0;
        }
        /**
         * TF row hit test: canvas (col,row) -> Some(tf index) on the
         * selector buttons, else -1.
         * @param {number} col
         * @param {number} row
         * @returns {number}
         */
        tf_hit(col, row) {
            const ret = wasm.tuichart_tf_hit(this.__wbg_ptr, col, row);
            return ret;
        }
        /**
         * @returns {number}
         */
        tf_index() {
            const ret = wasm.tuichart_tf_index(this.__wbg_ptr);
            return ret >>> 0;
        }
        /**
         * Basis toggle (MC/PX click): token mode refits immediately
         * (user order 2026-10-19); pos mode re-arms the tail first paint
         * at the next render (TUI parity).
         */
        toggle_basis() {
            wasm.tuichart_toggle_basis(this.__wbg_ptr);
        }
        /**
         * Wheel / pinch zoom at the given canvas column.
         * @param {boolean} zoom_in
         * @param {number} col
         */
        wheel(zoom_in, col) {
            wasm.tuichart_wheel(this.__wbg_ptr, zoom_in, col);
        }
        /**
         * Y range zoom (web buttons: the TUI arrows).
         * @param {number} factor
         */
        zoom_y(factor) {
            wasm.tuichart_zoom_y(this.__wbg_ptr, factor);
        }
    }
    if (Symbol.dispose) TuiChart.prototype[Symbol.dispose] = TuiChart.prototype.free;
    exports.TuiChart = TuiChart;
    function __wbg_get_imports() {
        const import0 = {
            __proto__: null,
            __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
                throw new Error(getStringFromWasm0(arg0, arg1));
            },
            __wbindgen_generic_0000000000000001: function(arg0, arg1) {
                // Cast intrinsic for `Ref(String) -> Externref`.
                const ret = getStringFromWasm0(arg0, arg1);
                return ret;
            },
            __wbindgen_init_externref_table: function() {
                const table = wasm.__wbindgen_externrefs;
                table.set(0, undefined);
                table.set(1024, undefined);
                table.set(1025, null);
                table.set(1026, true);
                table.set(1027, false);
            },
        };
        return {
            __proto__: null,
            "./praxis_chart_wasm_bg.js": import0,
        };
    }

    const TuiChartFinalization = (typeof FinalizationRegistry === 'undefined')
        ? { register: () => {}, unregister: () => {} }
        : new FinalizationRegistry(ptr => wasm.__wbg_tuichart_free(ptr, 1));

    function getArrayU32FromWasm0(ptr, len) {
        ptr = ptr >>> 0;
        return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
    }

    function getStringFromWasm0(ptr, len) {
        ptr = ptr >>> 0;
        return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
    }

    let cachedUint32ArrayMemory0 = null;
    function getUint32ArrayMemory0() {
        if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
            cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
        }
        return cachedUint32ArrayMemory0;
    }

    let cachedUint8ArrayMemory0 = null;
    function getUint8ArrayMemory0() {
        if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
            cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
        }
        return cachedUint8ArrayMemory0;
    }

    function passStringToWasm0(arg, malloc, realloc) {
        if (realloc === undefined) {
            const buf = cachedTextEncoder.encode(arg);
            const ptr = malloc(buf.length, 1) >>> 0;
            getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
            WASM_VECTOR_LEN = buf.length;
            return ptr;
        }

        let len = arg.length;
        let ptr = malloc(len, 1) >>> 0;

        const mem = getUint8ArrayMemory0();

        let offset = 0;

        for (; offset < len; offset++) {
            const code = arg.charCodeAt(offset);
            if (code > 0x7F) break;
            mem[ptr + offset] = code;
        }
        if (offset !== len) {
            if (offset !== 0) {
                arg = arg.slice(offset);
            }
            ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
            const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
            const ret = cachedTextEncoder.encodeInto(arg, view);

            offset += ret.written;
            ptr = realloc(ptr, len, offset, 1) >>> 0;
        }

        WASM_VECTOR_LEN = offset;
        return ptr;
    }

    function takeFromExternrefTable0(idx) {
        const value = wasm.__wbindgen_externrefs.get(idx);
        wasm.__externref_table_dealloc(idx);
        return value;
    }

    let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
    cachedTextDecoder.decode();
    function decodeText(bytes) {
        return cachedTextDecoder.decode(bytes);
    }

    const cachedTextEncoder = new TextEncoder();

    if (!('encodeInto' in cachedTextEncoder)) {
        cachedTextEncoder.encodeInto = function (arg, view) {
            const buf = cachedTextEncoder.encode(arg);
            view.set(buf);
            return {
                read: arg.length,
                written: buf.length
            };
        };
    }

    let WASM_VECTOR_LEN = 0;

    let wasmModule, wasmInstance, wasm;
    function __wbg_finalize_init(instance, module) {
        wasmInstance = instance;
        wasm = instance.exports;
        wasmModule = module;
        cachedUint32ArrayMemory0 = null;
        cachedUint8ArrayMemory0 = null;
        wasm.__wbindgen_start();
        return wasm;
    }

    async function __wbg_load(module, imports) {
        if (typeof Response === 'function' && module instanceof Response) {
            if (!module.ok) {
                throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
            }

            if (typeof WebAssembly.instantiateStreaming === 'function') {
                try {
                    return await WebAssembly.instantiateStreaming(module, imports);
                } catch (e) {
                    const validResponse = expectedResponseType(module.type);

                    if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                        console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                    } else { throw e; }
                }
            }

            const bytes = await module.arrayBuffer();
            return await WebAssembly.instantiate(bytes, imports);
        } else {
            const instance = await WebAssembly.instantiate(module, imports);

            if (instance instanceof WebAssembly.Instance) {
                return { instance, module };
            } else {
                return instance;
            }
        }

        function expectedResponseType(type) {
            switch (type) {
                case 'basic': case 'cors': case 'default': return true;
            }
            return false;
        }
    }

    function initSync(module) {
        if (wasm !== undefined) return wasm;


        if (module !== undefined) {
            if (Object.getPrototypeOf(module) === Object.prototype) {
                ({module} = module)
            } else {
                console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
            }
        }

        const imports = __wbg_get_imports();
        if (!(module instanceof WebAssembly.Module)) {
            module = new WebAssembly.Module(module);
        }
        const instance = new WebAssembly.Instance(module, imports);
        return __wbg_finalize_init(instance, module);
    }

    let __wbg_init_promise;
    async function __wbg_init(module_or_path) {
        if (wasm !== undefined) return wasm;
        if (__wbg_init_promise === undefined) {
            __wbg_init_promise = __wbg_init_once(module_or_path);
            __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
        }
        return __wbg_init_promise;
    }

    async function __wbg_init_once(module_or_path) {

        if (module_or_path !== undefined) {
            if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
                ({module_or_path} = module_or_path)
            } else {
                console.warn('using deprecated parameters for the initialization function; pass a single object instead')
            }
        }

        if (module_or_path === undefined && script_src !== undefined) {
            module_or_path = script_src.replace(/\.js$/, "_bg.wasm");
        }
        const imports = __wbg_get_imports();

        if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
            module_or_path = fetch(module_or_path);
        }

        const { instance, module } = await __wbg_load(await module_or_path, imports);

        return __wbg_finalize_init(instance, module);
    }

    return Object.assign(__wbg_init, { initSync }, exports);
})({ __proto__: null });
