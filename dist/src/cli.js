import readline from 'node:readline/promises';
import process, { stdin as input, stdout as output } from 'node:process';
import { initProject, applyPreset } from './config.js';
import { adaptiveSearch } from './search.js';
import { recordFeedback, reviewSuggestions, approveSuggestions } from './feedback.js';
import { adaptiveStatus } from './status.js';
import { detectQmd, installInstructions } from './qmd.js';
import { qmdOperationPlan, runQmdOperation } from './qmd-operations.js';
import { maintenancePlan, runMaintenance } from './maintenance.js';
import { loadConfig } from './config.js';
import { spawnSync } from 'node:child_process';
import { packageVersion } from './package-version.js';
const BOOLEAN_FLAGS = new Set(['read-only', 'force', 'reset', 'approve', 'yes', 'dry-run', 'plan', 'help']);
function missingValueError(flag, command) {
    return new Error(command
        ? `--${flag} requires a value for "${command}"; see --help`
        : `--${flag} requires a value; see --help`);
}
function parseArgs(argv) {
    const out = { _: [] };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (!arg.startsWith('--'))
            out._.push(arg);
        else {
            const eq = arg.indexOf('=');
            if (eq !== -1) {
                const key = arg.slice(2, eq);
                if (BOOLEAN_FLAGS.has(key)) {
                    out[key] = true;
                    continue;
                }
                const value = arg.slice(eq + 1);
                if (value === '' && VALUE_FLAGS.has(key))
                    throw missingValueError(key, out._[0]);
                out[key] = value;
                continue;
            }
            const key = arg.slice(2);
            if (BOOLEAN_FLAGS.has(key)) {
                out[key] = true;
                continue;
            }
            const next = argv[i + 1];
            if (VALUE_FLAGS.has(key) && (next === undefined || next.startsWith('--'))) {
                throw missingValueError(key, out._[0]);
            }
            if (!next || next.startsWith('--'))
                out[key] = true;
            else {
                out[key] = next;
                i += 1;
            }
        }
    }
    return out;
}
const COMMAND_FLAGS = {
    search: ['query', 'mode', 'scope', 'max', 'read-only'],
    feedback: ['selected', 'selectedPath', 'selectedPaths', 'rating', 'force'],
    status: [],
    init: ['force'],
    configure: ['preset', 'reset', 'dry-run'],
    review: ['approve'],
    'install-qmd': ['manager', 'yes'],
    'install-instructions': [],
    qmd: ['dry-run', 'yes', 'plan', 'force', 'path'],
    maintain: ['targets', 'dry-run', 'yes', 'plan']
};
// Every command flag that is not boolean takes a value, so a new flag only has to be
// listed in COMMAND_FLAGS (or BOOLEAN_FLAGS) to be parsed correctly.
const VALUE_FLAGS = new Set(Object.values(COMMAND_FLAGS)
    .flat()
    .filter((flag) => !BOOLEAN_FLAGS.has(flag)));
const COMMAND_ALIASES = {
    qmd_adaptive_search: 'search',
    qmd_search_feedback: 'feedback',
    qmd_adaptive_status: 'status',
    '/qmd-adaptive-init': 'init',
    '/qmd-adaptive-status': 'status',
    '/qmd-adaptive-configure': 'configure',
    '/qmd-adaptive-review': 'review',
    '/qmd-adaptive-install-qmd': 'install-qmd',
    '/qmd-adaptive-maintain': 'maintain'
};
function validateFlags(command, args) {
    const allowed = COMMAND_FLAGS[COMMAND_ALIASES[command] || command];
    if (!allowed)
        return; // unknown commands are rejected by runCli itself
    for (const key of Object.keys(args)) {
        if (key === '_' || key === 'help')
            continue;
        if (!allowed.includes(key)) {
            throw new Error(`Unknown flag --${key} for "${command}"; see --help`);
        }
    }
}
const FEEDBACK_RATINGS = ['good', 'bad'];
function describeFlagValue(value) {
    if (value === true)
        return 'no value';
    if (typeof value === 'string')
        return `"${value}"`;
    return String(value);
}
function feedbackRating(value) {
    if (value === undefined)
        return 'good';
    const rating = typeof value === 'string' ? value.trim() : '';
    if (!FEEDBACK_RATINGS.includes(rating)) {
        throw new Error(`--rating must be good or bad (got ${describeFlagValue(value)}); omit --rating to keep the default "good"`);
    }
    return rating;
}
function maxResultsArg(value) {
    if (value === undefined)
        return undefined;
    const raw = typeof value === 'string' ? value.trim() : '';
    const parsed = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
    if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`--max must be a positive integer (got ${describeFlagValue(value)}); see --help`);
    }
    return parsed;
}
function printJson(value) {
    console.log(JSON.stringify(value, null, 2));
}
function helpText() {
    return `qmd-adaptive-search ${packageVersion()}

Usage:
  qmd-adaptive-search search <query> [--mode auto|precision|recall|article|project] [--scope <path>] [--max 10] [--read-only]
  qmd-adaptive-search feedback --selected <path[,path]> [--rating good|bad] [--force]
  qmd-adaptive-search status
  qmd-adaptive-search init
  qmd-adaptive-search configure --preset docs|mixed|code|privacy [--reset]
  qmd-adaptive-search review [--approve]
  qmd-adaptive-search install-qmd [--manager bun|npm|pnpm|yarn] [--yes]
  qmd-adaptive-search install-instructions
  qmd-adaptive-search qmd setup|update|embed [--dry-run|--plan] [--yes] [--force] [--path <dir>]
  qmd-adaptive-search maintain [learned-aliases|learned-boosts|pending-suggestions|all ...] [--targets <a,b>] [--dry-run|--plan] [--yes]

MCP-style tool names:
  qmd_adaptive_search, qmd_search_feedback, qmd_adaptive_status
`;
}
function help() {
    console.log(helpText());
}
async function confirm(message) {
    const rl = readline.createInterface({ input, output });
    const answer = await rl.question(`${message} [y/N] `);
    rl.close();
    return /^y(es)?$/i.test(answer.trim());
}
async function installQmd(args) {
    const managers = {
        bun: ['bun', ['add', '-g', '@tobilu/qmd']],
        npm: ['npm', ['install', '-g', '@tobilu/qmd']],
        pnpm: ['pnpm', ['add', '-g', '@tobilu/qmd']],
        yarn: ['yarn', ['global', 'add', '@tobilu/qmd']]
    };
    const manager = args.manager || 'bun';
    if (!managers[manager])
        throw new Error(`Unknown manager: ${manager}`);
    const [bin, cmdArgs] = managers[manager];
    console.log(`Planned install command: ${bin} ${cmdArgs.join(' ')}`);
    if (!args.yes && !(await confirm('Run global qmd install?')))
        return { ok: false, cancelled: true };
    const result = spawnSync(bin, cmdArgs, { stdio: 'inherit', shell: process.platform === 'win32' });
    if (result.status !== 0)
        return { ok: false, status: result.status };
    return { ok: true, qmd: detectQmd(loadConfig(process.cwd()), process.cwd()) };
}
async function runCli(argv) {
    const args = parseArgs(argv);
    const command = args._[0];
    if (!command || command === '--help' || command === 'help')
        return help();
    if (args.help)
        return help();
    validateFlags(command, args);
    if (command === 'init' || command === '/qmd-adaptive-init')
        return printJson(initProject(process.cwd(), { force: !!args.force }));
    if (command === 'status' || command === 'qmd_adaptive_status' || command === '/qmd-adaptive-status')
        return printJson(adaptiveStatus());
    if (command === 'configure' || command === '/qmd-adaptive-configure') {
        const preset = args.preset || args._[1] || 'mixed';
        return printJson(applyPreset(process.cwd(), preset, { reset: !!args.reset, dryRun: !!args['dry-run'] }));
    }
    if (command === 'search' || command === 'qmd_adaptive_search') {
        const maxResults = maxResultsArg(args.max);
        const query = args.query || args._.slice(1).join(' ');
        if (!query)
            throw new Error('query is required');
        return printJson(adaptiveSearch({ query, mode: args.mode || 'auto', scopeHint: args.scope, maxResults }, { readOnly: !!args['read-only'] }));
    }
    if (command === 'feedback' || command === 'qmd_search_feedback') {
        const selected = args.selected || args.selectedPath || args.selectedPaths || args._[1];
        const selectedPaths = typeof selected === 'string' ? selected.split(',').map((s) => s.trim()).filter(Boolean) : [];
        if (selectedPaths.length === 0) {
            throw new Error('--selected is required; pass at least one path (e.g. --selected docs/Guide.md)');
        }
        const rating = feedbackRating(args.rating);
        return printJson(recordFeedback({ selectedPaths, rating, force: !!args.force }));
    }
    if (command === 'review' || command === '/qmd-adaptive-review') {
        if (args.approve)
            return printJson(approveSuggestions());
        return printJson(reviewSuggestions());
    }
    if (command === 'qmd') {
        const operation = args._[1];
        const plan = qmdOperationPlan(operation, args);
        printJson({ plan });
        if (args['dry-run'] || args.plan)
            return;
        const approved = args.yes || await confirm(`Run qmd ${operation}?`);
        if (!approved)
            return printJson({ ok: false, cancelled: true, plan, nextCommand: plan.confirmCommand });
        return printJson(runQmdOperation(operation, { ...args, yes: true }));
    }
    if (command === 'maintain' || command === '/qmd-adaptive-maintain') {
        const positionalTargets = args._.slice(1);
        const targets = args.targets ?? (positionalTargets.length <= 1 ? positionalTargets[0] : positionalTargets);
        const plan = maintenancePlan(process.cwd(), { targets });
        if (args['dry-run'] || args.plan)
            return printJson({ ok: true, dryRun: true, plan, before: runMaintenance(process.cwd(), { targets, dryRun: true }).before });
        const approved = !plan.destructive || args.yes || await confirm('Run learned-state maintenance cleanup?');
        if (!approved)
            return printJson({ ok: false, cancelled: true, plan, nextCommand: plan.confirmCommand });
        return printJson(runMaintenance(process.cwd(), { targets, yes: !!args.yes || plan.destructive }));
    }
    if (command === 'install-qmd' || command === '/qmd-adaptive-install-qmd')
        return printJson(await installQmd(args));
    if (command === 'install-instructions')
        return console.log(installInstructions());
    throw new Error(`Unknown command: ${command}`);
}
export { runCli, parseArgs, help, helpText, feedbackRating, COMMAND_FLAGS };
//# sourceMappingURL=cli.js.map