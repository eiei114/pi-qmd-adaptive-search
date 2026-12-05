import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { initProject, loadConfig, paths } from './config.js';
import { qmdSearch, installInstructions } from './qmd.js';
import { readJson, writeJson, toPosix, walkFiles as walkProjectFiles, readUtf8Prefix } from './fs-utils.js';
import { backgroundJobStatusSummary, finishQmdSearchJob, readJobState, startQmdSearchJob } from './job-state.js';
import { expandAliasTerms, effectiveBoostValue } from './ranking-guardrails.js';
const TEXT_EXTS = new Set(['.md', '.txt', '.ts', '.tsx', '.js', '.py', '.json', '.yaml', '.yml']);
function tokenize(value) {
    return Array.from(new Set(String(value || '').toLowerCase().split(/[\s\p{P}\p{S}]+/u).filter((t) => t.length >= 2).slice(0, 12)));
}
function inferMode(query, requested = 'auto') {
    if (requested && requested !== 'auto')
        return requested;
    const q = String(query).toLowerCase();
    if (/まとめ|記事|draft|post|article|essay|note/.test(q))
        return 'article';
    if (/仕様|決定|adr|計画|plan|spec|project|prd|roadmap/.test(q))
        return 'project';
    if (/関連|広く|周辺|similar|related/.test(q))
        return 'recall';
    if (/どこ|場所|file|path|exact/.test(q))
        return 'precision';
    return 'auto';
}
function globToRegex(glob) {
    let out = '^';
    for (let i = 0; i < glob.length; i += 1) {
        const c = glob[i];
        const next = glob[i + 1];
        if (c === '*' && next === '*') {
            const after = glob[i + 2];
            if (after === '/') {
                out += '(?:.*/)?';
                i += 2;
            }
            else {
                out += '.*';
                i += 1;
            }
        }
        else if (c === '*')
            out += '[^/]*';
        else if (c === '?')
            out += '[^/]';
        else
            out += c.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
    }
    out += '$';
    return new RegExp(out);
}
function createIncludePredicate(config) {
    // Compile the configured globs once per traversal rather than once per file.
    // Fallback search can inspect thousands of files, so repeated regex creation
    // otherwise becomes a measurable part of the hot path.
    const excludeMatchers = (config.excludeGlobs || []).map(globToRegex);
    const fileMatchers = (config.fileGlobs || []).map(globToRegex);
    return (rel) => {
        const posix = toPosix(rel);
        if (excludeMatchers.some((matcher) => matcher.test(posix)))
            return false;
        if (!fileMatchers.some((matcher) => matcher.test(posix)))
            return false;
        return TEXT_EXTS.has(path.extname(posix).toLowerCase());
    };
}
function walkFiles(root, config) {
    return walkProjectFiles(root, createIncludePredicate(config));
}
function clampCodePoints(text, maxChars) {
    if (text.length <= maxChars)
        return text;
    // Cut on a code-point boundary: back off one unit when the budget would split a
    // surrogate pair, so astral characters (CJK supplementary, emoji) never leave a
    // lone surrogate in user-visible text. Mirrors summarizeWhy in
    // search-result-format.ts, which reserves its last unit for the `…` suffix.
    let cut = maxChars;
    const previous = text.charCodeAt(cut - 1);
    const next = text.charCodeAt(cut);
    const splitsSurrogatePair = previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
    if (splitsSurrogatePair)
        cut -= 1;
    return text.slice(0, cut);
}
function readLead(root, rel, maxChars) {
    try {
        // The lead is front matter or the first paragraph, so the CONTENT_SAMPLE_CHARS
        // prefix scoring already reads covers it. Reading the whole file here undid that
        // bound for every ranked result. A `lead:` line past the window is not reported,
        // matching the prefix-only contract scoring has always had.
        const text = readUtf8Prefix(path.resolve(root, rel));
        const lead = text.match(/^lead:\s*(.+)$/m);
        const body = text.replace(/^---[\s\S]*?---\s*/m, '').split(/\r?\n/).find((line) => line.trim() && !line.trim().startsWith('#')) || '';
        return clampCodePoints(String((lead && lead[1]) || body).trim(), maxChars);
    }
    catch {
        return '';
    }
}
function highlights(root, rel, terms, maxPer, maxChars) {
    try {
        // Scan the same CONTENT_SAMPLE_CHARS prefix scoring uses instead of the whole
        // file: the line scan stops at maxPer hits, so the tail of a multi-megabyte note
        // was read only to be skipped. A matching line past the window is not a
        // highlight, matching the prefix-only contract scoring has always had.
        const text = readUtf8Prefix(path.resolve(root, rel));
        const lines = text.split(/\r?\n/);
        const hits = [];
        for (const line of lines) {
            const lower = line.toLowerCase();
            if (terms.some((term) => lower.includes(term)))
                hits.push(clampCodePoints(line.trim(), maxChars));
            if (hits.length >= maxPer)
                break;
        }
        return hits;
    }
    catch {
        return [];
    }
}
function loadAliasTerms(root, queryTerms) {
    const p = paths(root);
    const stores = [
        { kind: 'shared', data: readJson(p.sharedAliases, { aliases: {} }) },
        { kind: 'learned', data: readJson(p.learnedAliases, { aliases: {} }) }
    ];
    const expanded = new Set(queryTerms);
    const why = [];
    for (const { kind, data } of stores) {
        for (const [key, values] of Object.entries(data.aliases || {})) {
            const result = expandAliasTerms(queryTerms, key, Array.isArray(values) ? values : [], kind);
            for (const term of result.terms)
                expanded.add(term);
            if (result.why)
                why.push(result.why);
        }
    }
    return { terms: Array.from(expanded), why };
}
function loadBoosts(root) {
    const p = paths(root);
    return [
        ...Object.entries(readJson(p.sharedBoosts, { boosts: {} }).boosts || {}).map(([boostPath, value]) => [boostPath, value, 'shared']),
        ...Object.entries(readJson(p.learnedBoosts, { boosts: {} }).boosts || {}).map(([boostPath, value]) => [boostPath, value, 'learned'])
    ];
}
function scoreFile(root, rel, terms, scopeHints, mode, boostEntries) {
    const baseName = path.basename(rel).toLowerCase();
    const relLower = rel.toLowerCase();
    let score = 0;
    const source = [];
    const why = [];
    for (const term of terms) {
        if (baseName.includes(term)) {
            score += 0.22;
            source.push('filename');
        }
        if (relLower.includes(term)) {
            score += 0.12;
            source.push('path');
        }
    }
    if (score < 0.01) {
        try {
            const sample = readUtf8Prefix(path.join(root, rel)).toLowerCase();
            for (const term of terms)
                if (sample.includes(term)) {
                    score += 0.08;
                    source.push('content');
                }
        }
        catch { }
    }
    for (const hint of scopeHints) {
        const h = toPosix(hint).toLowerCase();
        if (h && relLower.startsWith(h.replace(/\/$/, ''))) {
            score += 0.25;
            source.push('boost');
            why.push(`scope boost: ${hint}`);
        }
        else if (h && relLower.includes(h)) {
            score += 0.12;
            source.push('boost');
            why.push(`scope keyword: ${hint}`);
        }
    }
    for (const entry of boostEntries) {
        const boostPath = entry[0];
        const value = entry[1];
        const store = entry[2];
        if (rel === boostPath || relLower.startsWith(toPosix(boostPath).toLowerCase())) {
            const raw = Number(value) || 0.05;
            score += effectiveBoostValue(raw, store);
            source.push('boost');
            why.push(`${store} boost: ${boostPath}`);
        }
    }
    if (/archive|_archive|old|deprecated/i.test(rel)) {
        score -= 0.12;
        why.push('archive penalty');
    }
    if (mode === 'article' && /\.md$|\.txt$|docs?\//i.test(rel))
        score += 0.08;
    if (mode === 'project' && /prd|spec|adr|readme|plan|docs?\//i.test(rel))
        score += 0.1;
    return { score: Math.max(0, score), source: Array.from(new Set(source)), why };
}
function normalizedMaxResults(value, config) {
    const hardMaxRaw = Number(config?.search?.hardMaxResults ?? 30);
    const hardMax = Number.isFinite(hardMaxRaw) ? Math.max(1, Math.trunc(hardMaxRaw)) : 30;
    const defaultRaw = Number(config?.search?.defaultMaxResults ?? 10);
    const defaultMax = Number.isFinite(defaultRaw)
        ? Math.min(Math.max(1, Math.trunc(defaultRaw)), hardMax)
        : Math.min(10, hardMax);
    if (value == null || value === '')
        return defaultMax;
    const n = Number(value);
    if (!Number.isFinite(n))
        return defaultMax;
    return Math.min(Math.max(Math.trunc(n), 1), hardMax);
}
/**
 * MVP fusion step: combine qmd-ranked candidates with local lexical scores,
 * then rerank by total score. Named for the PRD pipeline; uses additive fusion.
 */
function rrfFuseCandidates(qmdResults, localResults, aliasWhy = []) {
    const byPath = new Map();
    for (const result of qmdResults || []) {
        byPath.set(result.path, { ...result });
    }
    for (const local of localResults || []) {
        const existing = byPath.get(local.path) || { path: local.path, score: 0, source: [], why: [] };
        if (local.score > 0 || existing.score > 0) {
            byPath.set(local.path, {
                path: local.path,
                score: existing.score + local.score,
                source: Array.from(new Set([...(existing.source || []), ...(local.source || [])])),
                why: [...(existing.why || []), ...aliasWhy, ...(local.why || [])]
            });
        }
    }
    return Array.from(byPath.values())
        .filter((result) => result.score > 0)
        .sort((a, b) => b.score - a.score);
}
function rememberSearch(root, config, record) {
    const p = paths(root);
    const now = Date.now();
    const ttl = (config.feedback?.recentSearchTtlMinutes || 30) * 60 * 1000;
    const max = config.feedback?.recentSearchMaxEntries || 20;
    const current = readJson(p.recentSearches, { searches: [] });
    const searches = (current.searches || []).filter((s) => Date.parse(s.expiresAt) > now);
    searches.unshift({ ...record, id: randomUUID(), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + ttl).toISOString() });
    writeJson(p.recentSearches, { searches: searches.slice(0, max) });
}
function adaptiveSearch(input, options = {}) {
    const root = options.root || process.cwd();
    const readOnly = options.readOnly === true;
    if (!readOnly)
        initProject(root);
    const config = loadConfig(root, { readOnly });
    const warnings = [];
    const maxResults = normalizedMaxResults(input.maxResults, config);
    const mode = inferMode(input.query, input.mode || config.search.defaultModeBias || 'auto');
    const scopeHints = Array.isArray(input.scopeHint) ? input.scopeHint : (input.scopeHint ? [input.scopeHint] : []);
    const queryTerms = tokenize(input.query);
    const alias = loadAliasTerms(root, queryTerms);
    const terms = alias.terms;
    const boostEntries = loadBoosts(root);
    const useQueryFallback = config.search?.qmdQueryFallback === true || ['article', 'project', 'recall'].includes(mode);
    const qmdJob = readOnly ? null : startQmdSearchJob(root, { mode, maxResults, scopeHints });
    const qmd = qmdSearch(input.query, maxResults, config, root, { useQueryFallback });
    if (qmdJob)
        finishQmdSearchJob(root, qmdJob, qmd);
    if (!qmd.detected.available)
        warnings.push(installInstructions());
    else if (qmd.error)
        warnings.push(`qmd search failed; fallback used: ${clampCodePoints(String(qmd.error), 240)}`);
    const qmdCandidates = [];
    const includeFile = createIncludePredicate(config);
    for (const result of qmd.results || []) {
        if (fs.existsSync(path.resolve(root, result.path)) && includeFile(result.filterPath || result.path)) {
            qmdCandidates.push(result);
        }
    }
    const localCandidates = [];
    for (const rel of walkFiles(root, config)) {
        const local = scoreFile(root, rel, terms, scopeHints, mode, boostEntries);
        localCandidates.push({ path: rel, ...local });
    }
    const results = rrfFuseCandidates(qmdCandidates, localCandidates, alias.why)
        .slice(0, maxResults)
        .map((r) => ({
        path: r.path,
        title: path.basename(r.path, path.extname(r.path)).replace(/[-_]/g, ' '),
        score: Number(Math.min(0.99, r.score).toFixed(3)),
        source: r.source.length ? r.source : ['fallback'],
        why: Array.from(new Set(r.why)).slice(0, 5),
        lead: readLead(root, r.path, config.search.maxLeadChars || 300),
        highlights: highlights(root, r.path, terms, config.search.maxHighlightsPerResult || 2, config.search.maxHighlightChars || 240)
    }));
    if (!readOnly)
        rememberSearch(root, config, { mode, resultPaths: results.map((r) => r.path), anchors: queryTerms });
    const backgroundJobStatus = backgroundJobStatusSummary(readJobState(root));
    return { results, warnings, backgroundJobStatus, readOnly };
}
export { adaptiveSearch, inferMode, tokenize, walkFiles, globToRegex, scoreFile, rrfFuseCandidates, normalizedMaxResults };
//# sourceMappingURL=search.js.map