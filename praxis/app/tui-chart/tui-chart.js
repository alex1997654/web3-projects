/* tui-chart.js -- controller mounting the WASM TUI chart into a token
 * detail page. Drives praxis-chart-wasm TuiChart with MOUSE/TOUCH input
 * only (no keyboard surface -- the TUI keeps its keys): * wheel/pinch = x zoom at cursor, drag = pan (releases live-follow,
 * re-engages at the head, TUI rules), tap on the TF row = timeframe
 * switch, toolbar buttons = basis toggle (MC/PX), y zoom, fit.
 *
 * Data lifecycle mirrors the TUI exactly (docs/plans/2026-10-13):
 * one /api/klines request per timeframe covering the whole recorded
 * history (from=birth|0, server clamps via mint_births), live_trade
 * folds into all 8 books, a 1s clock closes aged buckets. No polling,
 * no fallbacks, no alternate sources.
 *
 * Classic script. Requires globals: wasm_bindgen (praxis_chart_wasm.js,
 * no-modules target, loaded BEFORE this file) and TuiChartRenderer.
 * API: window.TuiChart = { mount, unmount, feedTrade, setSymbol,
 * setBirth, isMounted }.
 */
(function () {
    'use strict';

    var KLINES_RES = ['1S', '3S', '5S', '1', '5', '15', '30', '60'];
    var TF_SECS = [1, 3, 5, 60, 300, 900, 1800, 3600];
    var DEFAULT_TF = 0; // 1s, the TUI default on page entry

    var wasmReady = null;
    var st = {
        mint: null,
        symbol: '',
        birth: null,       // unix secs or null
        chart: null,       // wasm TuiChart
        renderer: null,
        canvas: null,
        wrap: null,
        statusEl: null,
        basisBtn: null,
        clockTimer: null,
        resizeObs: null,
        raf: 0,
        pointers: new Map(),
        dragLastX: 0,
        dragLastY: 0,
        pinchPrevDist: 0,
        pinchPrevMidX: 0,
        pinchPrevMidY: 0,
        downX: 0,
        downY: 0,
        downT: 0,
        moved: 0,
        cellH: 16
    };

    function nowSecs() { return Math.floor(Date.now() / 1000); }

    function ensureWasm() {
        if (!wasmReady) {
            wasmReady = wasm_bindgen('tui-chart/praxis_chart_wasm_bg.wasm');
        }
        return wasmReady;
    }

    /* ---- UDF klines parse, byte-for-byte the TUI klines_from_value ---- */
    function klinesToCandles(v, tfIdx) {
        if (!v || typeof v !== 'object' || typeof v.s !== 'string') {
            throw new Error('klines error');
        }
        if (v.s === 'no_data') return [];
        if (v.s !== 'ok') throw new Error('klines error');
        var t = v.t || [], o = v.o || [], h = v.h || [], l = v.l || [],
            c = v.c || [], vol = v.v || [];
        var n = t.length;
        if (o.length !== n || h.length !== n || l.length !== n ||
            c.length !== n || vol.length !== n) {
            throw new Error('klines: array length mismatch');
        }
        var mco = v.mco || [], mch = v.mch || [], mcl = v.mcl || [], mcc = v.mcc || [];
        var mcOk = mco.length === n && mch.length === n &&
            mcl.length === n && mcc.length === n;
        var tfSecs = TF_SECS[tfIdx];
        var out = [];
        for (var i = 0; i < n; i++) {
            out.push({
                bucket_start: t[i],
                open: o[i],
                high: h[i],
                low: l[i],
                close: c[i],
                volume_lamports: vol[i] * 1e9, // wire SOL -> lamports
                buy_volume_lamports: 0,        // klines carry no side split
                sell_volume_lamports: 0,
                trades: 0,
                last_ts: t[i] + tfSecs - 1,
                last_slot: 0,
                last_tx: 0,
                mc_open: mcOk ? mco[i] : 0,
                mc_high: mcOk ? mch[i] : 0,
                mc_low: mcOk ? mcl[i] : 0,
                mc_close: mcOk ? mcc[i] : 0
            });
        }
        return out;
    }

    function fetchAndSeedKlines(tfIdx) {
        var res = KLINES_RES[tfIdx];
        var from = st.birth || 0;
        var url = '/dsh/klines/' + encodeURIComponent(st.mint) +
            '?resolution=' + encodeURIComponent(res) +
            '&from=' + from + '&to=' + nowSecs();
        setStatus('loading ' + res + ' history...');
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('klines http ' + r.status);
            return r.json();
        }).then(function (v) {
            var candles = klinesToCandles(v, tfIdx);
            return st.chart.seed_klines(tfIdx, JSON.stringify(candles));
        }).then(function () {
            setStatus('');
            scheduleRender();
        }).catch(function (e) {
            // No fallback: surface the failure, keep whatever is loaded.
            var m = String(e && e.message ? e.message : e);
            // unknown mint in this snapshot: degrade quietly, not orange
            setStatus(/404/.test(m) ? 'no recorded history in this snapshot' : 'klines failed: ' + m);
        });
    }

    function setStatus(msg) {
        if (st.statusEl) st.statusEl.textContent = msg || '';
    }

    /* ---- rendering ---- */

    function scheduleRender() {
        if (st.raf || !st.chart) return;
        st.raf = window.requestAnimationFrame(function () {
            st.raf = 0;
            renderOnce();
        });
    }

    function renderOnce() {
        if (!st.chart || !st.renderer || st.renderer.cols === 0) return;
        var cells = st.chart.render(nowSecs(), st.symbol);
        st.renderer.draw(cells, st.renderer.cols, st.renderer.rows);
        if (st.basisBtn) {
            st.basisBtn.textContent = st.chart.basis_is_mc() ? 'MC' : 'PX';
        }
    }

    function fitCanvas() {
        var box = st.wrap.querySelector('.tui-chart-canvasbox');
        if (!box || !st.renderer) return;
        var cellH = st.cellH;
        var dims = st.renderer.fit(box.clientWidth, box.clientHeight, cellH);
        if (st.chart) {
            if (dims.cols > 0 && dims.rows > 0) {
                st.chart.resize(dims.cols, dims.rows);
            }
        }
        scheduleRender();
    }

    /* ---- input (mouse/touch via Pointer Events) ---- */

    function onWheel(e) {
        if (!st.chart) return;
        e.preventDefault();
        var rect = st.canvas.getBoundingClientRect();
        var col = st.renderer.colAt(e.clientX - rect.left);
        st.chart.wheel(e.deltaY < 0, col);
        scheduleRender();
    }

    function onPointerDown(e) {
        if (!st.chart) return;
        st.canvas.setPointerCapture(e.pointerId);
        st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (st.pointers.size === 1) {
            st.dragLastX = e.clientX;
            st.dragLastY = e.clientY;
            st.downX = e.clientX;
            st.downY = e.clientY;
            st.downT = Date.now();
            st.moved = 0;
        } else if (st.pointers.size === 2) {
            var pts = Array.from(st.pointers.values());
            st.pinchPrevDist = Math.abs(pts[0].x - pts[1].x) || 1;
            st.pinchPrevMidX = (pts[0].x + pts[1].x) / 2;
            st.pinchPrevMidY = (pts[0].y + pts[1].y) / 2;
        }
    }

    function onPointerMove(e) {
        if (!st.chart || !st.pointers.has(e.pointerId)) return;
        st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        var rect = st.canvas.getBoundingClientRect();
        if (st.pointers.size === 1) {
            var dx = e.clientX - st.dragLastX;
            var dy = e.clientY - st.dragLastY;
            st.dragLastX = e.clientX;
            st.dragLastY = e.clientY;
            st.moved += Math.abs(dx) + Math.abs(dy);
            if (dx !== 0 || dy !== 0) {
                st.chart.drag(dx, dy); // px deltas: 1:1 2D grab-pan
                scheduleRender();
            }
        } else if (st.pointers.size === 2) {
            var pts = Array.from(st.pointers.values());
            var dist = Math.abs(pts[0].x - pts[1].x) || 1;
            var midX = (pts[0].x + pts[1].x) / 2;
            var ratio = dist / st.pinchPrevDist;
            var midCol = st.renderer.colAt(midX - rect.left);
            if (ratio > 1.05) {
                st.chart.wheel(true, midCol);
                scheduleRender();
            } else if (ratio < 0.95) {
                st.chart.wheel(false, midCol);
                scheduleRender();
            }
            var dmid = midX - st.pinchPrevMidX;
            var midY = (pts[0].y + pts[1].y) / 2;
            var dmidY = midY - st.pinchPrevMidY;
            if (dmid !== 0 || dmidY !== 0) {
                st.chart.drag(dmid, dmidY);
                scheduleRender();
            }
            st.pinchPrevDist = dist;
            st.pinchPrevMidX = midX;
            st.pinchPrevMidY = midY;
        }
    }

    function onPointerUp(e) {
        if (!st.pointers.has(e.pointerId)) return;
        st.pointers.delete(e.pointerId);
        if (st.pointers.size === 0 && st.chart) {
            // Untouched chart keeps following: when the head is still
            // (near) on screen, release re-engages live-follow.
            st.chart.resume_follow_at_head();
            // Tap (no drag, quick): TF row hit test only -- chart-area
            // clicks select nothing (TUI user order 2026-10-19).
            var dt = Date.now() - st.downT;
            if (st.moved < 3 && dt < 400) {
                var rect = st.canvas.getBoundingClientRect();
                var col = st.renderer.colAt(e.clientX - rect.left);
                var row = st.renderer.rowAt(e.clientY - rect.top);
                var tfIdx = st.chart.tf_hit(col, row);
                if (tfIdx >= 0) switchTf(tfIdx);
            }
        } else if (st.pointers.size === 1) {
            var only = Array.from(st.pointers.values())[0];
            st.dragLastX = only.x;
            st.dragLastY = only.y;
        }
    }

    function switchTf(tfIdx) {
        if (!st.chart || tfIdx === st.chart.tf_index()) return;
        if (st.chart.is_seeded(tfIdx)) {
            st.chart.set_tf(tfIdx);
            scheduleRender();
        } else {
            fetchAndSeedKlines(tfIdx).then(function () {
                st.chart.set_tf(tfIdx);
                scheduleRender();
            });
        }
    }

    function onDblClick() {
        if (!st.chart) return;
        st.chart.refit();
        scheduleRender();
    }

    /* ---- DOM construction ---- */

    var CSS = [
        '.tui-chart-wrap{display:flex;flex-direction:column;height:var(--tui-chart-h,52vh);min-height:220px;background:#0c0c0c;border:1px solid #1f1f1f;border-radius:6px;padding:6px 8px 8px;box-sizing:border-box}',
        '.tui-chart-toolbar{display:flex;align-items:center;gap:6px;padding:0 0 6px;font:11px \"Segoe UI\",system-ui,sans-serif;color:#8b949e;user-select:none}',
        '.tui-chart-toolbar button{background:#161b22;border:1px solid #30363d;color:#c9d1d9;border-radius:4px;padding:2px 10px;font:11px \"Segoe UI\",system-ui,sans-serif;cursor:pointer}',
        '.tui-chart-toolbar button:hover{border-color:#58a6ff;color:#58a6ff}',
        '.tui-chart-toolbar .tui-chart-status{margin-left:auto;color:#d29922;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.tui-chart-canvasbox{flex:1;min-height:0;overflow:hidden;display:flex;justify-content:center;align-items:flex-start}',
        '.tui-chart-canvasbox canvas{display:block;background:#0a0a0f;border:1px solid #1f1f1f;border-radius:4px;touch-action:none;cursor:grab}',
        '.tui-chart-canvasbox canvas:active{cursor:grabbing}',
        '.tui-pos-wrap{display:flex;flex-direction:column;height:var(--tui-pos-h,220px);min-height:150px;background:#0c0c0c;border:1px solid #1f1f1f;border-radius:6px;padding:4px 6px 6px;box-sizing:border-box;margin-top:8px}',
        '.tui-pos-canvasbox{min-height:0}',
        '.tui-pos-toggle{background:#161b22;border:1px solid #30363d;color:#c9d1d9;border-radius:4px;padding:2px 10px;font:11px "Segoe UI",system-ui,sans-serif;cursor:pointer;margin-left:8px}',
        '.tui-pos-toggle:hover{border-color:#58a6ff;color:#58a6ff}'
    ].join('\n');

    function injectCss() {
        if (document.getElementById('tui-chart-css')) return;
        var el = document.createElement('style');
        el.id = 'tui-chart-css';
        el.textContent = CSS;
        document.head.appendChild(el);
    }

    function buildDom(container, heightCss) {
        injectCss();
        container.innerHTML = '';
        var wrap = document.createElement('div');
        wrap.className = 'tui-chart-wrap';
        if (heightCss) wrap.style.setProperty('--tui-chart-h', heightCss);

        var bar = document.createElement('div');
        bar.className = 'tui-chart-toolbar';

        var basis = document.createElement('button');
        basis.type = 'button';
        basis.title = 'Toggle Y basis: market cap / price (refits the camera)';
        basis.textContent = 'MC';
        basis.addEventListener('click', function () {
            if (!st.chart) return;
            st.chart.toggle_basis();
            scheduleRender();
        });

        var yIn = document.createElement('button');
        yIn.type = 'button';
        yIn.title = 'Expand the visible value range';
        yIn.textContent = 'Y+';
        yIn.addEventListener('click', function () {
            if (!st.chart) return;
            st.chart.zoom_y(0.5);
            scheduleRender();
        });

        var yOut = document.createElement('button');
        yOut.type = 'button';
        yOut.title = 'Shrink the visible value range';
        yOut.textContent = 'Y-';
        yOut.addEventListener('click', function () {
            if (!st.chart) return;
            st.chart.zoom_y(2.0);
            scheduleRender();
        });

        var fit = document.createElement('button');
        fit.type = 'button';
        fit.title = 'Fit the visible candles to the box';
        fit.textContent = 'FIT';
        fit.addEventListener('click', onDblClick);

        var status = document.createElement('span');
        status.className = 'tui-chart-status';

        bar.appendChild(basis);
        bar.appendChild(yIn);
        bar.appendChild(yOut);
        bar.appendChild(fit);
        bar.appendChild(status);

        var box = document.createElement('div');
        box.className = 'tui-chart-canvasbox';
        var canvas = document.createElement('canvas');
        box.appendChild(canvas);

        wrap.appendChild(bar);
        wrap.appendChild(box);
        container.appendChild(wrap);

        st.wrap = wrap;
        st.canvas = canvas;
        st.statusEl = status;
        st.basisBtn = basis;
    }

    function teardown() {
        if (st.clockTimer) { clearInterval(st.clockTimer); st.clockTimer = null; }
        if (st.resizeObs) { st.resizeObs.disconnect(); st.resizeObs = null; }
        if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
        if (st.canvas) {
            st.canvas.removeEventListener('wheel', onWheel);
            st.canvas.removeEventListener('pointerdown', onPointerDown);
            st.canvas.removeEventListener('pointermove', onPointerMove);
            st.canvas.removeEventListener('pointerup', onPointerUp);
            st.canvas.removeEventListener('pointercancel', onPointerUp);
            st.canvas.removeEventListener('dblclick', onDblClick);
        }
        st.pointers.clear();
        st.chart = null;
        st.renderer = null;
        st.canvas = null;
        st.wrap = null;
        st.mint = null;
        st.symbol = '';
        st.birth = null;
    }

    /* ---- public API ---- */

    var TuiChart = {
        isMounted: function () { return st.mint !== null; },

        mount: function (mint, opts) {
            opts = opts || {};
            var container = typeof opts.container === 'string'
                ? document.getElementById(opts.container)
                : opts.container;
            if (!container || !mint) return;
            if (st.mint === mint) return; // already live for this mint
            teardown();
            st.mint = mint;
            st.symbol = opts.symbol || '';
            st.birth = opts.birth || null;
            st.cellH = opts.cellH || 16;
            buildDom(container, opts.heightCss);
            st.renderer = new window.TuiChartRenderer(st.canvas);

            ensureWasm().then(function () {
                if (st.mint !== mint) return; // unmounted meanwhile
                fitCanvas();
                var cols = st.renderer.cols;
                var rows = st.renderer.rows;
                if (cols < 24 || rows < 8) { // TUI fits ~20 cols; phone frames are ~34
                    setStatus('chart pane too small');
                    return;
                }
                st.chart = new wasm_bindgen.TuiChart(cols, rows);
                if (st.birth) st.chart.set_birth(st.birth);
                st.chart.set_tf(DEFAULT_TF);
                fetchAndSeedKlines(DEFAULT_TF);

                st.canvas.addEventListener('wheel', onWheel, { passive: false });
                st.canvas.addEventListener('pointerdown', onPointerDown);
                st.canvas.addEventListener('pointermove', onPointerMove);
                st.canvas.addEventListener('pointerup', onPointerUp);
                st.canvas.addEventListener('pointercancel', onPointerUp);
                st.canvas.addEventListener('dblclick', onDblClick);

                // 1s clock: closes aged buckets (CandleActor semantics).
                st.clockTimer = setInterval(function () {
                    if (!st.chart) return;
                    st.chart.clock(nowSecs());
                    scheduleRender();
                }, 1000);

                if (typeof ResizeObserver !== 'undefined') {
                    var box = st.wrap.querySelector('.tui-chart-canvasbox');
                    var pending = 0;
                    st.resizeObs = new ResizeObserver(function () {
                        clearTimeout(pending);
                        pending = setTimeout(function () {
                            if (!st.chart || !st.renderer) return;
                            var before = st.renderer.cols + 'x' + st.renderer.rows;
                            fitCanvas();
                            var after = st.renderer.cols + 'x' + st.renderer.rows;
                            if (before !== after && st.renderer.cols >= 40 && st.renderer.rows >= 8) {
                                st.chart.resize(st.renderer.cols, st.renderer.rows);
                            }
                            scheduleRender();
                        }, 100);
                    });
                    st.resizeObs.observe(box);
                }
            }).catch(function (e) {
                setStatus('wasm init failed: ' + (e && e.message ? e.message : e));
            });
        },

        unmount: function () {
            teardown();
        },

        /* live_trade hook -- call from the WS case handler BEFORE any UI
         * throttle: every coalesced trade must reach the books or the
         * candles lose volume. */
        feedTrade: function (data) {
            if (!st.chart || !data || data.mint !== st.mint) return;
            var price = data.price_lamports;
            if (!price || price <= 0) return;
            var buy = (data.is_buy ? data.lamports_amount : 0) + (data.buy_volume_delta || 0);
            var sell = (!data.is_buy ? data.lamports_amount : 0) + (data.sell_volume_delta || 0);
            st.chart.push_trade(
                data.timestamp,
                data.slot || 0,
                data.tx_index || 0,
                price,
                data.market_cap_lamports || 0,
                buy,
                sell
            );
            scheduleRender();
        },

        setSymbol: function (symbol) {
            st.symbol = symbol || '';
            scheduleRender();
        },

        setBirth: function (unixSecs) {
            if (!unixSecs) return;
            st.birth = unixSecs;
            if (st.chart) {
                st.chart.set_birth(unixSecs);
                scheduleRender();
            }
        },

        currentMint: function () { return st.mint; }
    };

    window.TuiChart = TuiChart;

    /* ==================================================================
     * Position-card charts (strategy detail page) -- TUI PosChart parity.
     *
     * Each OPEN POSITION card gets the same WASM chart in pos mode:
     * first paint fits the last 300 buckets (fit_tail_camera) at render
     * time, TF switch clears + refetches the entry-600s window, basis
     * toggle re-arms the tail fit, entry/exit markers come from the
     * position + its signals (position_markers port below). The card's
     * own face (rows) and the chart face swap via setFace -- the TUI 'v'
     * toggle. Live trades fold by mint; one shared 1s clock.
     *
     * API: window.TuiPosCharts = { mount, unmount, syncPositions,
     * feedTrade, face, setFace }.
     * ================================================================== */

    var POS_TF = 0; // 1s candles: recorded for the visible set; deep tail falls back to 1m
    var POS_MIN_COLS = 18; // TUI fits_chart: width-2 >= GUTTER_W+10
    var POS_MIN_ROWS = 9;  // TUI fits_chart: height-2 >= 7

    var posSt = {
        mounted: false,
        viewChart: true,   // TUI pos_view_chart default: charts on
        signals: [],
        clockTimer: null,
        cards: new Map(),  // mint -> card state
        toggleBtn: null
    };

    /* position_markers port (strategy_detail.rs): the position's own
     * entry arrow plus entry/exit signals for the mint at/after the
     * entry. Exact same filters. */
    function posMarkers(p, signals) {
        var out = [];
        var mint = p.mint || '';
        var entryTs = p.entryTs || 0;
        var entryPrice = p.entryPriceLamports || 0;
        if (entryPrice > 0 && entryTs > 0) {
            out.push({ ts_unix: entryTs, price: entryPrice, entry: true });
        }
        for (var i = 0; i < signals.length; i++) {
            var s = signals[i];
            if (!s || s.mint !== mint) continue;
            var ts;
            if (typeof s.created_at === 'string') {
                ts = Math.floor(Date.parse(s.created_at) / 1000);
            } else if (typeof s.timestamp === 'number') {
                ts = s.timestamp; // web rows map created_at -> unix secs
            } else {
                continue;
            }
            if (!isFinite(ts)) continue;
            var price = s.price_lamports;
            if (!(price > 0) || ts < entryTs) continue;
            if (s.trade_type === 'entry' && ts > entryTs + 1) {
                out.push({ ts_unix: ts, price: price, entry: true });
            } else if (s.trade_type === 'partial_exit' || s.trade_type === 'full_exit') {
                out.push({ ts_unix: ts, price: price, entry: false });
            }
        }
        return out;
    }

    function posApplyMarkers(c) {
        if (!c.chart || !c.position) return;
        try {
            c.chart.set_markers(JSON.stringify(posMarkers(c.position, posSt.signals)));
        } catch (e) { /* set_markers is infallible on valid JSON */ }
        posSchedule(c);
    }

    /* klines window (TUI reconcile + set_pos_chart_tf): from =
     * entry-600s, or the last hour when the entry time is unknown.
     * ALWAYS fetched on switch -- no is_seeded shortcut on cards. */
    function posFetchKlines(c, tfIdx) {
        var res = KLINES_RES[tfIdx];
        var now = nowSecs();
        var from = c.entryTs > 0 ? c.entryTs - 600 : now - 3600;
        var url = '/dsh/klines/' + encodeURIComponent(c.mint) +
            '?resolution=' + encodeURIComponent(res) +
            '&from=' + from + '&to=' + now;
        posStatus(c, 'loading ' + res + '...');
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('klines http ' + r.status);
            return r.json();
        }).then(function (v) {
            var candles = klinesToCandles(v, tfIdx);
            if (c.chart) return c.chart.seed_klines(tfIdx, JSON.stringify(candles));
        }).then(function () {
            posStatus(c, '');
            posSchedule(c);
        }).catch(function (e) {
            var msg = String(e && e.message ? e.message : e);
            if (tfIdx <= 2 && /404/.test(msg)) {
                // seconds-resolution klines are not in the snapshot for this
                // mint: fall back to the 1m window so the card still charts.
                if (c.chart && c.chart.tf_index() !== 3) {
                    c.chart.set_tf(3);
                    posSchedule(c);
                }
                return posFetchKlines(c, 3);
            }
            // No fallback: surface the failure, keep whatever is loaded.
            posStatus(c, 'klines failed: ' + msg);
        });
    }

    function posStatus(c, msg) {
        if (c.statusEl) c.statusEl.textContent = msg || '';
    }

    function posSchedule(c) {
        if (c.raf || !c.chart) return;
        c.raf = window.requestAnimationFrame(function () {
            c.raf = 0;
            posRender(c);
        });
    }

    function posRender(c) {
        if (!c.chart || !c.renderer || c.renderer.cols === 0) return;
        var cells = c.chart.render(nowSecs(), ''); // TUI: title_extra ""
        c.renderer.draw(cells, c.renderer.cols, c.renderer.rows);
        if (c.basisBtn) {
            c.basisBtn.textContent = c.chart.basis_is_mc() ? 'MC' : 'PX';
        }
    }

    function posFitCanvas(c) {
        var box = c.wrap.querySelector('.tui-chart-canvasbox');
        if (!box || !c.renderer) return;
        var dims = c.renderer.fit(box.clientWidth, box.clientHeight, c.cellH);
        if (c.chart && dims.cols > 0 && dims.rows > 0) {
            c.chart.resize(dims.cols, dims.rows);
        }
        posSchedule(c);
    }

    function posSwitchTf(c, tfIdx) {
        if (!c.chart || tfIdx === c.chart.tf_index()) return;
        c.chart.set_tf(tfIdx); // clears -> first paint (tail fit) on seed
        posSchedule(c);
        posFetchKlines(c, tfIdx);
    }

    /* -- per-card input handlers (token-page rules, closures over c) -- */

    function posOnWheel(c) {
        return function (e) {
            if (!c.chart) return;
            e.preventDefault();
            var rect = c.canvas.getBoundingClientRect();
            var col = c.renderer.colAt(e.clientX - rect.left);
            c.chart.wheel(e.deltaY < 0, col);
            posSchedule(c);
        };
    }

    function posOnPointer(c) {
        var down = function (e) {
            if (!c.chart) return;
            c.canvas.setPointerCapture(e.pointerId);
            c.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (c.pointers.size === 1) {
                c.dragLastX = e.clientX;
                c.dragLastY = e.clientY;
                c.downT = Date.now();
                c.moved = 0;
            } else if (c.pointers.size === 2) {
                var pts = Array.from(c.pointers.values());
                c.pinchPrevDist = Math.abs(pts[0].x - pts[1].x) || 1;
                c.pinchPrevMidX = (pts[0].x + pts[1].x) / 2;
                c.pinchPrevMidY = (pts[0].y + pts[1].y) / 2;
            }
        };
        var move = function (e) {
            if (!c.chart || !c.pointers.has(e.pointerId)) return;
            c.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            var rect = c.canvas.getBoundingClientRect();
            if (c.pointers.size === 1) {
                var dx = e.clientX - c.dragLastX;
                var dy = e.clientY - c.dragLastY;
                c.dragLastX = e.clientX;
                c.dragLastY = e.clientY;
                c.moved += Math.abs(dx) + Math.abs(dy);
                if (dx !== 0 || dy !== 0) {
                    c.chart.drag(dx, dy); // px deltas: 1:1 2D grab-pan
                    posSchedule(c);
                }
            } else if (c.pointers.size === 2) {
                var pts = Array.from(c.pointers.values());
                var dist = Math.abs(pts[0].x - pts[1].x) || 1;
                var midX = (pts[0].x + pts[1].x) / 2;
                var ratio = dist / c.pinchPrevDist;
                var midCol = c.renderer.colAt(midX - rect.left);
                if (ratio > 1.05) {
                    c.chart.wheel(true, midCol);
                    posSchedule(c);
                } else if (ratio < 0.95) {
                    c.chart.wheel(false, midCol);
                    posSchedule(c);
                }
                var dmid = midX - c.pinchPrevMidX;
                var midY = (pts[0].y + pts[1].y) / 2;
                var dmidY = midY - c.pinchPrevMidY;
                if (dmid !== 0 || dmidY !== 0) {
                    c.chart.drag(dmid, dmidY);
                    posSchedule(c);
                }
                c.pinchPrevDist = dist;
                c.pinchPrevMidX = midX;
                c.pinchPrevMidY = midY;
            }
        };
        var up = function (e) {
            if (!c.pointers.has(e.pointerId)) return;
            c.pointers.delete(e.pointerId);
            if (c.pointers.size === 0 && c.chart) {
                // Untouched chart keeps following: re-engage when the
                // head is (near) on screen; a panned-away view stays.
                c.chart.resume_follow_at_head();
                var dt = Date.now() - c.downT;
                if (c.moved < 3 && dt < 400) {
                    var rect = c.canvas.getBoundingClientRect();
                    var col = c.renderer.colAt(e.clientX - rect.left);
                    var row = c.renderer.rowAt(e.clientY - rect.top);
                    var tfIdx = c.chart.tf_hit(col, row);
                    if (tfIdx >= 0) posSwitchTf(c, tfIdx);
                }
            } else if (c.pointers.size === 1) {
                var only1 = Array.from(c.pointers.values())[0];
                c.dragLastX = only1.x;
                c.dragLastY = only1.y;
            }
        };
        return { down: down, move: move, up: up };
    }

    function posBuildCardDom(c, host) {
        injectCss();
        var wrap = document.createElement('div');
        wrap.className = 'tui-pos-wrap';

        var bar = document.createElement('div');
        bar.className = 'tui-chart-toolbar';

        var basis = document.createElement('button');
        basis.type = 'button';
        basis.title = 'Toggle Y basis (refits the tail window)';
        basis.textContent = 'MC';
        basis.addEventListener('click', function () {
            if (!c.chart) return;
            c.chart.toggle_basis();
            posSchedule(c);
        });

        var fit = document.createElement('button');
        fit.type = 'button';
        fit.title = 'Fit the visible candles to the box';
        fit.textContent = 'FIT';
        fit.addEventListener('click', function () {
            if (!c.chart) return;
            c.chart.refit();
            posSchedule(c);
        });

        var status = document.createElement('span');
        status.className = 'tui-chart-status';

        bar.appendChild(basis);
        bar.appendChild(fit);
        bar.appendChild(status);

        var box = document.createElement('div');
        box.className = 'tui-chart-canvasbox tui-pos-canvasbox';
        var canvas = document.createElement('canvas');
        box.appendChild(canvas);

        wrap.appendChild(bar);
        wrap.appendChild(box);
        // The card root navigates to the token page on click -- chart
        // interaction must never bubble there (sell-button precedent).
        wrap.addEventListener('click', function (e) { e.stopPropagation(); });
        host.appendChild(wrap);

        c.wrap = wrap;
        c.canvas = canvas;
        c.statusEl = status;
        c.basisBtn = basis;
    }

    function posCreateCard(card) {
        var c = {
            mint: card.mint,
            symbol: card.symbol || '',
            entryTs: card.entryTs || 0,
            position: card, // mint/entryTs/entryPriceLamports for markers
            cellH: posSt.cellH,
            chart: null,
            renderer: null,
            canvas: null,
            wrap: null,
            statusEl: null,
            basisBtn: null,
            raf: 0,
            pointers: new Map(),
            dragLastX: 0,
            dragLastY: 0,
            downT: 0,
            moved: 0,
            pinchPrevDist: 0,
            pinchPrevMidX: 0,
            pinchPrevMidY: 0
        };
        posSt.cards.set(card.mint, c);
        posBuildCardDom(c, card.cardEl);
        c.renderer = new window.TuiChartRenderer(c.canvas);

        ensureWasm().then(function () {
            if (!posSt.cards.has(c.mint)) return; // removed meanwhile
            posFitCanvas(c);
            var cols = c.renderer.cols;
            var rows = c.renderer.rows;
            if (cols < POS_MIN_COLS || rows < POS_MIN_ROWS) {
                posStatus(c, 'card too small for a chart');
                return;
            }
            c.chart = new wasm_bindgen.TuiChart(cols, rows);
            c.chart.set_pos_mode();
            posApplyMarkers(c);
            posFetchKlines(c, POS_TF);

            var h = posOnPointer(c);
            c.canvas.addEventListener('wheel', posOnWheel(c), { passive: false });
            c.canvas.addEventListener('pointerdown', h.down);
            c.canvas.addEventListener('pointermove', h.move);
            c.canvas.addEventListener('pointerup', h.up);
            c.canvas.addEventListener('pointercancel', h.up);
            c.canvas.addEventListener('dblclick', function () {
                if (!c.chart) return;
                c.chart.refit(); // fits the visible candles
                posSchedule(c);
            });
        }).catch(function (e) {
            posStatus(c, 'wasm init failed: ' + (e && e.message ? e.message : e));
        });
    }

    function posRemoveCard(mint) {
        var c = posSt.cards.get(mint);
        if (!c) return;
        if (c.raf) cancelAnimationFrame(c.raf);
        if (c.wrap && c.wrap.parentNode) c.wrap.parentNode.removeChild(c.wrap);
        c.pointers.clear();
        c.chart = null;
        c.renderer = null;
        posSt.cards.delete(mint);
    }

    function posApplyFace() {
        posSt.cards.forEach(function (c) {
            if (c.wrap) c.wrap.style.display = posSt.viewChart ? 'flex' : 'none';
            var bodies = c.bodyEls || (c.bodyEl ? [c.bodyEl] : []);
            for (var i = 0; i < bodies.length; i++) {
                bodies[i].style.display = posSt.viewChart ? 'none' : '';
            }
            if (posSt.viewChart) posSchedule(c);
        });
        if (posSt.toggleBtn) {
            posSt.toggleBtn.textContent = posSt.viewChart ? 'Cards' : 'Chart';
            posSt.toggleBtn.title = posSt.viewChart
                ? 'Switch position cards to the text face'
                : 'Switch position cards to the chart face';
        }
    }

    var TuiPosCharts = {
        face: function () { return posSt.viewChart; },

        setFace: function (b) {
            posSt.viewChart = !!b;
            posApplyFace();
        },

        /* mount({ cellH, heightCss, toggleHost }) -- start the manager.
         * toggleHost (optional element/selector) receives the Chart/Cards
         * face button. */
        mount: function (opts) {
            opts = opts || {};
            if (posSt.mounted) return;
            posSt.mounted = true;
            posSt.cellH = opts.cellH || 14;
            posSt.viewChart = true;
            injectCss();
            if (opts.heightCss) {
                document.documentElement.style.setProperty('--tui-pos-h', opts.heightCss);
            }
            var host = typeof opts.toggleHost === 'string'
                ? document.getElementById(opts.toggleHost)
                : opts.toggleHost;
            if (host) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'tui-pos-toggle';
                btn.addEventListener('click', function () {
                    TuiPosCharts.setFace(!posSt.viewChart);
                });
                host.appendChild(btn);
                posSt.toggleBtn = btn;
            }
            // One shared 1s clock over every card (CandleActor parity).
            posSt.clockTimer = setInterval(function () {
                var now = nowSecs();
                posSt.cards.forEach(function (c) {
                    if (!c.chart) return;
                    c.chart.clock(now);
                    posSchedule(c);
                });
            }, 1000);
            posApplyFace();
        },

        unmount: function () {
            if (posSt.clockTimer) { clearInterval(posSt.clockTimer); posSt.clockTimer = null; }
            Array.from(posSt.cards.keys()).forEach(posRemoveCard);
            if (posSt.toggleBtn && posSt.toggleBtn.parentNode) {
                posSt.toggleBtn.parentNode.removeChild(posSt.toggleBtn);
            }
            posSt.toggleBtn = null;
            posSt.signals = [];
            posSt.mounted = false;
        },

        isMounted: function () { return posSt.mounted; },

        /* Signals-only refresh (page signal render hook): re-applies
         * markers with the latest signals array. */
        syncSignals: function (signals) {
            if (!posSt.mounted) return;
            posSt.signals = Array.isArray(signals) ? signals : [];
            posSt.cards.forEach(posApplyMarkers);
        },

        /* syncPositions(cards, signals):
         *   cards   = [{ mint, symbol, entryTs, entryPriceLamports,
         *                cardEl, bodyEls }] in display order
         *   signals = latest signals array (created_at RFC3339 string
         *                or unix-secs timestamp, price_lamports,
         *                trade_type, mint)
         * Re-parents surviving charts into the freshly rendered card
         * DOM (the page replaces card innerHTML), creates new ones,
         * removes closed ones, refreshes markers. */
        syncPositions: function (cards, signals) {
            if (!posSt.mounted) return;
            posSt.signals = Array.isArray(signals) ? signals : [];
            var live = new Set();
            for (var i = 0; i < cards.length; i++) {
                var card = cards[i];
                if (!card || !card.mint || !card.cardEl) continue;
                live.add(card.mint);
                var c = posSt.cards.get(card.mint);
                if (c) {
                    c.symbol = card.symbol || c.symbol;
                    c.entryTs = card.entryTs || c.entryTs;
                    c.position = card;
                    c.bodyEls = card.bodyEls || (card.bodyEl ? [card.bodyEl] : null);
                    if (c.wrap && c.wrap.parentNode !== card.cardEl) {
                        card.cardEl.appendChild(c.wrap); // re-parent after re-render
                    }
                    posApplyMarkers(c);
                } else {
                    posCreateCard(card);
                    var fresh = posSt.cards.get(card.mint);
                    if (fresh) fresh.bodyEls = card.bodyEls || (card.bodyEl ? [card.bodyEl] : null);
                }
            }
            Array.from(posSt.cards.keys()).forEach(function (m) {
                if (!live.has(m)) posRemoveCard(m);
            });
            posApplyFace();
        },

        /* live_trade hook -- same pre-throttle call site as TuiChart. */
        feedTrade: function (data) {
            if (!data) return;
            var c = posSt.cards.get(data.mint);
            if (!c || !c.chart) return;
            var price = data.price_lamports;
            if (!price || price <= 0) return;
            var buy = (data.is_buy ? data.lamports_amount : 0) + (data.buy_volume_delta || 0);
            var sell = (!data.is_buy ? data.lamports_amount : 0) + (data.sell_volume_delta || 0);
            c.chart.push_trade(
                data.timestamp,
                data.slot || 0,
                data.tx_index || 0,
                price,
                data.market_cap_lamports || 0,
                buy,
                sell
            );
            posSchedule(c);
        }
    };

    window.TuiPosCharts = TuiPosCharts;
})();
