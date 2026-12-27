import * as v from 'vscode';
import * as path from 'node:path';
import * as os from 'node:os';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { compilerEnv, Build } from './compiler';

export interface RunOptions {
    cwd: string;
    args: string[];
    timeLimit: number;
    focus: boolean;
    clear: boolean;
}

// Avoid the shell: pass each argument separately and let VS Code host a real terminal.
function processFor(b: Build, options: RunOptions) {
    let command = b.output, args = options.args, cwd = options.cwd;
    const env = compilerEnv(b.compiler);
    const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
    const helper = path.resolve(path.dirname(b.compiler),'../../usr/bin/env.exe');
    // In a standalone Windows window VS Code restricts the terminal's initial cwd.
    // MSYS2 env changes to the source directory before starting the native program.
    if (process.platform === 'win32' && !v.workspace.workspaceFolders?.length && existsSync(helper)) {
        command = helper;
        args = ['-C',cwd,b.output,...args];
        cwd = os.homedir();
    }
    return new v.ProcessExecution(command,args,{cwd,env:{[key]:env[key]!,MSYS2_ARG_CONV_EXCL:'*'}});
}

export async function run(b: Build, options: RunOptions, signal: AbortSignal,
    started: () => void): Promise<{code?:number; ms:number; timedOut:boolean}> {
    signal.throwIfAborted();
    const id = randomUUID();
    const task = new v.Task({type:'smartCompiling',id},v.TaskScope.Global,
        '运行 ' + path.basename(b.source),'智能编译',processFor(b,options),[]);
    task.presentationOptions = {
        reveal:v.TaskRevealKind.Always, panel:v.TaskPanelKind.Shared, focus:options.focus,
        clear:options.clear, echo:false, showReuseMessage:false
    };
    let execution: v.TaskExecution | undefined;
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false, start = Date.now(), code: number | undefined;
    let finish!: () => void;
    const ended = new Promise<void>(resolve => { finish = resolve; });
    const ours = (e: v.TaskExecution) => e === execution || e.task.definition.id === id;
    const stop = () => execution?.terminate();
    const subscriptions = [
        v.tasks.onDidStartTaskProcess(e => {
            if (!ours(e.execution)) return;
            execution = e.execution;
            start = Date.now();
            if (signal.aborted) { stop(); return; }
            started();
            if (options.timeLimit > 0) {
                timer = setTimeout(() => { timedOut=true; stop(); },options.timeLimit);
            }
        }),
        v.tasks.onDidEndTaskProcess(e => {
            if (ours(e.execution)) { clearTimeout(timer); code=e.exitCode; }
        }),
        v.tasks.onDidEndTask(e => { if (ours(e.execution)) finish(); })
    ];
    signal.addEventListener('abort',stop,{once:true});
    try {
        execution = await v.tasks.executeTask(task);
        if (signal.aborted) stop();
        // Do not allow a new link step until the old executable is unlocked.
        await ended;
        return {code,ms:Date.now()-start,timedOut};
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',stop);
        subscriptions.forEach(d=>d.dispose());
    }
}
