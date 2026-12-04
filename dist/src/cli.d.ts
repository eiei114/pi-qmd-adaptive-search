declare function parseArgs(argv: any): any;
declare const COMMAND_FLAGS: {
    search: string[];
    feedback: string[];
    status: undefined[];
    init: string[];
    configure: string[];
    review: string[];
    'install-qmd': string[];
    'install-instructions': undefined[];
    qmd: string[];
    maintain: string[];
};
declare function feedbackRating(value: any): string;
declare function helpText(): string;
declare function help(): void;
declare function runCli(argv: any): Promise<void>;
export { runCli, parseArgs, help, helpText, feedbackRating, COMMAND_FLAGS };
