/* tui-chart-renderer.js -- canvas cell painter for the WASM TUI chart.
 *
 * Paints the packed cell array returned by praxis-chart-wasm TuiChart.render
 * (3 x u32 per cell: [char|mods<<21, fg, bg]) onto a monospace grid canvas,
 * reproducing the terminal look one cell at a time (braille dots and
 * half blocks are ordinary glyphs, so the output is pixel-faithful to
 * the TUI). No dependencies; classic script exposing window.TuiChartRenderer.
 *
 * Color words (see praxis-chart-wasm color_word):
 *   0          Reset (theme defaults below)
 *   1<<24|rgb  24-bit RGB
 *   2<<24|i    indexed (unused by the chart today)
 *   3<<24|i    named xterm-16 palette
 */
(function () {
    'use strict';

    var NAMED = [
        '#000000', '#cd0000', '#00cd00', '#cdcd00',
        '#0000ee', '#cd00cd', '#00cdcd', '#e5e5e5',
        '#7f7f7f', '#ff0000', '#00ff00', '#ffff00',
        '#5c5cff', '#ff00ff', '#00ffff', '#ffffff'
    ];
    // praxis-chart-core theme defaults (theme.rs).
    var DEFAULT_FG = '#dcdce6';
    var DEFAULT_BG = '#0a0a0f';
    var FONT_STACK = '"DejaVu Sans Mono", "Menlo", "Consolas", "Liberation Mono", monospace';

    function colorOf(word) {
        if (word === 0) return null;
        var tag = word >>> 24;
        var v = word & 0xffffff;
        if (tag === 1) {
            return '#' + (v | 0x1000000).toString(16).slice(1);
        }
        if (tag === 2) return null; // indexed: not used by the chart
        if (tag === 3) return NAMED[v & 15];
        return null;
    }

    function CellRenderer(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.cellW = 8;
        this.cellH = 16;
        this.cols = 0;
        this.rows = 0;
        this.dpr = Math.max(1, window.devicePixelRatio || 1);
    }

    /* Measure the monospace cell for a wanted cell height and configure
     * the grid. Returns {cols, rows} that fit the given CSS box. */
    CellRenderer.prototype.fit = function (boxW, boxH, cellH) {
        this.cellH = cellH;
        this.ctx.font = cellH + 'px ' + FONT_STACK;
        var m = this.ctx.measureText('0');
        var w = Math.ceil(m.width);
        // Terminal cells are ~1:2; clamp the measured width into a sane
        // band so odd fonts cannot blow up the aspect.
        w = Math.max(Math.floor(cellH * 0.5), Math.min(w, Math.ceil(cellH * 0.7)));
        this.cellW = w;
        this.cols = Math.max(0, Math.floor(boxW / this.cellW));
        this.rows = Math.max(0, Math.floor(boxH / this.cellH));
        this.dpr = Math.max(1, window.devicePixelRatio || 1);
        var pxW = this.cols * this.cellW;
        var pxH = this.rows * this.cellH;
        this.canvas.style.width = pxW + 'px';
        this.canvas.style.height = pxH + 'px';
        this.canvas.width = Math.round(pxW * this.dpr);
        this.canvas.height = Math.round(pxH * this.dpr);
        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        return { cols: this.cols, rows: this.rows };
    };

    /* Full repaint of the packed cells (Uint32Array or number[]).
     * cols/rows must match the array length (cells.length === 3*cols*rows). */
    CellRenderer.prototype.draw = function (cells, cols, rows) {
        var ctx = this.ctx;
        var cw = this.cellW, ch = this.cellH;
        ctx.fillStyle = DEFAULT_BG;
        ctx.fillRect(0, 0, cols * cw, rows * ch);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        var fontNormal = ch + 'px ' + FONT_STACK;
        var fontBold = 'bold ' + ch + 'px ' + FONT_STACK;
        var fontItal = 'italic ' + ch + 'px ' + FONT_STACK;
        var fontBoldItal = 'bold italic ' + ch + 'px ' + FONT_STACK;
        ctx.font = fontNormal;
        for (var r = 0; r < rows; r++) {
            var y = r * ch + ch / 2;
            var rowBase = r * cols * 3;
            for (var c = 0; c < cols; c++) {
                var i = rowBase + c * 3;
                var head = cells[i];
                var chCode = head & 0x1fffff;
                if (chCode === 32) {
                    // Space: still paint a non-default bg if present.
                    var bgS = colorOf(cells[i + 2]);
                    if (bgS) {
                        ctx.fillStyle = bgS;
                        ctx.fillRect(c * cw, r * ch, cw, ch);
                    }
                    continue;
                }
                var mods = head >>> 21;
                var bold = (mods & 0x1) !== 0;
                var ital = (mods & 0x4) !== 0;
                var under = (mods & 0x8) !== 0;
                var rev = (mods & 0x40) !== 0;
                var fgS = colorOf(cells[i + 1]) || DEFAULT_FG;
                var bgS2 = colorOf(cells[i + 2]);
                if (rev) {
                    var t = bgS2 || DEFAULT_BG;
                    bgS2 = fgS;
                    fgS = t;
                }
                if (bgS2) {
                    ctx.fillStyle = bgS2;
                    ctx.fillRect(c * cw, r * ch, cw, ch);
                }
                var wantFont = bold ? (ital ? fontBoldItal : fontBold) : (ital ? fontItal : fontNormal);
                if (ctx.font !== wantFont) ctx.font = wantFont;
                ctx.fillStyle = fgS;
                ctx.fillText(String.fromCodePoint(chCode), c * cw + cw / 2, y);
                if (under) {
                    ctx.fillRect(c * cw, r * ch + ch - 1, cw, 1);
                }
            }
        }
    };

    /* Cell metrics for hit-testing (canvas px -> cell col/row). */
    CellRenderer.prototype.colAt = function (offsetX) {
        return Math.floor(offsetX / this.cellW);
    };
    CellRenderer.prototype.rowAt = function (offsetY) {
        return Math.floor(offsetY / this.cellH);
    };
    CellRenderer.prototype.pxPerCell = function () {
        return this.cellW;
    };

    window.TuiChartRenderer = CellRenderer;
})();
