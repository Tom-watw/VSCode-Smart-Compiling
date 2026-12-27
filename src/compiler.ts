import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

export interface Build {
    source: string;
    output: string;
    compiler: string;
    args: string[];
    mode: 'always' | 'hash' | 'timestamp';
    headers: boolean;
    storage: string;
}

type Cache = { key: string; inputs: Record<string, string>; binary: string };
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

async function fingerprint(file: string, mode: Build['mode']) {
    if (mode === 'hash') return hash(await fs.readFile(file));
    const stat = await fs.stat(file, { bigint: true });
    return String(stat.mtimeNs) + ':' + stat.size;
}

// GCC generates Make prerequisites. Keep Windows path separators intact.
export function dependencies(text: string, cwd: string) {
    if (!text.startsWith('target:')) throw new Error('无法读取 GCC 的依赖列表');
    const words = text.slice(7).replace(/\\\r?\n/g, ' ').match(/(?:\\[ \t#]|[^\s])+/g) ?? [];
    if (!words.length) throw new Error('依赖列表为空');
    return words.map(w => path.resolve(cwd, w.replace(/\\([ \t#])/g, '$1').replace(/\$\$/g, '$')));
}

export function compilerEnv(compiler: string) {
    const env = { ...process.env };
    const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
    env[key] = path.dirname(compiler) + path.delimiter + (env[key] || '');
    return env;
}

async function valid(b: Build, cache: string, key: string) {
    try {
        const entry: Cache = JSON.parse(await fs.readFile(cache, 'utf8'));
        if (entry.key !== key || !entry.inputs[b.source]) return false;
        if (entry.binary !== await fingerprint(b.output, 'hash')) return false;
        for (const [name, expected] of Object.entries(entry.inputs)) {
            if (await fingerprint(name, b.mode) !== expected) return false;
        }
        return true;
    } catch {
        return false; // A missing dependency or an unreadable cache always forces a rebuild.
    }
}

function invoke(b: Build, args: string[], signal: AbortSignal, report: (s:string) => void) {
    return new Promise<void>((resolve, reject) => {
        const child = spawn(b.compiler, args, {
            cwd: path.dirname(b.source), env: compilerEnv(b.compiler),
            shell: false, windowsHide: true, stdio: ['ignore','pipe','pipe']
        });
        const cancel = () => {
            if (process.platform === 'win32' && child.pid && child.exitCode === null) {
                const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32','taskkill.exe'),
                    ['/PID', String(child.pid), '/T', '/F'], {windowsHide:true, stdio:'ignore'});
                killer.once('error', () => child.kill());
            } else child.kill();
        };
        signal.addEventListener('abort', cancel, {once:true});
        if (signal.aborted) cancel();
        child.stdout.setEncoding('utf8').on('data', report);
        child.stderr.setEncoding('utf8').on('data', report);
        child.once('error', reject);
        child.once('close', code => {
            signal.removeEventListener('abort', cancel);
            if (signal.aborted) reject(new Error('已取消'));
            else if (code !== 0) reject(new Error('编译失败，退出码 ' + code));
            else resolve();
        });
    });
}

export async function build(b: Build, force: boolean, signal: AbortSignal,
    report: (s:string) => void, onCompile: (args:string[]) => void) {
    const cwd = path.dirname(b.source);
    if (b.args.some(a => /^(-o|-M|--output|-[cES]$|@)/.test(a))) {
        throw new Error('请移除自定义输出、依赖或仅编译参数，由扩展管理这些选项。');
    }
    const cache = path.join(b.storage,hash(b.source + '\0' + b.output) + '.json');
    const key = hash(JSON.stringify([1, b.compiler, await fingerprint(b.compiler,'timestamp'),
        b.args, b.mode, b.headers, process.env.CPLUS_INCLUDE_PATH, process.env.CPATH]));
    signal.throwIfAborted();
    if (!force && b.mode !== 'always' && await valid(b,cache,key)) return false;
    await fs.mkdir(b.storage,{recursive:true});
    await fs.rm(cache,{force:true});
    await fs.mkdir(path.dirname(b.output),{recursive:true});
    const before = await fingerprint(b.source,b.mode);
    // ASCII output names avoid MinGW link errors in non-ASCII directories.
    const temp = './.smart-' + randomUUID();
    const exe = temp + (process.platform === 'win32' ? '.exe' : '.out');
    const dep = temp + '.d';
    const staged = path.resolve(cwd,exe);
    const depFile = path.resolve(cwd,dep);
    const args = [...b.args, '-fdiagnostics-color=never',
        ...(b.headers ? ['-MMD','-MF',dep,'-MT','target'] : []),
        './' + path.basename(b.source), '-o', exe];
    const started = Date.now();
    try {
        signal.throwIfAborted();
        onCompile(args);
        await invoke(b,args,signal,report);
        const names = new Set([b.source]);
        if (b.headers) {
            for (const f of dependencies(await fs.readFile(depFile,'utf8'),cwd)) names.add(f);
        }
        const inputs: Record<string,string> = {};
        for (const name of names) {
            inputs[name] = await fingerprint(name,b.mode);
            if (name !== b.source && (await fs.stat(name)).mtimeMs > started + 1) {
                throw new Error('编译期间头文件发生变化，请重新编译。');
            }
        }
        if (inputs[b.source] !== before) throw new Error('编译期间源码发生变化，请重试。');
        const binary = await fingerprint(staged,'hash');
        signal.throwIfAborted();
        try { await fs.rename(staged,b.output); }
        catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
            await fs.copyFile(staged,b.output);
        }
        await fs.writeFile(cache,JSON.stringify({key,inputs,binary}),'utf8');
        return true;
    } finally {
        await Promise.all([staged,depFile].map(f => fs.rm(f,{force:true}).catch(() => {})));
    }
}
