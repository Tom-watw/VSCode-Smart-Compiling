const {test} = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

test('G++ diagnostics, icon priority, split editors, toggle and recompile', async t => {
    const file = path.resolve('main.cpp');
    const problems = new Map(), commands = new Map();
    const noop = () => {};
    let enabled = true, visibleChanged, configChanged, duringBuild, beforeRun;
    const editor = uri => ({
        document: {uri:{fsPath:uri,scheme:'file'}, fileName:uri, languageId:'cpp', lineCount:10},
        setDecorations(type, ranges) { this[type] = ranges.map(r => r.start.line); }
    });
    const main = editor(file);
    const settings = {compilerPath:process.execPath,outputDirectory:'.',workingDirectory:'.'};
    const api = {
        Uri: {joinPath: path.join, file: fsPath => ({fsPath})},
        Position: class {
            constructor(line) { this.line = line; }
            translate() { return this; }
        },
        Range: class { constructor(start) { this.start = typeof start === 'number' ? {line:start} : start; } },
        Diagnostic: class { constructor(range, message, severity) { Object.assign(this,{range,message,severity}); } },
        DiagnosticSeverity: {Error:0, Warning:1, Information:2},
        languages: {createDiagnosticCollection: () => ({
            clear: () => problems.clear(), get: u => problems.get(u.fsPath),
            set: (u,d) => problems.set(u.fsPath,d)
        })},
        workspace: {
            isTrusted:true, onDidCloseTextDocument:noop,
            getConfiguration: () => ({get: k => k === 'showDiagnosticIcons' ? enabled : settings[k]}),
            onDidChangeConfiguration: fn => { configChanged = fn; }
        },
        window: {
            createTextEditorDecorationType: o => path.basename(o.gutterIconPath,'.svg'),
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
            duringBuild = [main.error,main.warning];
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
    await commands.get('smartCompiling.rebuild')();
    assert.deepEqual(main.error,[1,4]);
    assert.deepEqual(main.warning,[2]);
    const split = editor(file);
    api.window.visibleTextEditors.push(split);
    visibleChanged();
    assert.deepEqual(split.error,[1,4]);
    for (enabled of [false,true]) {
        configChanged({affectsConfiguration:k => k === 'smartCompiling.showDiagnosticIcons'});
        assert.deepEqual(split.warning,enabled ? [2] : []);
        assert.equal(problems.get(file).length,7);
    }
    output = ['6: warning: new'];
    await commands.get('smartCompiling.run')();
    assert.deepEqual(duringBuild,[[],[]]);
    assert.deepEqual(beforeRun,[5]);
    output = null;
    await commands.get('smartCompiling.run')();
    assert.deepEqual(main.warning,[5]);
    output = [];
    await commands.get('smartCompiling.run')();
    assert.deepEqual(main.warning,[]);
});
