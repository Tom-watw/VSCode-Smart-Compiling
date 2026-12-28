import * as v from 'vscode';

// Reserve identical space before indentation on every line, without using the
// breakpoint gutter. The zero-width space inherits the editor's line height.
function strip(backgroundColor: string) {
    return v.window.createTextEditorDecorationType({
        isWholeLine: true,
        before: {contentText: '\u200b', width: '4px', margin: '0 4px 0 0', backgroundColor}
    });
}

export function diagnosticStrips(ctx: v.ExtensionContext, problems: v.DiagnosticCollection) {
    const normal = strip('transparent');
    const error = strip('#AD0707');
    const warning = strip('#667309');
    const windows = new WeakMap<v.TextEditor, string>();

    function render(editor: v.TextEditor, scrolling = false) {
        const {uri, languageId, lineCount} = editor.document;
        const supported = uri.scheme === 'file' && (languageId === 'cpp' || problems.has(uri));
        if (!supported || !v.workspace.getConfiguration('smartCompiling', uri).get('showDiagnosticIcons', true)) {
            if (windows.delete(editor)) {
                for (const type of [normal, error, warning]) editor.setDecorations(type, []);
            }
            return;
        }

        // Pad the visible ranges to avoid rebuilding on every scroll tick. Folded
        // sections can separate these ranges by hundreds of thousands of lines.
        const blocks = new Set<number>();
        const size = 64;
        for (const {start, end} of editor.visibleRanges) {
            const first = Math.max(0, Math.floor(start.line / size) - 1);
            const last = Math.min(Math.floor((lineCount - 1) / size), Math.floor(end.line / size) + 1);
            for (let i = first; i <= last; i++) blocks.add(i);
        }
        const key = [...blocks].join(',');
        if (scrolling && windows.get(editor) === key) return;
        windows.set(editor, key);

        const levels = new Map<number, v.DiagnosticSeverity>();
        for (const d of problems.get(uri) ?? []) {
            const line = d.range.start.line;
            if (d.severity === v.DiagnosticSeverity.Error ||
                (d.severity === v.DiagnosticSeverity.Warning && !levels.has(line))) {
                levels.set(line, d.severity);
            }
        }
        const clear: v.Range[] = [], errors: v.Range[] = [], warnings: v.Range[] = [];
        for (const block of blocks) {
            const limit = Math.min((block + 1) * size, lineCount);
            for (let line = block * size; line < limit; line++) {
                const severity = levels.get(line);
                const target = severity === v.DiagnosticSeverity.Error ? errors :
                    severity === v.DiagnosticSeverity.Warning ? warnings : clear;
                target.push(new v.Range(line, 0, line, 0));
            }
        }
        editor.setDecorations(normal, clear);
        editor.setDecorations(error, errors);
        editor.setDecorations(warning, warnings);
    }

    function refresh() {
        for (const editor of v.window.visibleTextEditors) render(editor);
    }
    ctx.subscriptions.push(normal, error, warning,
        v.window.onDidChangeVisibleTextEditors(refresh),
        v.window.onDidChangeTextEditorVisibleRanges(e => render(e.textEditor, true)),
        v.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('smartCompiling.showDiagnosticIcons')) refresh();
        }),
        v.workspace.onDidChangeTextDocument(e => {
            if (!e.contentChanges.some(c => !c.range.isSingleLine || /[\r\n]/.test(c.text))) return;
            for (const editor of v.window.visibleTextEditors) {
                if (editor.document === e.document) render(editor);
            }
        })
    );
    refresh();
    return refresh;
}
