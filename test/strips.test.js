const {test} = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

test('G++ diagnostics, strip priority, split editors, toggle and recompile', async t => {
    const file = path.resolve('main.cpp');
    const problems = new Map(), commands = new Map();
    const noop = () => {};
    let enabled = true, visibleChanged, configChanged, duringBuild, beforeRun, scrolled, changed;
    const viewport = (a,b) => ({start:{line:a},end:{line:b}});
    const types = new Map();
    const editor = uri => ({
        document: {uri:{fsPath:uri,scheme:'file'}, fileName:uri, languageId:'cpp', lineCount:10},
        visibleRanges: [viewport(0,9)],
        setDecorations(type, ranges) { this[type] = ranges.map(r => r.start.line); }
    });
    const main = editor(file);
    const settings = {compilerPath:process.execPath,outputDirectory:'.',workingDirectory:'.'};
    const api = {
        Uri: {file: fsPath => ({fsPath})},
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
            onDidChangeTextEditorVisibleRanges: fn => { scrolled = fn; },
            createTextEditorDecorationType: o => {
                assert.equal(o.gutterIconPath,undefined);
                assert.equal(o.isWholeLine,true);
                const key = {'#AD0707':'error','#667309':'warning',transparent:'normal'}[o.before.backgroundColor];
                types.set(key,o.before);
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
    assert.equal(types.size,3);
    for (const style of types.values()) {
        assert.equal(style.width,'4px');
        assert.equal(style.margin,'0 4px 0 0');
        assert.equal(style.contentText,'\u200b');
    }
    const all = Array.from({length:10},(_,i)=>i);
    assert.deepEqual(main.normal,all);
    await commands.get('smartCompiling.rebuild')();
    assert.deepEqual(main.normal,[0,3,5,6,7,8,9]);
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
        assert.equal(split.normal.length,enabled ? 7 : 0);
        assert.deepEqual(split.error,enabled ? [1,4] : []);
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
    assert.deepEqual(main.normal,all);
    main.document.lineCount++;
    changed({document:main.document,contentChanges:[{range:{isSingleLine:true},text:'\n'}]});
    assert.deepEqual(main.normal,[...all,10]);

    // Two sections visible on opposite sides of a very large folded region.
    main.document.lineCount = 1000000;
    main.visibleRanges = [viewport(0,4),viewport(999980,999999)];
    output = ['999999: error: end'];
    await commands.get('smartCompiling.rebuild')();
    assert.deepEqual(main.error,[999998]);
    assert.ok(main.normal.length < 400);
    assert.deepEqual(split.error,[]);
    main.visibleRanges = [viewport(4000,4050)];
    scrolled({textEditor:main});
    assert.deepEqual(main.error,[]);
    assert.ok(main.normal.includes(4020));
    main.visibleRanges = [viewport(999980,999999)];
    scrolled({textEditor:main});
    assert.deepEqual(main.error,[999998]);
});
