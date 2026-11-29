// card-meta.js — Card stat-line SINGLE SOURCE (Pip / Crown / S1 / Live).
// The strategy-detail Crown headline folds here too (_cardCrownDetailNum) so
// the detail box and the card can never show different Crowns again.
//
// Shared by BOTH the desktop and mobile dashboards: the mobile static dir serves
// this file via a symlink (dashboard-mobile/static/card-meta.js ->
// ../../dashboard/static/card-meta.js), the same pattern as king-core.js. Loaded
// as a classic <script> BEFORE each page's inline script, so the functions below
// are globals that every card builder (buildCardMetaHTML) and in-place updater
// (updateCardMetaSpans) calls. Edit the card stat-line HERE ONLY — do not re-add
// an inline copy in either index.html.
//
//   Crown = crown_score (mig 110 rolling Crown score: mean − k·sd_pop/√|W| over the latest
//           12 entries of the unified day timeline [stage-1] ++ [stage-2] ++
//           [live]) — THE single score. No substitution when absent: a
//           strategy with no crown_score renders a dash.
//   Pip   = s2_crown — the PIPELINE score: the rolling-Crown LCB snapshot at
//           stage-2 completion (mean − k·sd_pop/√n over the unified
//           stage-1++stage-2 days), the value that gated (> −4) and ranked
//           promotion into the live pipeline. "s2 score" is the same thing.
//           Frozen for the strategy's life; no substitution when absent.
//   Live  = the current session live_score (no fallback).
//
// The old mig-094 crown_score LCB, mig-107 crown_parity_score and mig-105
// overall_score fields were retired with the mig 110/111 rolling-Crown cutover:
// one score, one field. `setField(card, field, value)` is provided by each
// page's inline script and is a global by the time these updaters run.

// Real-time Crown fold (mig 110, exact since 2026-09-15/mig 118). The
// persisted crown_score only moves at daily finalize; while a session runs we
// display the SAME value the finalize recompute will produce: take the window
// tail (score_window5 — the latest-12 unified-timeline entries, oldest→newest,
// shipped by /api/crown-stats straight from the canonical
// recompute_strategy_rolling_stats definition), apply the SAME window edit the
// finalize would, then the SAME reduce the SQL applies:
//     evict: window full (12) and no row for today yet → drop the OLDEST
//            entry, append the in-flight day (summary stats cannot identify
//            WHICH day falls out — this is why the tail is shipped)
//     replace: today's row already exists (same-date re-finalize, e.g. a
//              mid-hour restart split) → overwrite the newest slot in place
//     append: window not yet full → add the in-flight day
//     Crown = mean − k·sd_pop/√n over the resulting ≤12 entries
// The fold engages only once the session holds real trade data (win+loss > 0)
// — a 0-trade session's live_score is the -20 Dead-band sentinel, which is a
// floor placeholder, not a day's result; folding it mid-session rendered a
// phantom losing day (observed 2026-09-12: rolling Crown 0.430 shown as -5.44).
// The in-flight day still MOVES tick-to-tick (live_score includes unrealized;
// the finalize recomputes realized-only) — the formula is identical, the input
// converges at close.
// Carrier (one place, merged at the user's direction, 2026-09-14): the flat
// candidate fields score_window5 / score_window_today / score_mean5 /
// score_sd5 / score_n5, written by the /api/crown-stats poller onto WS-driven
// candidates + king seats (whose WS payloads don't carry them). Without a
// window the card shows the persisted crown_score — the DB truth — never an
// independently-estimated number (the OLD summary-stats fold (mean/sd/n +
// append to 13 without evicting) showed +0.105 for 3770400 while the finalize
// wrote −0.0029; deleted 2026-09-15). k arrives as window.PRAXIS_CROWN_K from
// the same poll (server env PRAXIS_KING_LCB_K), never hard-coded here.
function _cardCrownK() {
    // Unknown until the crown-stats poll delivers it (G5, 2026-10-23): NO
    // hard-coded k — the old silent 1.64 default fabricated every folded
    // Crown before the first poll (or forever on a failed poll). Callers
    // skip the fold when null and show the persisted DB crown_score.
    return (typeof window.PRAXIS_CROWN_K === 'number' && window.PRAXIS_CROWN_K > 0)
        ? window.PRAXIS_CROWN_K : null;
}
function _cardCrownNum(c) {
    const k = _cardCrownK();
    const live = (typeof c.live_score === 'number' && isFinite(c.live_score)) ? c.live_score : null;
    // Fold the in-flight day ONLY once the session actually holds trade data.
    // A 0-trade session carries live_score = -20 (compute_live_score's Dead
    // 0-trade band floor) — folding that sentinel mid-session paints the
    // card's Crown with a phantom losing day (observed: a 0.43 rolling Crown
    // rendered as -5 before the king's first trade). Trade counts arrive flat
    // on paper candidates and nested on king seat folds.
    const wc = (typeof c.win_count === 'number') ? c.win_count
        : (c.live && typeof c.live.win_count === 'number') ? c.live.win_count : 0;
    const lc = (typeof c.loss_count === 'number') ? c.loss_count
        : (c.live && typeof c.live.loss_count === 'number') ? c.live.loss_count : 0;
    const hasTrades = (wc + lc) > 0;
    const tail = (live != null && hasTrades
        && Array.isArray(c.score_window5) && c.score_window5.length)
        ? c.score_window5.slice() : null;
    // Fold ONLY with a known k (G5): k unknown -> fall through to the
    // persisted DB crown_score below, never a fold with a fabricated k.
    if (tail && k != null) {
        // Exact window edit — identical to the finalize recompute's
        // ORDER BY ord DESC LIMIT 12 over [timeline ++ the pending day].
        if (c.score_window_today === true) {
            tail[tail.length - 1] = live;         // today's slot exists → replace in place
        } else {
            if (tail.length >= 12) tail.shift();  // window full → oldest day falls out
            tail.push(live);                      // in-flight day enters
        }
        // Identical reduce to recompute_strategy_rolling_stats:
        // crown = AVG − k·STDDEV_POP/√n.
        const n = tail.length;
        let mean = 0;
        for (let i = 0; i < n; i++) mean += tail[i];
        mean /= n;
        let v = 0;
        for (let i = 0; i < n; i++) { const d = tail[i] - mean; v += d * d; }
        v = Math.max(v / n, 0);
        return mean - k * Math.sqrt(v) / Math.sqrt(n);
    }
    // No live session / no trades / no shipped window — the persisted rolling
    // Crown score, i.e. the DB truth. No mean substitution: absent crown_score
    // renders a dash (fallback chain deleted at the user's direction,
    // 2026-09-14).
    return (c.crown_score != null) ? c.crown_score : null;
}
// Detail-page Crown headline — the SAME real-time folded Crown the card
// stat-line shows (they must never diverge again: 2026-09-14 the strategy
// detail page headlined the persisted crown_score while the card folded the
// running session in — -0.181 vs +0.162 for the same strategy mid-session).
// Delegates to _cardCrownNum: the fold math stays single-sourced there. The
// detail score-row candidate carries the same flat live_score the card reads
// (mobile WS sets it; each dashboard's king-detail branch mirrors it from the
// king-hour payload, explicitly null for a persisted past-king session — null
// suppresses the fold, exactly the card's rule). The desktop nested
// `c.live.score` candidate_info form is resolved ONLY while the flat field is
// absent — never over an explicit null.
function _cardCrownDetailNum(c) {
    if (c == null) return null;
    let live = (typeof c.live_score === 'number' && isFinite(c.live_score)) ? c.live_score : null;
    if (typeof c.live_score === 'undefined' && c.live
        && typeof c.live.score === 'number' && isFinite(c.live.score)) live = c.live.score;
    return _cardCrownNum(Object.assign({}, c, { live_score: live }));
}
// Carrier intake (merged at the user's direction, 2026-09-14): ONE canonical
// flat field per value. Hourly-JSON rows carry the stage snapshots only as
// nested stage1.crown / stage2.crown — flatten them onto s1_crown / s2_crown
// here so every reader below uses the flat field (the WS candidate_info and
// strategy-scores payloads ship the snapshots flat).
function _cardNormalize(c) {
    if (c && c.s1_crown == null && c.stage1 && typeof c.stage1.crown === 'number') {
        c.s1_crown = c.stage1.crown;
    }
    if (c && c.s2_crown == null && c.stage2 && typeof c.stage2.crown === 'number') {
        c.s2_crown = c.stage2.crown;
    }
}
// S1 Crown — the optimizer's stage-1 snapshot (s1_crown): LCB over the 5
// stage-1 backtest days at stage-1 completion. Static for the strategy's life
// (never re-scored) — render-only, not patched. Flat field only.
function _cardS1(c) {
    return (typeof c.s1_crown === 'number' && isFinite(c.s1_crown)) ? c.s1_crown : null;
}
function _cardScoreFmt(n) { return n != null ? n.toFixed(3) : '—'; }
function _cardScoreColor(n) { return n != null ? (n >= 0 ? 'var(--green)' : 'var(--red)') : 'inherit'; }
// Pip — the pipeline score (s2_crown): the rolling-Crown LCB snapshot at
// stage-2 completion over the unified stage-1++stage-2 days, i.e. the value
// that gated and ranked promotion into the live pipeline ("s2 score").
// Frozen for the strategy's life — render-only from the flat field.
function _cardPip(c) {
    return (typeof c.s2_crown === 'number' && isFinite(c.s2_crown)) ? c.s2_crown : null;
}

// Stat-line HTML — data-field names preserved so updateCardMetaSpans patches in place.
function buildCardMetaHTML(c) {
    _cardNormalize(c);
    const cp = _cardCrownNum(c);
    const s1 = _cardS1(c);
    const pip = _cardPip(c);
    return `<div class="strategy-card-meta">`
        + `<span title="Pip = pipeline score (s2_crown): the rolling-Crown LCB snapshot at stage-2 completion — mean − k·sd_pop/√n over the unified stage-1++stage-2 days. This is the value that gated (> −4) and ranked promotion into the live pipeline; the optimizer's s2 score is the same number. Frozen snapshot — never re-scored.">Pip: <b data-field="s2_crown" style="color:${_cardScoreColor(pip)}">${_cardScoreFmt(pip)}</b></span>`
        + `<span title="Crown = rolling score (mig 110): mean − k·sd_pop/√n over the latest 12 unified days (stage-1 ++ stage-2 ++ live). Once a session has traded, today's live score is folded in as an in-flight day — real-time, same formula the server applies at finalize. Before the first trade the persisted rolling Crown is shown (the 0-trade -20 sentinel is not a day's result).">Crown: <b data-field="crown_score" style="color:${_cardScoreColor(cp)}">${_cardScoreFmt(cp)}</b></span>`
        + `<span title="S1 Crown — what the OPTIMIZER gave this candidate: LCB (mean − k·sd_pop/√n) over the 5 stage-1 backtest days at stage-1 completion. Frozen snapshot — never re-scored. Compare with the rolling Crown next to it (live-informed) to see optimizer assessment vs what actually happens.">S1: <b data-field="s1_crown" style="color:${_cardScoreColor(s1)}">${_cardScoreFmt(s1)}</b></span>`
        + `<span>Live: <b data-field="avg_live_score" style="color:${_cardScoreColor(c.live_score)}">${_cardScoreFmt(c.live_score)}</b></span>`
        + `</div>`;
}

// In-place patch of the live spans (Crown updates in real time via WS ticks;
// S1 is a frozen optimizer snapshot — rendered at build, never patched).
function updateCardMetaSpans(card, c) {
    _cardNormalize(c);
    const cp = _cardCrownNum(c);
    setField(card, 'crown_score', _cardScoreFmt(cp));
    const cpf = card.querySelector('[data-field="crown_score"]');
    if (cpf) cpf.style.color = _cardScoreColor(cp);
    setField(card, 'avg_live_score', _cardScoreFmt(c.live_score));
    const lf = card.querySelector('[data-field="avg_live_score"]');
    if (lf) lf.style.color = _cardScoreColor(c.live_score);
    // S1 (optimizer snapshot) — patched only when the payload carries it.
    const s1 = _cardS1(c);
    if (s1 != null) {
        setField(card, 's1_crown', _cardScoreFmt(s1));
        const sf = card.querySelector('[data-field="s1_crown"]');
        if (sf) sf.style.color = _cardScoreColor(s1);
    }
    // Pip (pipeline score snapshot) — same rule as S1: a frozen optimizer
    // snapshot, patched only when the payload carries it.
    const pip = _cardPip(c);
    if (pip != null) {
        setField(card, 's2_crown', _cardScoreFmt(pip));
        const pf = card.querySelector('[data-field="s2_crown"]');
        if (pf) pf.style.color = _cardScoreColor(pip);
    }
}
