// ═══════════════════════════════════════════════════════════════════════
// king-core.js — SHARED king display logic (desktop + mobile dashboards).
//
// The frontend mirror of the backend king crate split:
//   praxis-king-core  →  this file (one canonical copy of the shared logic)
//   praxis-king-real  →  renderKingDetailReal (on-chain-truth chrome)
//   praxis-king-dry   →  renderKingDetailDry  (kernel-sim truth + shadow)
//   KingRunner.executor_kind → kingModeFor(h) (per-hour trade_mode dispatch)
//
// Loaded BEFORE each page's main inline <script>; functions here resolve the
// page globals (kingState, candidates, ensureCandidate, currentPage,
// selectedCandidate, renderStrategyPositions, …) at CALL time, so each page
// keeps its own state while sharing one implementation. The desktop static
// dir owns this file; the mobile static dir holds a symlink to it.
//
// INVARIANT (zero-stats-race fix): king MONEY/stats live ONLY in
// kingState.hours[h] — nothing in this file (or the pages) may write
// pnl/equity/available/win/loss onto a king-rank candidates entry. The
// candidates entry for a king rank is purely the fetched-arrays container
// (positions Map, signals[], completedPositions[], strategy_id, open_count).
// ═══════════════════════════════════════════════════════════════════════

// ── Rank bands (mirror praxis-strategy/src/engine.rs constants) ──────────
// RE-SYNCED 2026-11-16: the 2026-11-15 dual-GPU split doubled the paper band
// (PAPER_SLOTS 14000 + DRAINING_SLOTS 16000 = PAPER_RANK_MAX 30000) without
// renumbering the fixed bands — kings/shadows stayed at 15080..16039, INSIDE
// the new paper band on the server while this mirror still capped paper at
// 15000: every rank 15001..30000 classified differently on each side of the
// wire, producing the ghost-card class (dead cards, wrong uptimes, candidate
// entries deleted) last seen 2026-09-14. Third renumber of this mirror
// (+3480 on 2026-09-07, +1000 on 2026-09-10, +15000 on 2026-11-16). If
// engine.rs bands ever move again, update THIS block in the same commit —
// the desktop static dir owns the file, dashboard-mobile symlinks it.
// PAPER_RANK_MAX = PAPER_SLOTS(14000)+DRAINING_SLOTS(16000) = 30000.
// king/shadow bases are derived from KING_SLOTS(480) and stay FIXED at the top.
const PAPER_RANK_MAX = 30000;
const DRAINING_RANK_BASE = 30001;  // legacy band — zero-width, drains in place
const DRAINING_RANK_MAX = 30000;
const SHADOW_RANK_BASE = 30080;
const SHADOW_RANK_MAX = 30559;
const KING_RANK_BASE = 30560;
const KING_RANK_MAX = 31039;
const KINGS_PER_HOUR = 20;
const SHADOWS_PER_HOUR = KINGS_PER_HOUR;
function isPaperRank(r) { return r >= 1 && r <= PAPER_RANK_MAX; }
function isKingRank(r) { return r >= KING_RANK_BASE && r <= KING_RANK_MAX; }
// Ascending per-hour sub-bands: hour 0 = base..base+KINGS_PER_HOUR-1, ..., hour 23 = ..max.
// king_idx ∈ 0..19 is hour-local (up to 20 independent kings per hour).
function kingRankForHour(h, kingIdx) { return KING_RANK_BASE + h * KINGS_PER_HOUR + (kingIdx || 0); }
function hourForKingRank(r) { return Math.trunc((r - KING_RANK_BASE) / KINGS_PER_HOUR); }
// Inverse of the (hour,idx)→rank packing: recover king_idx ∈ 0..19 from a king rank.
function kingIdxForRank(r) { return (((r - KING_RANK_BASE) % KINGS_PER_HOUR) + KINGS_PER_HOUR) % KINGS_PER_HOUR; }
function isShadowRank(r) { return r >= SHADOW_RANK_BASE && r <= SHADOW_RANK_MAX; }
function shadowRankForHour(h, shadowIdx) { return SHADOW_RANK_BASE + h * SHADOWS_PER_HOUR + (shadowIdx || 0); }
function shadowHourForRank(r) { return Math.trunc((r - SHADOW_RANK_BASE) / SHADOWS_PER_HOUR); }
// Inverse of the shadow (hour,idx)→rank packing (mirror of hot_swap.rs
// shadow_idx_for_rank).
function shadowIdxForRank(r) { return (((r - SHADOW_RANK_BASE) % SHADOWS_PER_HOUR) + SHADOWS_PER_HOUR) % SHADOWS_PER_HOUR; }

// ── Seat-band helpers — ONE detail page, TWO anchor bands ────────────────
// A king seat and its paper parity twin (shadow) occupy two fixed rank bands
// with IDENTICAL (hour, king_idx) geometry. The strategy-detail page is
// anchored to one band at a time via the page-global kingViewMode
// ('king' | 'shadow') — the SAME page logic serves both, never a copy.
// Ghost view (de-seated/dethroned king card open): the ghost's synthetic
// king_idx (>= KINGS_PER_HOUR) usually keeps kingRankForHour(h, idx) inside
// the king band, but h23 ghosts overflow it (16040+ > KING_RANK_MAX 16039).
// A ghost view is still a SEAT view of the viewed hour — same detail page,
// hero reads the ghost's own blob via kingAt(h, ghostIdx). Rank-specific:
// only the exact rank of the currently-viewed ghost matches, so navigating
// to any other rank still clears king state in navigateToStrategy.
function isGhostSeatView(r) {
    return (typeof kingViewHourSlot !== 'undefined' && kingViewHourSlot != null
        && typeof selectedKingIdx !== 'undefined' && selectedKingIdx >= KINGS_PER_HOUR
        && r === kingRankForHour(kingViewHourSlot, selectedKingIdx));
}
function isKingSeatRank(r) { return isKingRank(r) || isShadowRank(r) || isGhostSeatView(r); }
// Rank of a seat in the requested band.
function kingSeatRankFor(h, idx, mode) {
    return mode === 'shadow' ? shadowRankForHour(h, idx) : kingRankForHour(h, idx);
}
// True iff `rank` is EITHER band of the (hour, king_idx) seat the detail
// page is currently anchored to (page globals kingViewHourSlot /
// selectedKingIdx — resolved at call time like every other page global).
function rankMatchesKingView(r) {
    if (typeof kingViewHourSlot === 'undefined' || kingViewHourSlot == null) return false;
    if (typeof selectedKingIdx === 'undefined') return false;
    return r === kingRankForHour(kingViewHourSlot, selectedKingIdx)
        || r === shadowRankForHour(kingViewHourSlot, selectedKingIdx);
}

function _kingHourMod(h) { return ((h % 24) + 24) % 24; }

// ── Multi-king-per-hour accessors (king_idx ∈ 0..19) ─────────────────────
// kingState.hours[h] is an ARRAY of ≤20 entries, each carrying its own
// {king_idx, strategy_id, trade_mode, live, shadow, wallet_pubkey, ...}.
// These helpers normalize access so a missing hour degrades to an empty
// array — every per-card, per-WS, per-detail read of a king routes through
// here instead of indexing kingState.hours[String(h)] directly. The payload
// contract (build_king_payload): every hours[h] value is an ARRAY of seat
// objects and every seat carries king_idx. The legacy single-object-hour and
// missing-king_idx tolerances were deleted 2026-10-23 after verifying the
// /api/king emitter is the only kingState.hours writer and always emits the
// current shape.
function kingsForHour(h) {
    const v = (((typeof kingState !== 'undefined' && kingState && kingState.hours) || {}))[String(h)];
    if (Array.isArray(v)) return v;
    return [];
}
function kingAt(h, idx) {
    const want = idx || 0;
    const arr = kingsForHour(h);
    for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        if (e && e.king_idx === want) return e;
    }
    return null;
}
// THE active-king rule (G1 consolidation): the active king of an hour is the
// FIRST standing crowned+active seat by ascending king_idx — seat 0 first.
// The A/B crown band leaves seat 0 EMPTY whenever no crown_score candidate
// qualifies, so a seat-0-only read marks fully-crowned multi-king hours
// inactive ("No king active for hour HH" despite N live kings). This is the
// primary rule, not a fallback: both dashboards call this one function.
function activeKingForHour(h) {
    const idxs = kingIdxsForHour(h);
    for (let i = 0; i < idxs.length; i++) {
        const e = kingAt(h, idxs[i]);
        if (e && e.is_active && e.strategy_id) return e;
    }
    return null;
}
// Number of crowned kings (strategy_id present) for an hour.
function kingCountForHour(h) {
    return kingsForHour(h).filter(function(e) { return e && e.strategy_id != null && !e.de_seated; }).length;
}
// king_idx values that currently hold a crowned king for the hour, ascending.
// Excludes de_seated ghosts (dethroned/replaced kings shown for attribution) so
// the K:D:R counts + seat grid stay scoped to the standing kings.
function kingIdxsForHour(h) {
    return kingsForHour(h)
        .filter(function(e) { return e && e.strategy_id != null && !e.de_seated; })
        .map(function(e) { return e.king_idx; })
        .sort(function(a, b) { return a - b; });
}
// king_idx values that ran a finalized session this hour but are no longer
// crowned (dethroned/replaced). Rendered as greyed GHOST cards after the
// standing kings so the hour's realized-SOL badge is fully attributable —
// otherwise a de-seated loser's PnL sits in the badge with no card.
function deSeatedIdxsForHour(h) {
    return kingsForHour(h)
        .filter(function(e) { return e && e.de_seated === true; })
        .map(function(e) { return e.king_idx; })
        .sort(function(a, b) { return a - b; });
}
// Per-hour seat count — ALWAYS the full fleet (KINGS_PER_HOUR=20). The tunable
// ramp target was removed: every hour shows 20 slots that the backend auto-fills
// with the top eligible strategies (proto×combo×profile-deduped) by
// crown_score (rolling Crown score king-gate metric, mig 110).
function kingHourTarget(h) {
    return KINGS_PER_HOUR;
}
// Fold the server's dethroned-history map (kingState.dethroned, wholesale
// replaced each poll) into hours[h] as de-seated ghost entries so EVERY
// dethroned strategy renders through the EXISTING ghost card path with the
// existing DETHRONED label (user directive 2026-09-27: no separate
// dethroned card type — the labeled ghost card IS the dethroned visual;
// it simply carries no #K seat tag). Merged entries take king_idx >=
// KINGS_PER_HOUR so they sit outside the 0..19 seat range: kingIdxsForHour
// still counts only standing kings, deSeatedIdxsForHour picks them up, and
// no WS/per-seat updater ever targets them. Idempotent per poll: stale
// merged entries are dropped first, and sids already present in hours[h]
// (standing crown or hours-side ghost) are skipped — the server map is
// already disjoint from hours ghosts, the client double-guard just makes
// the merge order-independent.
function mergeDethronedIntoHours() {
    if (typeof kingState === 'undefined' || !kingState) return;
    if (!kingState.hours) kingState.hours = {};
    const hoursKeys = Object.keys(kingState.hours);
    for (let hi = 0; hi < hoursKeys.length; hi++) {
        const arr = kingState.hours[hoursKeys[hi]];
        if (!Array.isArray(arr)) continue;
        for (let i = arr.length - 1; i >= 0; i--) {
            if (arr[i] && arr[i].dethroned_hist === true) arr.splice(i, 1);
        }
    }
    const dt = kingState.dethroned || {};
    Object.keys(dt).forEach(function(h) {
        const list = dt[h];
        if (!Array.isArray(list) || !list.length) return;
        let arr = kingState.hours[h];
        if (!Array.isArray(arr)) { arr = []; kingState.hours[h] = arr; }
        const have = {};
        arr.forEach(function(e) { if (e && e.strategy_id != null) have[e.strategy_id] = true; });
        let nextIdx = KINGS_PER_HOUR;
        arr.forEach(function(e) { if (e && e.king_idx != null && e.king_idx >= nextIdx) nextIdx = e.king_idx + 1; });
        list.forEach(function(d) {
            if (d == null || d.strategy_id == null || have[d.strategy_id]) return;
            const live = d.live || {};
            // Carry EVERY flat field the server attaches (owner reports
            // 2026-10-07/08 made dethroned-history entries carry the SAME
            // card facts as hours-side ghost seats: king_win_days /
            // king_loss_days, consecutive_negative_days,
            // completed_live_days, crown_score, s1_crown, pin_days_left,
            // sessions, started_at_ms, study_name, trial_number). The old
            // hand-enumerated subset DROPPED them, so the rendered card
            // showed W/L 0/0, ND/PD/LD 0 and Dry/Crown/S1 dashes while the
            // payload carried real values (desktop report 2026-10-09).
            // Copy-through keeps this fold the single client choke point:
            // any future server fact reaches the card without another
            // enumeration edit here. king_idx gets the synthetic ghost
            // index; live/draining merge explicitly below.
            const g = { de_seated: true, dethroned_hist: true, trade_mode: 'dry' };
            for (const key in d) {
                if (key === 'king_idx' || key === 'live' || key === 'draining') continue;
                g[key] = d[key];
            }
            g.king_idx = nextIdx++;
            g.live = {
                pnl_lamports: (typeof live.pnl_lamports === 'number') ? live.pnl_lamports : (d.pnl_lamports || 0),
                pnl_pct: (typeof live.pnl_pct === 'number') ? live.pnl_pct : (d.pnl_pct || 0),
                equity_lamports: (live.equity_lamports != null) ? live.equity_lamports : d.equity_lamports,
                win_count: (live.win_count != null) ? live.win_count : (d.win_count || 0),
                loss_count: (live.loss_count != null) ? live.loss_count : (d.loss_count || 0),
                open_count: (live.open_count != null) ? live.open_count : 0,
                is_draining: d.draining === true || live.is_draining === true
            };
            // Draining snapshots carry available too; the server-attached
            // session score (the Dry figure) + persisted marker ride the
            // history entries since 2026-10-07 — write them through instead
            // of dropping them.
            if (live.available_lamports != null) g.live.available_lamports = live.available_lamports;
            if (live.live_score != null) g.live.live_score = live.live_score;
            if (live.persisted != null) g.live.persisted = live.persisted;
            arr.push(g);
        });
        arr.sort(function(a, b) { return ((a.king_idx) || 0) - ((b.king_idx) || 0); });
    });
}

// Find-or-create the (h, idx) array entry, merge `patch`, keep the array
// king_idx-sorted. Returns the entry. Used by WS handlers + optimistic flips.
function upsertKingEntry(h, idx, patch) {
    if (typeof kingState === 'undefined' || !kingState) return null;
    if (!kingState.hours) kingState.hours = {};
    let arr = kingState.hours[String(h)];
    if (!Array.isArray(arr)) { arr = (arr && typeof arr === 'object') ? [arr] : []; kingState.hours[String(h)] = arr; }
    const want = idx || 0;
    let e = null;
    for (let i = 0; i < arr.length; i++) {
        const ei = (arr[i] && arr[i].king_idx != null) ? arr[i].king_idx : 0;
        if (ei === want) { e = arr[i]; break; }
    }
    if (!e) { e = { king_idx: want }; arr.push(e); arr.sort(function(a, b) { return ((a.king_idx) || 0) - ((b.king_idx) || 0); }); }
    if (e.king_idx == null) e.king_idx = want;
    if (patch) for (const k in patch) e[k] = patch[k];
    return e;
}
// Remove the (h, idx) entry (dethrone). Leaves siblings untouched.
function removeKingEntry(h, idx) {
    if (typeof kingState === 'undefined' || !kingState || !kingState.hours) return;
    const arr = kingState.hours[String(h)];
    const want = idx || 0;
    if (!Array.isArray(arr)) { if (arr && want === 0) delete kingState.hours[String(h)]; return; }
    kingState.hours[String(h)] = arr.filter(function(e) {
        return (((e && e.king_idx != null) ? e.king_idx : 0)) !== want;
    });
}

// ── Mode resolver — THE single per-hour dry/real dispatch ────────────────
// Per-(hour,king_idx) king_of_hill.trade_mode served as hours[h][idx].trade_mode.
// Every per-card / per-page mode decision routes through here. The GLOBAL
// kingState.dry_run (a projection of the CURRENT runner's engine) is only
// legitimate for the header go-live/stop control row. king_idx defaults to 0.
function kingModeFor(h, idx) {
    const e = kingAt(h, idx || 0);
    return (e && e.trade_mode) || 'dry';
}

// Per-hour crowned-king mode split → { count, dry, real }. One source for the
// header readouts: "N kings / D dry / R real" (full) and "K:N D:N R:N" (compact).
// ACTIVE kings only (user directive 2026-09-27): de-seated ghosts and the
// dethroned section must NOT inflate the grey K count — dethroned strategies
// render as their own DETHRONED cards under the active seats, so the header
// count stays scoped to seats a king currently holds. (Supersedes the
// 2026-09-26 ghost-inclusive count.)
function kingModeSplit(h) {
    const idxs = kingIdxsForHour(h);
    let real = 0;
    for (let i = 0; i < idxs.length; i++) if (kingModeFor(h, idxs[i]) === 'real') real++;
    return { count: idxs.length, dry: idxs.length - real, real: real };
}

// ── Small shared display helpers ─────────────────────────────────────────
function _kcSol(x) { return (x || 0) / 1e9; }
function _kcShortPub(pk) {
    if (!pk) return '--';
    return pk.length > 12 ? pk.slice(0, 4) + '…' + pk.slice(-4) : pk;
}

function getKingNegativeDayStreak(k) {
    const streak = Number(k && k.consecutive_negative_days);
    return Number.isFinite(streak) && streak > 0 ? streak : 0;
}

function getKingNegativeDayColor(streak) {
    if (streak >= 2) return 'var(--red,#f85149)';
    if (streak === 1) return 'var(--yellow,#e3b341)';
    return 'var(--text-secondary)';
}

function renderKingNegativeDayCounter(k, compact) {
    const streak = getKingNegativeDayStreak(k);
    return '<span style="color:' + getKingNegativeDayColor(streak) + '">ND: <b>' + streak + '</b></span>';
}

// PD — automatic seat-pin units left, INCLUDING the current one (user
// directive 2026-10-05; per-session semantics 2026-10-06): a fresh crown
// starts at 3, one unit is consumed at every qualifying session close, and
// when the window lapses the king is reassessed (duel/displacement); keeping
// the seat starts a fresh 3-unit window. ALWAYS A NUMBER (owner directive
// 2026-10-08 — the dash fallback should never have been added, and 0 is not
// a display fallback either): the server computes the actual count off
// king_of_hill.pinned_until as ceil(remaining/24h) clamped at 0 — a lapsed
// or absent window IS zero units left. This renderer just displays the
// delivered value.
function renderKingPinDays(k) {
    const nRaw = Number(k && k.pin_days_left);
    const n = Number.isFinite(nRaw) && nRaw > 0 ? nRaw : 0;
    const color = n >= 3 ? 'var(--green,#3fb950)' : (n === 2 ? 'var(--yellow,#e3b341)' : (n === 1 ? '#f0883e' : 'var(--text-secondary)'));
    return '<span style="color:' + color + '" title="Seat-pin units left (incl. the current one) — one consumed per qualifying session close; at 0 the king is reassessed for duel/crown and keeping the seat starts a fresh 3-unit window">PD: <b>' + n + '</b></span>';
}

function renderKingWLRecord(k) {
    const w = Number(k && k.king_win_days) || 0;
    const l = Number(k && k.king_loss_days) || 0;
    const color = w > l ? 'var(--green,#3fb950)' : (w < l ? 'var(--red,#f85149)' : 'var(--text-secondary)');
    return '<span style="color:' + color + '">W/L: <b>' + w + '/' + l + '</b></span>';
}

// LD — completed LIVE DAYS traded by the strategy (strategies.
// completed_live_days). Since the 2026-09-23 one-fact unification it rides
// BOTH the summary and the lazy /api/king/{h}/detail payloads (attached in
// the server's single batch pass, ghosts included) — SID-unique everywhere.
// Moves only at day-session finalize; the card patch loop refreshes it too
// so a long-open dashboard never holds a stale count across a day boundary.
// Blue when > 0, muted at 0.
// user approved fallback (display-only, per the 2026-09-19 dispositions rubric:
// an absent/invalid completed_live_days renders LD: 0 muted — data absence,
// not a failure; nothing is substituted into any total).
function renderKingLiveDays(k) {
    const days = Number(k && k.completed_live_days);
    const n = Number.isFinite(days) && days > 0 ? days : 0;
    const color = n > 0 ? 'var(--blue,#58a6ff)' : 'var(--text-secondary)';
    return '<span style="color:' + color + '" title="Live days traded — completed live day-sessions of this strategy (updates at day finalize)">LD: <b>' + n + '</b></span>';
}

// (Retired with the mig 110/111 rolling-Crown cutover: the mig-094 asymmetric
// LCB/UCB band stack — renderKingBandStack, "Crown LCB"/"Keep UCB" rows — was
// deleted from the king cards. The single score is the Crown field (real-time
// folded via card-meta.js _cardCrownNum); window stats ride its tooltip.)

// Kernel absolute min-entry as a display string, from the server-provided
// constant (kingState.min_entry_lamports ← praxis_kernel::MIN_ENTRY_SIZE_
// LAMPORTS). NEVER hard-code the figure client-side; before the first poll
// lands the generic word "minimum" is used instead of inventing a number.
function _kcMinEntryLabel() {
    const v = (typeof kingState !== 'undefined' && kingState) ? Number(kingState.min_entry_lamports) : NaN;
    return (isFinite(v) && v > 0) ? (v / 1e9) + ' SOL minimum' : 'minimum entry size';
}

// Starved-king signal on the OVERVIEW card: kernel min-entry-unreachable
// skips (sub-minimum sizes are forced up to the kernel minimum; these are
// entries where even the minimum couldn't be met — balance below
// minimum+reserves, or liquidity clamp). A real king racking these up isn't
// "dead" — it needs funding. Empty string when clean.
function renderKingFloorSkips(k) {
    const n = Number(k && k.live && k.live.sizing_floor_skips) || 0;
    if (n <= 0) return '';
    return '<span style="color:#f59e0b" title="' + n +
        ' entries skipped — the ' + _kcMinEntryLabel() +
        ' could not be covered (balance below minimum + reserves, or pool too thin). Fund the hot wallet, then Retry King.">&#9888; SF: <b>' +
        n + '</b></span>';
}

// ── Canonical position mapper ────────────────────────────────────────────
// Maps a positions-API row (/api/king/positions or /api/strategy/{rank}/
// positions) OR a WS position_update payload into the candidate `positions`
// Map shape used by renderStrategyPositions. THE single mapper — the former
// inline copy in fetchKingState and the near-copy in handlePositionUpdate
// compose over this.
function mapDbPosition(p, rank) {
    return {
        mint: p.mint,
        symbol: p.symbol || '???',
        name: p.name || '',
        entry_price_lamports: p.entry_price_lamports || 0,
        current_price_lamports: p.current_price_lamports || p.entry_price_lamports || 0,
        size_lamports: p.size_lamports || p.remaining_size_lamports || 0,
        remaining_size_lamports: p.remaining_size_lamports || p.size_lamports || 0,
        unrealized_pnl_pct: p.unrealized_pnl_pct || 0,
        // True-money P/L for real-mode positions (null on paper) — 2026-10-01.
        real_money_pnl_pct: (p.real_money_pnl_pct === 0 || p.real_money_pnl_pct) ? p.real_money_pnl_pct : null,
        // Live-engine valuation fields (engine_open_positions_json). Not
        // load-bearing for the current row render, but carried through so future
        // portfolio-valuation / mode-badge code never silently sees undefined.
        unrealized_pnl_lamports: p.unrealized_pnl_lamports || 0,
        live_value_lamports: p.live_value_lamports || 0,
        cost_basis_lamports: p.cost_basis_lamports || 0,
        engine_mode: p.engine_mode || '',
        entry_timestamp: p.entry_timestamp || 0,
        hold_time_seconds: p.hold_time_seconds || 0,
        peak_price_lamports: p.peak_price_lamports || 0,
        peak_pnl_pct: p.peak_pnl_pct || 0,
        partial_exits: p.partial_exits || 0,
        curve_pct: p.curve_pct || 0,
        peak_curve_pct: p.peak_curve_pct || 0,
        market_cap_lamports: p.market_cap_lamports || 0,
        peak_market_cap_lamports: p.peak_market_cap_lamports || 0,
        is_pumpswap: p.is_pumpswap || false,
        total_cost_lamports: p.total_cost_lamports || p.size_lamports || 0,
        tokens_bought: p.tokens_bought || 0,
        tokens_remaining: p.tokens_remaining || 0,
        // Create-anchored protocol, stamped server-side (classify-once).
        // Blank when the backend failed to stamp — never re-derived from the
        // live tokens Map here.
        protocol: p.protocol || '',
        strategy_rank: rank,
    };
}

// ── Unified king positions fetch ─────────────────────────────────────────
// ONE fetch for the king AND shadow detail pages (mode picks the seat's
// band; the server route is the same). The server response is authoritative
// in BOTH directions: rows → the open set; empty → no open positions
// (cleared immediately — no client-side settle grace holding stale rows).
// Failures hard-fail and surface via handleKingAlert — never a silent
// empty-list degrade that reads identically to "no open positions".
function fetchKingPositions(hourSlot, kingIdx, mode) {
    const m = (mode === 'shadow') ? 'shadow' : 'king';
    const idx = (kingIdx != null)
        ? kingIdx
        : (isKingSeatRank(selectedCandidate)
            ? (isShadowRank(selectedCandidate) ? shadowIdxForRank(selectedCandidate) : kingIdxForRank(selectedCandidate))
            : 0);
    const rank = kingSeatRankFor(hourSlot, idx, m);
    return fetch('/dsh/king/' + hourSlot + '/' + idx + '/positions' + (m === 'shadow' ? '?mode=shadow' : ''))
        .then(function(r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        })
        .then(function(dbPositions) {
            if (currentPage !== 'strategy' || selectedCandidate !== rank) return;
            const c = ensureCandidate(rank);
            c.positions = new Map();
            for (const p of (dbPositions || [])) c.positions.set(p.mint, mapDbPosition(p, rank));
            renderStrategyPositions(rank);
        })
        .catch(function(e) {
            if (window.handleKingAlert) window.handleKingAlert({ message: (m === 'shadow' ? 'Shadow' : 'King') + ' positions fetch failed (hour ' + hourSlot + ' idx ' + idx + '): ' + e.message });
        });
}

// ── Mode-split detail sections — the canonical seat display paths ─────────
// One page skeleton; the REAL, DRY and SHADOW chrome live in three named
// builders and NOWHERE else. The king page dispatches on kingModeFor(h)
// exactly like the backend's KingExecutorKind; the SHADOW page (the seat's
// paper parity twin — same detail page anchored at the shadow rank band)
// renders its own chrome. All three mount into #kingModeSection on the
// strategy detail page (desktop + mobile).

function renderKingDetailModeSection(hourSlot, kingIdx) {
    const el = document.getElementById('kingModeSection');
    if (!el) return;
    if (hourSlot == null || !isKingSeatRank(selectedCandidate)) { el.innerHTML = ''; return; }
    const idx = (kingIdx != null)
        ? kingIdx
        : (isShadowRank(selectedCandidate) ? shadowIdxForRank(selectedCandidate) : kingIdxForRank(selectedCandidate));
    const k = kingAt(hourSlot, idx);
    if (!k || !k.strategy_id) { el.innerHTML = ''; return; }
    // King⇄Shadow page switch: the SAME detail page re-anchored to the other
    // band of this seat (page-global navigateToKingDetail, both dashboards).
    // king → shadow only when the shadow twin actually has data.
    const switchBtn = isShadowRank(selectedCandidate)
        ? _kcViewSwitchBtn(hourSlot, idx, 'king')
        : (k.shadow ? _kcViewSwitchBtn(hourSlot, idx, 'shadow') : '');
    el.innerHTML = isShadowRank(selectedCandidate)
        ? renderKingDetailShadow(k, hourSlot, idx, switchBtn)
        : (kingModeFor(hourSlot, idx) === 'real'
            ? renderKingDetailReal(k, hourSlot, idx, switchBtn)
            : renderKingDetailDry(k, hourSlot, idx, switchBtn));
}

function _kcViewSwitchBtn(hourSlot, idx, targetMode) {
    const toShadow = targetMode === 'shadow';
    // Looks live in .kc-view-switch (style.css on the 3001 dashboard, inline
    // <style> on the mobile page — it carries no style.css): inline styles
    // painted --bg-tertiary on the --bg-secondary bar (near-invisible) and
    // could not carry hover/active/focus states. Right-anchored only when it
    // is the bar's lone trailing control (VIEW KING on the shadow page); the
    // king page's VIEW SHADOW trails the seat facts / RECONCILE instead.
    return '<button onclick="window.navigateToKingDetail(' + hourSlot + ',' + idx + ',\'' + targetMode + '\')" ' +
        'class="kc-view-switch' + (toShadow ? '' : ' kc-view-switch-right') + '" ' +
        'title="Open this seat\'s ' + (toShadow ? 'shadow (paper parity twin)' : 'king') + ' page — same detail page, other band">' +
        (toShadow ? 'VIEW SHADOW ▸' : '◂ VIEW KING') + '</button>';
}

// King-vs-shadow comparison — ONE builder shared by the DRY king chrome and
// the SHADOW page chrome (they show the same seat comparison from either
// side; only the surrounding badge/actions differ).
function _kcKingShadowCompare(k) {
    const s = k.shadow;
    if (!s) return '<span style="color:var(--text-secondary)">No shadow data</span>';
    const sPnl = s.pnl_lamports || 0;
    const kPnl = k.live ? (k.live.pnl_lamports || 0) : 0;
    const d = kPnl - sPnl;
    const ds = d >= 0 ? '+' : '';
    const dc = d >= 0 ? 'var(--green,#3fb950)' : 'var(--red,#f85149)';
    const sSign = sPnl >= 0 ? '+' : '';
    const sCol = sPnl >= 0 ? 'var(--green,#3fb950)' : 'var(--red,#f85149)';
    // "Trades n/n" (NOT "W/L") — this is the shadow SESSION's per-trade
    // win/loss counter, a different fact from the seat's King W/L day-record
    // (renderKingWLRecord). Same label on both dashboards; the shared-file
    // copy keeps them in lockstep (user directive: one "W/L" = the king record).
    return '<span style="color:var(--text-secondary)">Shadow</span>' +
        '<span style="color:' + sCol + ';font-weight:600">' + sSign + _kcSol(sPnl).toFixed(4) + ' SOL</span>' +
        '<span style="color:var(--text-secondary)">Trades ' + (s.win_count || 0) + '/' + (s.loss_count || 0) + '</span>' +
        '<span style="color:var(--text-secondary)">Δ king−shadow</span>' +
        '<span style="color:' + dc + ';font-weight:600">' + ds + _kcSol(d).toFixed(4) + ' SOL</span>';
}

// Per-SEAT parity flag (parity_issues = { "<king_idx>": desc }) — shared by
// the DRY and SHADOW chrome.
function _kcParityFlag(hourSlot, kingIdx) {
    const hd = (typeof hourlyData !== 'undefined')
        ? (hourlyData[hourSlot] || hourlyData[String(hourSlot)]) : null;
    const parityDesc = (hd && hd.parity_issues)
        ? (hd.parity_issues[String(kingIdx || 0)] || null) : null;
    return parityDesc
        ? '<span style="color:#ef4444" title="' + String(parityDesc).replace(/"/g, '&quot;') + '">&#9888; parity</span>'
        : '';
}

// REAL path: on-chain truth chrome — hot-wallet row + reconcile. Sell
// buttons / latency cards / FAILED badges stay data-driven in the shared
// panels (trade_mode gate + latency_stages presence + tx_status).
function renderKingDetailReal(k, hourSlot, kingIdx, switchBtn) {
    const idx = kingIdx || 0;
    const wPub = k.wallet_pubkey || null;
    const wBal = _kcSol(k.wallet_balance_lamports).toFixed(4);
    return '<div class="king-mode-section" style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:8px 0;padding:8px 12px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:6px;font-size:12px">' +
        '<span style="background:var(--green,#3fb950);color:#000;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:bold">REAL</span>' +
        '<span style="color:var(--text-secondary)">Hot wallet</span>' +
        '<span style="font-family:monospace" title="' + (wPub || '') + '">' + _kcShortPub(wPub) + '</span>' +
        '<span style="color:var(--text-secondary)">' + wBal + ' SOL on-chain</span>' +
        '<button onclick="kingReconcilePositions(' + hourSlot + ',' + idx + ',this)" ' +
            'style="margin-left:auto;background:var(--bg-tertiary);color:var(--text-primary);border:1px solid var(--border);padding:3px 10px;border-radius:4px;font-size:11px;cursor:pointer" ' +
            'title="Diff DB-derived open positions against the wallet\'s actual on-chain holdings">RECONCILE</button>' +
        (switchBtn || '') +
    '</div>';
}

// DRY path: kernel-sim truth chrome — shadow (paper parity twin) comparison
// + parity line. No wallet / reconcile / sell — there is no on-chain bag.
function renderKingDetailDry(k, hourSlot, kingIdx, switchBtn) {
    return '<div class="king-mode-section" style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:8px 0;padding:8px 12px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:6px;font-size:12px">' +
        '<span style="background:var(--yellow,#e3b341);color:#000;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:bold">DRY</span>' +
        _kcKingShadowCompare(k) + _kcParityFlag(hourSlot, kingIdx) +
        (switchBtn || '') +
    '</div>';
}

// SHADOW path: the shadow page's chrome — the paper parity twin's own seat
// comparison (same _kcKingShadowCompare numbers) + parity + the switch back
// to the king view. No wallet / reconcile / sell — the shadow is paper-only.
function renderKingDetailShadow(k, hourSlot, kingIdx, switchBtn) {
    return '<div class="king-mode-section" style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:8px 0;padding:8px 12px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:6px;font-size:12px">' +
        '<span style="background:var(--purple,#a371f7);color:#fff;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:bold">SHADOW</span>' +
        _kcKingShadowCompare(k) + _kcParityFlag(hourSlot, kingIdx) +
        (switchBtn || '') +
    '</div>';
}

// POST /api/king/{hour}/{king_idx}/positions/reconcile then refresh the panel.
window.kingReconcilePositions = function(hourSlot, kingIdx, btn) {
    const idx = kingIdx || 0;
    if (btn) { btn.disabled = true; btn.textContent = 'RECONCILING…'; }
    fetch('/api/king/' + hourSlot + '/' + idx + '/positions/reconcile', { method: 'POST' })
        .then(function(r) { return r.json(); })
        .then(function(j) {
            if (window.handleKingAlert) {
                window.handleKingAlert({
                    message: j && j.ok !== false
                        ? 'Reconcile hour ' + String(hourSlot).padStart(2, '0') + ' king ' + idx + ' done'
                        : 'Reconcile failed: ' + ((j && j.error) || 'unknown'),
                });
            }
            return fetchKingPositions(hourSlot, idx)
                .then(function() {
                    // Completed refetch — navigation-path parity: a position
                    // closed since page load is purged from the open set and
                    // exists only in /completed. Same request shape as
                    // navigateToStrategy, merged through the page's one merge
                    // (window.__mergeCompletedRows) — no logic duplicated.
                    const rank = kingSeatRankFor(hourSlot, idx, 'king');
                    return fetch('/api/strategy/' + rank + '/completed?hour_slot=' + hourSlot + '&king_idx=' + idx)
                        .then(function(r) {
                            if (!r.ok) throw new Error('HTTP ' + r.status);
                            return r.json();
                        })
                        .then(function(rows) {
                            if (currentPage !== 'strategy' || selectedCandidate !== rank) return;
                            window.__mergeCompletedRows(rank, rows || []);
                            renderStrategyCompleted(rank);
                        })
                        .catch(function(e) {
                            if (window.handleKingAlert) window.handleKingAlert({ message: 'completed positions fetch failed: ' + e.message });
                        });
                });
        })
        .catch(function(e) {
            if (window.handleKingAlert) window.handleKingAlert({ message: 'Reconcile error: ' + e.message });
        })
        .then(function() {
            if (btn) { btn.disabled = false; btn.textContent = 'RECONCILE'; }
        });
};

// ── Shared per-king isolation actions (window-global; desktop + mobile) ───
// Each targets exactly ONE king via the frozen {hour}/{king_idx} routes;
// siblings on the same hour keep trading. The page-owned fetchKingState /
// renderKingSection are resolved off window at call time.
function _kc2(n) { return String(n).padStart(2, '0'); }

// POST /api/king/{hour}/{king_idx}/hard-stop — emergency sell+block, one king.
window.kingHardStopIdx = function(hourSlot, kingIdx, btn) {
    const idx = kingIdx || 0;
    if (!confirm('EMERGENCY STOP king ' + idx + ' @ ' + _kc2(hourSlot) + ':00 UTC — sell ALL its open positions at market and block restart this hour. Sibling kings keep trading. Continue?')) return;
    if (btn) { btn.disabled = true; btn.textContent = 'STOPPING…'; }
    fetch('/api/king/' + hourSlot + '/' + idx + '/hard-stop', { method: 'POST' })
        .then(function(r) { return r.json(); })
        .then(function(j) {
            if (window.handleKingAlert) window.handleKingAlert({
                message: (j && j.ok !== false)
                    ? 'Hard-stopped king ' + idx + ' @ ' + _kc2(hourSlot)
                    : 'Hard-stop failed: ' + ((j && j.error) || 'unknown'),
            });
            if (j && j.ok !== false) {
                const e = upsertKingEntry(hourSlot, idx, { hard_stopped: true });
                if (e) e.trade_mode = e.trade_mode || 'dry';
            }
            if (window.fetchKingState) window.fetchKingState();
        })
        .catch(function(e) { if (window.handleKingAlert) window.handleKingAlert({ message: 'Hard-stop error: ' + e.message }); })
        .then(function() { if (btn) { btn.disabled = false; btn.textContent = 'STOP'; } });
};

// POST /api/king/{hour}/{king_idx}/dethrone — remove only this king.
window.kingDethroneIdx = function(hourSlot, kingIdx, btn) {
    const idx = kingIdx || 0;
    if (!confirm('Dethrone king ' + idx + ' @ ' + _kc2(hourSlot) + ':00 UTC? Removes only this king; sibling kings keep trading.')) return;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    fetch('/api/king/' + hourSlot + '/' + idx + '/dethrone', { method: 'POST' })
        .then(function(r) { return r.json(); })
        .then(function(j) {
            if (j && j.ok !== false) {
                // Keep the per-king trade_mode for the (now empty) seat so the
                // ramp control still shows it; just clear the crown stats.
                const prev = kingAt(hourSlot, idx);
                const mode = prev && prev.trade_mode;
                removeKingEntry(hourSlot, idx);
                if (mode) upsertKingEntry(hourSlot, idx, { trade_mode: mode });
            }
            if (window.handleKingAlert) window.handleKingAlert({
                message: (j && j.ok !== false)
                    ? 'Dethroned king ' + idx + ' @ ' + _kc2(hourSlot)
                    : 'Dethrone failed: ' + ((j && j.error) || 'unknown'),
            });
            if (window.renderKingSection) window.renderKingSection();
            if (window.fetchKingState) window.fetchKingState();
        })
        .catch(function(e) { if (window.handleKingAlert) window.handleKingAlert({ message: 'Dethrone error: ' + e.message }); })
        .then(function() { if (btn) { btn.disabled = false; btn.textContent = '✕'; } });
};

// POST /api/king/target/{hour} {count} — set the hour's ramp target (0..20).
window.kingSetHourTarget = function(hourSlot, count, btn) {
    const n = Math.max(0, Math.min(KINGS_PER_HOUR, parseInt(count, 10) || 0));
    if (btn) btn.disabled = true;
    fetch('/api/king/target/' + hourSlot, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ count: n }),
    })
        .then(function(r) { return r.json(); })
        .then(function(j) {
            if (j && j.ok !== false) {
                if (typeof kingState !== 'undefined' && kingState) {
                    kingState.targets = kingState.targets || {};
                    kingState.targets[String(hourSlot)] = n;
                }
            }
            if (window.handleKingAlert) window.handleKingAlert({
                message: (j && j.ok !== false)
                    ? 'Hour ' + _kc2(hourSlot) + ' king target → ' + n
                    : 'Set target failed: ' + ((j && j.error) || 'unknown'),
            });
            if (window.renderKingSection) window.renderKingSection();
        })
        .catch(function(e) { if (window.handleKingAlert) window.handleKingAlert({ message: 'Set target error: ' + e.message }); })
        .then(function() { if (btn) btn.disabled = false; });
};

// POST /api/king/{hour}/{king_idx}/trade-mode {trade_mode} — set ONE seat's
// dry/real (the per-king slider in the dropdown). Non-current hours only; the
// active hour uses MAKE REAL / hard-stop. Any seat (king_idx 0..19) may be set
// real — the seat-0-only gate was removed once per-seat real isolation shipped.
window.kingSetSeatMode = function(hourSlot, kingIdx, mode, btn) {
    var idx = kingIdx || 0;
    // Optimistic flip + _pendingMode stamp BEFORE the POST. Without the stamp,
    // the immediate fetchKingState() re-pull (or a poll/WS tick) landing before
    // the DB write commits reverted the badge back to its prior mode — so the
    // flip only "stuck" after a manual page refresh. Mirrors the hour-level
    // toggleHourTradeMode guard: the poll merge + king_hour_trade_mode WS handler
    // clear the stamp once the server confirms (key `${hour}:${king_idx}`,
    // shared by both dashboards; 15s TTL backstops a stuck stamp).
    var prevMode = (typeof kingModeFor === 'function') ? kingModeFor(hourSlot, idx) : 'dry';
    upsertKingEntry(hourSlot, idx, { trade_mode: mode });
    if (typeof kingState !== 'undefined' && kingState) {
        kingState._pendingMode = kingState._pendingMode || {};
        kingState._pendingMode[hourSlot + ':' + idx] = { mode: mode, at: Date.now() };
    }
    if (window.renderKingSection) window.renderKingSection();
    if (window.renderKingStrategies) window.renderKingStrategies();
    var revert = function() {
        upsertKingEntry(hourSlot, idx, { trade_mode: prevMode });
        if (typeof kingState !== 'undefined' && kingState && kingState._pendingMode) {
            delete kingState._pendingMode[hourSlot + ':' + idx];
        }
        if (window.renderKingSection) window.renderKingSection();
        if (window.renderKingStrategies) window.renderKingStrategies();
    };
    if (btn) btn.disabled = true;
    fetch('/api/king/' + hourSlot + '/' + idx + '/trade-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trade_mode: mode }),
    })
        .then(function(r) { return r.json(); })
        .then(function(j) {
            var ok = j && j.ok !== false;
            if (!ok) { revert(); }   // server rejected (e.g. real on seat>0) — undo
            if (window.handleKingAlert) window.handleKingAlert({
                message: ok
                    ? 'King ' + idx + ' @ ' + _kc2(hourSlot) + ':00 → ' + mode.toUpperCase()
                    : 'Set mode failed: ' + ((j && j.error) || 'unknown'),
            });
            if (window.fetchKingState) window.fetchKingState();
        })
        .catch(function(e) {
            revert();
            if (window.handleKingAlert) window.handleKingAlert({ message: 'Set mode error: ' + e.message });
        })
        .then(function() { if (btn) btn.disabled = false; });
};

// Per-king DRY/REAL segmented slider for a king card (the individual toggle in
// the dropdown). Reuses the `.trade-mode-seg`/`.seg-btn` classes both dashboards
// already style for the old hour-level toggle. The ACTIVE hour is excluded
// (its live engine is flipped via MAKE REAL / hard-stop, not a future-config
// toggle). REAL is enabled for ANY seat — the seat-0-only gate was removed once
// per-seat real isolation shipped.
window._buildSeatModeSeg = function(hourSlot, kingIdx, tradeMode) {
    if (typeof kingState !== 'undefined' && kingState && hourSlot === kingState.hour_slot) return '';
    var idx = kingIdx || 0;
    return '<div class="trade-mode-seg" onclick="event.stopPropagation()">' +
        '<button class="seg-btn' + (tradeMode === 'dry' ? ' active-dry' : '') + '" onclick="event.stopPropagation();window.kingSetSeatMode(' + hourSlot + ',' + idx + ',\'dry\',this)">DRY</button>' +
        '<button class="seg-btn' + (tradeMode === 'real' ? ' active-real' : '') + '" onclick="event.stopPropagation();window.kingSetSeatMode(' + hourSlot + ',' + idx + ',\'real\',this)">REAL</button>' +
    '</div>';
};
