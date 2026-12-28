const {test} = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

test('G++ diagnostics, strip priority, split editors, toggle and recompile', async t => {
    const file = path.resolve('main.cpp');
    const problems = new Map(), commands = new Map();
    const noop = () => {};
    let enabled = true, visibleChanged, configChanged, duringBuild, beforeRun, changed;
    const lines = new Map([[4,'int x;'], [5,'#warning test']]);
    const types = new Map();
    const editor = uri => ({
        document: {uri:{fsPath:uri,scheme:'file'}, fileName:uri, languageId:'cpp', lineCount:10,
            lineAt: i => ({text:lines.get(i) ?? '    x++;'})},
        setDecorations(type, ranges) { this[type] = ranges.map(r => r.start.line); }
    });
    const main = editor(file);
    const settings = {compilerPath:process.execPath,outputDirectory:'.',workingDirectory:'.'};
    const api = {
        Uri: {joinPath:path.join, file: fsPath => ({fsPath})},
        Position: class {
            constructor(line) { this.line = line; }
            translate() { return this; }
        },
        Range: class { constructor(start) { this.start = typeof start === 'number' ? {line:start} : start; } },
        Diagnostic: class { constructor(range, message, severity) { Object.assign(this,{range,message,severity}); } },
        DiagnosticSeverity: {Error:0, Warning:1, Information:2},
        languages: {createDiagnosticCollection: () => ({
            clear: () => problems.clear(), has:u=>problems.has(u.fsPath), get: u => problems.get(u.fsPath),
            set: (u,d) => problems.set(u.fsPath,d)
        })},
        workspace: {
            isTrusted:true, onDidCloseTextDocument:noop,
            getConfiguration: () => ({get: k => k === 'showDiagnosticIcons' ? enabled : settings[k]}),
            onDidChangeTextDocument: fn => { changed = fn; },
            onDidChangeConfiguration: fn => { configChanged = fn; }
        },
        window: {
            createTextEditorDecorationType: o => {
                assert.equal(o.isWholeLine,true);
                assert.equal(o.before,undefined);
                assert.equal(o.after,undefined);
                assert.equal(o.borderWidth,undefined);
                const key = path.basename(o.gutterIconPath,'-strip.svg');
                const color = {error:'#FF0000',warning:'#667309'}[key];
                assert.ok(color);
                assert.ok(require('node:fs').readFileSync(o.gutterIconPath,'utf8').includes(color));
                assert.match(o.gutterIconSize,/right:0;/);
                assert.match(o.gutterIconSize,/pointer-events:none/);
                types.set(key,o);
                return key;
            },
            visibleTextEditors:[main], activeTextEditor:main,
            onDidChangeVisibleTextEditors: fn => { visibleChanged = fn; },
            createOutputChannel: () => ({append:noop, appendLine:noop, show:noop}),
            setStatusBarMessage:noop, onDidChangeActiveTextEditor:noop, showErrorMessage:noop
        },
        commands: {executeCommand:noop, registerCommand:(id,fn) => commands.set(id,fn)}
    };
    let output = ['2:3: warning: w','2:4: error: e','2:5: warning: w',
        '3: 警告：w','3: warning: w','4: note: n','5: fatal error: e'];
    const load = Module._load;
    t.mock.method(Module,'_load',function(id,...args) {
        if (id === 'vscode') return api;
        if (id === './compiler') return {build:async (_,force,signal,report,start) => {
            if (!output) return false;
            start([]);
            duringBuild = [...types.keys()].flatMap(k=>main[k]);
            report(output.map(line => './main.cpp:'+line).join('\n'));
            if (force) throw new Error('failed');
            return true;
        }};
        if (id === './runner') return {run:async () => {
            beforeRun = main.warning;
            return {};
        }};
        return load.call(this,id,...args);
    });
    require('../dist/extension').activate({extensionUri:'.',subscriptions:[],globalStorageUri:{fsPath:'.'}});
    assert.equal(types.size,2);
    assert.equal(types.get('error').gutterIconSize,types.get('warning').gutterIconSize);
    const marked = e => [...types.keys()].flatMap(k=>e[k]);
    assert.deepEqual(marked(main),[]);
    await commands.get('smartCompiling.rebuild')();
    assert.deepEqual(main.error,[1,4]);
    assert.deepEqual(main.warning,[2]);
    assert.equal(marked(main).length,3);

    // Switching through a clean file and an editor with no visible ranges
    // must never require an inline placeholder or a subsequent scroll event.
    const other = editor(path.resolve('other.cpp'));
    api.window.visibleTextEditors = [other];
    visibleChanged();
    assert.deepEqual(marked(other),[]);
    const split = editor(file);
    api.window.visibleTextEditors = [main,split];
    visibleChanged();
    assert.deepEqual(split.error,[1,4]);
    for (enabled of [false,true]) {
        configChanged({affectsConfiguration:k => k === 'smartCompiling.showDiagnosticIcons'});
        assert.deepEqual(split.warning,enabled ? [2] : []);
        assert.equal(problems.get(file).length,7);
        assert.equal(marked(split).length,enabled ? 3 : 0);
    }
    lines.set(4,'    int x;');
    changed({document:main.document,contentChanges:[{range:{start:{character:0},isSingleLine:true},text:'    '}]});
    assert.deepEqual(main.error,[1,4]);
    lines.set(4,'int x;');
    changed({document:main.document,contentChanges:[{range:{start:{character:0},isSingleLine:true},text:'int x;'}]});
    assert.deepEqual(main.error,[1,4]);
    output = ['6: warning: new'];
    await commands.get('smartCompiling.run')();
    assert.deepEqual(duringBuild,[]);
    assert.deepEqual(beforeRun,[5]);
    output = null;
    await commands.get('smartCompiling.run')();
    assert.deepEqual(main.warning,[5]);
    output = [];
    await commands.get('smartCompiling.run')();
    assert.deepEqual(marked(main),[]);
    main.document.lineCount = 1000000;
    output = ['999999: error: end'];
    await commands.get('smartCompiling.rebuild')();
    assert.deepEqual(marked(main),[999998]);
    assert.deepEqual(marked(split),[]);
});
