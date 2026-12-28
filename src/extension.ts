import * as v from 'vscode';
import * as path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { build, Build } from './compiler';
import { run } from './runner';
import { diagnosticStrips } from './strips';
import { JobQueue } from './queue';

const jobs = new JobQueue();
const seconds = (ms:number) => (ms / 1000).toFixed(3) + ' s';

function compiler(setting: string, resource: v.Uri) {
    const win = process.platform === 'win32';
    const hint = v.workspace.getConfiguration('C_Cpp',resource).get<string>('default.compilerPath');
    const name = setting || (win?'g++.exe':'g++');
    const candidates = [
        ...(setting ? [setting] : (hint && /g\+\+(\.exe)?$/i.test(hint) ? [hint] : [])),
        ...(process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute).map(dir => path.join(dir,name)),
        ...(win && !setting ? ['C:/msys64/ucrt64/bin/g++.exe','D:/msys64/ucrt64/bin/g++.exe'] : [])
    ];
    for (const p of candidates) {
        if (path.isAbsolute(p) && statSync(p,{throwIfNoEntry:false})?.isFile()) return path.normalize(p);
    }
    throw new Error('未找到 G++，请设置 smartCompiling.compilerPath。');
}

function diagnostics(collection:v.DiagnosticCollection, cwd:string, messages:string) {
    const groups = new Map<string,v.Diagnostic[]>();
    for (const line of messages.split(/\r?\n/)) {
        const m = /^(.*?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note|错误|警告|致命错误|附注)\s*[:：]\s*(.*)$/.exec(line);
        if (!m) continue;
        const file = path.resolve(cwd,m[1]);
        const pos = new v.Position(Math.max(0,+m[2]-1),Math.max(0,+(m[3]||1)-1));
        const severity = /warning|警告/.test(m[4]) ? v.DiagnosticSeverity.Warning :
            /note|附注/.test(m[4]) ? v.DiagnosticSeverity.Information : v.DiagnosticSeverity.Error;
        const diag = new v.Diagnostic(new v.Range(pos,pos.translate(0,1)),m[5],severity);
        diag.source = 'G++';
        if (!groups.has(file)) groups.set(file,[]);
        groups.get(file)!.push(diag);
    }
    for (const [file,list] of groups) collection.set(v.Uri.file(file),list);
}

export function activate(ctx:v.ExtensionContext) {
    const log = v.window.createOutputChannel('智能编译');
    const problems = v.languages.createDiagnosticCollection('smartCompiling');
    const refreshStrips = diagnosticStrips(ctx,problems);
    const context = (name:string,value:boolean) => v.commands.executeCommand('setContext','smartCompiling.'+name,value);
    const status = (s:string) => {
        log.appendLine(s);
        v.window.setStatusBarMessage('智能编译 · '+s,5000);
    };
    let last: v.TextDocument | undefined;
    function track(editor?:v.TextEditor) {
        const d=editor?.document;
        if (d?.languageId==='cpp' && d.uri.scheme==='file') last=d;
        if (last?.isClosed) last=undefined;
        void context('hasSource',!!last);
    }
    track(v.window.activeTextEditor);
    async function request(force:boolean) {
        const doc = v.window.activeTextEditor?.document ?? last;
        if (!v.workspace.isTrusted || !doc || doc.isClosed || doc.languageId!=='cpp' || doc.uri.scheme!=='file') {
            void v.window.showWarningMessage('智能编译需要在受信任窗口中打开本地 C++ 源文件。');
            return;
        }
        await jobs.submit(async signal => {
            void context('busy',true);
            const source = doc.fileName;
            const dir = path.dirname(source);
            const cfg = v.workspace.getConfiguration('smartCompiling',doc.uri);
            const get = <T>(key:string) => cfg.get<T>(key)!;
            const resolveDir = (name:string) => path.resolve(dir,get<string>(name)
                .replaceAll('$'+'{fileDirname}',()=>dir)
                .replaceAll('$'+'{workspaceFolder}',()=>v.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath ?? dir));
            log.appendLine('\n['+new Date().toLocaleTimeString()+'] '+source);
            let messages='';
            try {
                if (doc.isDirty && !await doc.save()) throw new Error('保存失败，已取消。');
                if (doc.isClosed || doc.isDirty) throw new Error('文件仍有未保存的修改。');
                const version = doc.version;
                const b:Build = {
                    source,compiler:compiler(get('compilerPath'),doc.uri),
                    output:path.join(resolveDir('outputDirectory'),path.parse(source).name+(process.platform==='win32'?'.exe':'.out')),
                    args:get('compilerArgs'),mode:get('buildMode'),headers:get('checkHeaders'),
                    storage:ctx.globalStorageUri.fsPath
                };
                if (path.normalize(source).toLowerCase()===b.output.toLowerCase()) throw new Error('输出路径不能与源码相同。');
                const begin=Date.now();
                const compiled = await build(b,force,signal,s=>{
                    log.append(s);
                    if (messages.length < 2000000) messages+=s;
                },args=>{
                    problems.clear();
                    refreshStrips();
                    status('正在编译 '+path.basename(source));
                    if (get('showCompileCommand')) log.appendLine(JSON.stringify([b.compiler,...args]));
                }).finally(() => {
                    // Show both failed builds and successful warnings before running.
                    if (messages && !signal.aborted) {
                        diagnostics(problems,dir,messages);
                        refreshStrips();
                    }
                });
                signal.throwIfAborted();
                if (doc.isClosed || doc.isDirty || doc.version!==version) throw new Error('编辑内容发生变化，请重试。');
                const summary = compiled ? '编译成功'+(get('showCompileTime')?'  '+seconds(Date.now()-begin):'') : '复用已编译程序';
                status(summary);
                if (force) { log.show(true); return; }
                const cwd = resolveDir('workingDirectory');
                if (!existsSync(cwd)) throw new Error('运行目录不存在：'+cwd);
                const result = await run(b,{cwd,args:get('runArgs'),timeLimit:get('timeLimit'),
                    focus:get('focusTerminal'),clear:get('clearTerminal')},signal,()=>status(summary+' · 运行中'));
                signal.throwIfAborted();
                const end = [result.timedOut?'超时停止':'运行结束',
                    get('showRunTime')?seconds(result.ms):'',
                    get('showExitCode') && result.code!==undefined?'退出码 '+result.code:''].filter(Boolean).join(' · ');
                status(end);
                if (result.timedOut) void v.window.showWarningMessage('智能编译：'+end);
            } catch (err) {
                if (signal.aborted) { status('已停止'); return; }
                const message = err instanceof Error ? err.message : String(err);
                status(message);
                log.show(true);
                void v.window.showErrorMessage('智能编译：'+message);
            } finally {
                void context('busy',false);
            }
        });
    }
    ctx.subscriptions.push(log,problems,
        v.window.onDidChangeActiveTextEditor(track),
        v.workspace.onDidCloseTextDocument(()=>track(v.window.activeTextEditor)),
        v.commands.registerCommand('smartCompiling.rebuild',()=>request(true)),
        v.commands.registerCommand('smartCompiling.run',()=>request(false)),
        v.commands.registerCommand('smartCompiling.stop',()=>jobs.stop())
    );
}
export function deactivate() { return jobs.stop(); }
