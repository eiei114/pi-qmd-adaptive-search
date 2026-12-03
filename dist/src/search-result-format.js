function normalizeWhy(why = []) {
    return why.map((entry) => String(entry)).filter(Boolean);
}
function summarizeWhy(why = [], maxLength = 120) {
    const summary = normalizeWhy(why).filter((entry) => entry.trim() !== '').join('; ');
    if (!summary)
        return '—';
    if (summary.length <= maxLength)
        return summary;
    // Back the cut off by one unit when it would split a surrogate pair, so the
    // tool text stays well-formed for astral characters (emoji in aliases, paths).
    let cut = maxLength - 1;
    const previous = summary.charCodeAt(cut - 1);
    const next = summary.charCodeAt(cut);
    const splitsSurrogatePair = previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
    if (splitsSurrogatePair)
        cut -= 1;
    return `${summary.slice(0, cut)}…`;
}
function formatSource(source = []) {
    return source.length ? source.join(', ') : 'fallback';
}
/** Summarize adaptive search hits into structured counts, paths, warnings, and per-result metadata. */
export function compactSearchDetails(value) {
    const results = (value.results || []).map((result) => ({
        path: result.path,
        title: result.title,
        score: result.score,
        source: result.source || [],
        why: normalizeWhy(result.why)
    }));
    const details = {
        resultCount: results.length,
        resultPaths: results.map((result) => result.path),
        warnings: value.warnings || [],
        results
    };
    if (value.backgroundJobStatus) {
        details.backgroundJobStatus = value.backgroundJobStatus;
    }
    return details;
}
/** Render adaptive search results as a compact, path-first plain-text summary for tool output. */
export function formatCompactSearchText(value) {
    const results = value.results || [];
    const lines = [`qmd_adaptive_search: ${results.length} result(s)`];
    if (results.length === 0) {
        lines.push('No matching files found.');
    }
    else {
        for (const [index, result] of results.entries()) {
            lines.push(`${index + 1}. ${result.path}`, `   title: ${result.title} | score: ${result.score} | source: ${formatSource(result.source)}`, `   why: ${summarizeWhy(result.why)}`);
        }
    }
    const warnings = value.warnings || [];
    if (warnings.length > 0) {
        lines.push('', 'Warnings:');
        for (const warning of warnings) {
            lines.push(`- ${String(warning).replace(/\s+/g, ' ').trim()}`);
        }
    }
    const jobStatus = value.backgroundJobStatus;
    if (jobStatus && (jobStatus.failedCount > 0 || jobStatus.qmdFallbackUsed)) {
        const parts = [];
        if (jobStatus.qmdFallbackUsed)
            parts.push('qmd fallback used');
        if (jobStatus.pendingCount > 0)
            parts.push(`${jobStatus.pendingCount} pending`);
        if (jobStatus.failedCount > 0)
            parts.push(`${jobStatus.failedCount} failed`);
        lines.push('', `Background jobs: ${parts.join(', ')} (use qmd_adaptive_status for details).`);
    }
    return lines.join('\n');
}
/** Build the Pi tool result payload with compact text content and structured search details. */
export function formatAdaptiveSearchToolResult(value) {
    return {
        content: [{ type: 'text', text: formatCompactSearchText(value) }],
        details: compactSearchDetails(value)
    };
}
//# sourceMappingURL=search-result-format.js.map